/* Carrying submissions onward: the outbox (migration 001), row by row.
 *
 *   connect.ingest  the submission into Connect's Website Forms
 *   mail.receipt    a receipt to the person who wrote, through Connect's mail path (PROPOSED: Connect's
 *                   publicReceipt action is an Exchange request), only once the owner sets a verified sender
 *   mail.notify     a notice to the team that owns the form, through the same mail path (PROPOSED:
 *                   Connect's publicNotify action; Connect addresses it — this site holds no team
 *                   address), only once the owner sets a verified sender
 *   sheets.backup   a row in the directors' backup workbook (backup.mjs), only once it is set up
 *
 * A submission is saved here first, in one transaction with its outbox rows (intake.mjs); only then does
 * anything leave this site. Each new submission wakes the outbox once, after its reply is on its way;
 * Try again on the staff page sends the reader's own forms; and runOutbox(), below, is what a scheduled
 * function calls (registering that schedule is an owner action, docs/COMMUNICATIONS.md).
 *
 * A worker claims its rows in one statement (claim_until, claim_token: migration 006), skipping any another
 * worker holds, so two instances never send one row at once. A row that fails waits longer each time — two
 * minutes, four, eight, then every fifteen — so with a run every fifteen minutes a due retry happens within
 * thirty. A send whose outcome is unknown (no answer) is sent again later with the same dedupe key, which
 * Connect keeps once: it is never stored or mailed twice.
 *
 * Trying on its own ends at MAX_ATTEMPTS failures (the ceiling SPILL's mail queue settled on): the row
 * parks in 'stuck' (migration 011), out of the claim and out of the count of rows still being tried, and
 * keeps its last error so the staff page can say why it stopped. Nothing wakes the schedule for a stuck
 * row. A person can still send it: Try again on the staff page is a forced run, and a forced run claims
 * stuck rows with the rest — if it fails again it parks again, one attempt the wiser.
 *
 * With Connect not set up (connect.mjs), nothing is sent and every row stays pending: a submission is never
 * lost for want of a connection.
 */

import crypto from "node:crypto";
import { q, many, one, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { connectConfig, deliverForm, call, DELIVERY_BUDGET_MS } from "./connect.mjs";
import { noteGet, noteGetEntry, noteSetEntry, spoilOutboxNote } from "./published.mjs";
import { guardEpisode } from "./db-awake-guard.mjs";
export { spoilOutboxNote };
import { backupConfig, writeBackup } from "./backup.mjs";
import { sweepDeliveredFileBytes } from "./files.mjs";
import { processPendingRights, deliverRightsMail } from "./rights.mjs";
import { answerColumns, answerWords, questionById, rankOrder, OTHER, QUESTION_TYPES } from "../../src/shared/forms.mjs";
import { hiringContext } from "../../src/shared/identifiers.mjs";

export const MAX_WAIT_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
export const CLAIM_SECONDS = 120;
let inflight = Promise.resolve();

/* The definition a submission was checked against: the shipped file when it is the version
   named — form_versions archives the shipped definition of each version (intake.mjs), so
   the two agree for a version the files still carry, and the file is the one source — or
   the archived version when the shipped file has moved past it. The preference order is
   the backup workbook's (backup.mjs, columnsFor: the shipped file first, then the archived
   versions), so no reader of a form's versions can disagree with another about which
   definition a version names. The archive never decides the live form — currentForm
   (intake.mjs) reads the shipped file alone. */
export async function definitionFor(key, version) {
  const shipped = serverContent().forms[key];
  if (shipped?.version === Number(version)) return shipped;
  const row = (await many("SELECT definition FROM form_versions WHERE form_key = $1 AND version = $2", [key, version]))[0];
  return row ? row.definition : null;
}

/* What Connect stores: every column the form can have, and each answer as the words the person
   chose rather than option ids (answerWords: a ranking reads "1. Programs", a file its name and
   size). Anonymous forms carry nothing that was not asked. A form with files also lists them —
   question, id, name, type, size and digest, never the bytes — so Connect knows what to collect;
   a column that is confidential says so. An answer chosen from options also comes as its option
   ids (a ranking first choice first), because labels can be edited and ids cannot: Connect maps
   by those, and shows the words. */
export function ingestPayload(sub, def) {
  const columns = answerColumns(def).map((c) => ({ id: c.id, label: c.label, ...(c.confidential ? { confidential: true } : {}) }));
  const answers = {};
  const files = [];
  const optionIds = {};
  for (const [id, v] of Object.entries(sub.answers || {})) {
    const q = id.endsWith(OTHER) ? null : questionById(def, id);
    answers[id] = answerWords(q, v);
    if (q && QUESTION_TYPES[q.type]?.options && v != null) optionIds[id] = q.type === "rank" ? rankOrder(q, v) : v;
    if (q?.type === "resource" && v) optionIds[id] = v;
    if (q?.type !== "file") continue;
    for (const f of Array.isArray(v) ? v : []) {
      if (f && typeof f === "object") files.push({ question: id, fileId: f.fileId, name: f.name, type: f.type, bytes: f.bytes, sha256: f.sha256 });
    }
  }
  return {
    ref: sub.ref,
    form: sub.form_key,
    formTitle: def.title,
    version: sub.form_version,
    receivedAt: new Date(sub.received_at).toISOString(),
    anonymous: !!sub.anonymous,
    columns,
    answers,
    ...(sub.form_key === "recommendation-letter" && sub.context && Object.hasOwn(sub.context, "hiringCycleId") ? { context: hiringContext(sub.form_key, { _cycle: sub.context.hiringCycleId }) } : {}),
    ...(Array.isArray(sub.context?.agreements) && sub.context.agreements.length ? { agreements: sub.context.agreements } : {}),
    ...(Object.keys(optionIds).length ? { optionIds } : {}),
    ...(files.length ? { files } : {}),
  };
}

/* Take up to `limit` due rows of one kind for this worker: one statement, skipping rows another worker holds
   (FOR UPDATE SKIP LOCKED) or claimed in the last CLAIM_SECONDS. force takes failed rows before their wait is
   over, and stuck rows at all (Try again is a person deciding to try once more); forms limits it to those
   form keys. Returns the rows with their submissions.
   The claim itself counts the attempt (attempts = attempts + 1): a delivery is started the
   moment a worker takes the row, not when its outcome is recorded, so a worker that stops
   mid-send leaves a row whose attempts say a copy may have left — a rights deletion reads
   exactly that as an unknown outcome. failed() therefore keeps the count its claim made,
   and sent() clears it: attempts counts the starts since the last recorded outcome. A row
   a run claimed but never started (its budget ran out first) is released at the end of
   the run with its count put back, so only a start that was never resolved stays counted. */
async function claim(kind, { limit, force = false, forms = null }) {
  const token = crypto.randomBytes(12).toString("base64url");
  const ids = await many(
    `UPDATE outbox SET claim_until = now() + ($5::int * interval '1 second'), claim_token = $4, attempts = attempts + 1
      WHERE id IN (
        SELECT o.id FROM outbox o JOIN submissions s ON s.id = o.submission_id
         WHERE o.kind = $1 AND (o.state IN ('pending', 'failed') OR ($2::boolean AND o.state = 'stuck')) AND ($2::boolean OR o.next_at <= now())
           AND (o.claim_until IS NULL OR o.claim_until < now())
           AND ($3::jsonb IS NULL OR s.form_key IN (SELECT jsonb_array_elements_text($3::jsonb)))
         ORDER BY o.next_at, o.id LIMIT $6 FOR UPDATE SKIP LOCKED)
      RETURNING id`, [kind, !!force, forms ? JSON.stringify(forms) : null, token, CLAIM_SECONDS, limit]);
  if (!ids.length) return { token, rows: [] };
  const rows = await many(
    `SELECT o.id AS outbox_id, o.attempts, o.dedupe_key, s.id, s.ref, s.form_key, s.form_version, s.answers, s.anonymous, s.received_at, s.context
       FROM outbox o JOIN submissions s ON s.id = o.submission_id WHERE o.id = ANY($1::bigint[]) ORDER BY o.next_at, o.id`,
    [ids.map((r) => r.id)]);
  return { token, rows };
}

/* A row done, or failed and waiting longer; only while this worker still holds it. */
async function sent(row, token, detail, files = []) {
  return tx(async t => {
    const held = await t.one("UPDATE outbox SET state = 'sent', sent_at = now(), attempts = 0, last_error = NULL, claim_until = NULL, claim_token = NULL WHERE id = $1 AND claim_token = $2 RETURNING id", [row.outbox_id, token]);
    if (!held) return false;
    if (files.length) await t.query("UPDATE uploads SET delivered_at = coalesce(delivered_at, now()) WHERE submission_id = $1 AND file_id = ANY($2::text[])", [row.id, files]);
    await t.query("INSERT INTO submission_events (submission_id, actor, kind, detail) VALUES ($1, 'system', 'delivered', $2::jsonb)", [row.id, JSON.stringify(detail)]);
    return true;
  });
}
/* A row failed: it waits longer and tries again — unless this failure reaches MAX_ATTEMPTS, when the
   row parks in 'stuck', and only a forced run claims it again. The attempt was already counted by
   the claim that started it (claim, above), so this statement keeps the count and reads the
   ceiling and the wait off it. The last error is kept either way, so the staff page can say why
   it stopped. */
async function failed(row, token, e) {
  const wait = Math.min(2 ** row.attempts, MAX_WAIT_MINUTES);
  await q(`UPDATE outbox SET state = CASE WHEN attempts >= $5 THEN 'stuck' ELSE 'failed' END, last_error = $3, claim_until = NULL, claim_token = NULL,
           next_at = now() + ($4::int * interval '1 minute') WHERE id = $1 AND claim_token = $2`,
    [row.outbox_id, token, String(e?.code || "send.failed").slice(0, 60), wait, MAX_ATTEMPTS]);
}

async function ingest(cfg, opts) {
  const deadline = opts.deadline ?? Date.now() + DELIVERY_BUDGET_MS;
  const { token, rows } = await claim("connect.ingest", opts);
  let n = 0, bad = 0;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    try {
      const def = await definitionFor(row.form_key, row.form_version);
      if (!def) throw Object.assign(new Error("no definition"), { code: "form.unknown" });
      const payload = ingestPayload(row, def);
      const uploads = await many("SELECT file_id, question, name, type, bytes, sha256, data FROM uploads WHERE submission_id = $1", [row.id]);
      const files = payload.files || [];
      if (uploads.length !== files.length || uploads.some(u => !files.some(f =>
        f.fileId === u.file_id && f.question === u.question && f.name === u.name &&
        f.type === u.type && f.bytes === u.bytes && f.sha256 === u.sha256))) {
        throw Object.assign(new Error("Attached files do not match the saved form."), { code: "file.changed" });
      }
      const data = new Map(uploads.map(u => [u.file_id, u.data]));
      const result = await deliverForm(cfg, payload, { readFile: id => data.get(id), deadline });
      if (await sent(row, token, { to: "connect", files: result.files.length }, result.files)) n++;
    } catch (e) {
      // Connect refuses an agreement to a document published again after Send. The row waits, named, for a director:
      // it is never resent as agreeing to words the person did not see.
      await failed(row, token, e?.reply?.outOfDate === true ? { code: "agreement.out-of-date" } : e); bad++;
    }
  }
  // Work not started within this invocation's budget remains due for the next run. With no
  // rows claimed there is nothing to release, and the statement is not run at all.
  if (rows.length) await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL, attempts = greatest(attempts - 1, 0) WHERE claim_token = $1", [token]);
  return { sent: n, failed: bad };
}

/* The sender the owner verified, or null: receipts stay held until it is set (RECEIPT_SENDER). */
export const receiptSender = (env = process.env) => (/^[^@\s]+@badgersupports\.org$/.test(env.RECEIPT_SENDER || "") ? env.RECEIPT_SENDER : null);

/* Receipts, once a sender is verified: the held rows are released, then each is handed to Connect's mail path
   with its dedupe key (PROPOSED: Connect's publicReceipt). Never for an anonymous form, whatever its row says. */
async function receipts(cfg, opts) {
  const sender = receiptSender();
  if (!sender) return { sent: 0, failed: 0, configured: false };
  await q("UPDATE outbox SET state = 'pending', hold_reason = NULL WHERE kind = 'mail.receipt' AND state = 'held' AND hold_reason = 'sender-unverified'");
  const { token, rows } = await claim("mail.receipt", opts);
  /* The receipt loop is bounded by the same delivery budget as the ingest loop
     (P19-15): rows not started inside the budget are released back for the next
     run when the loop ends, exactly as the ingest loop releases its own. */
  const deadline = opts.deadline ?? Date.now() + DELIVERY_BUDGET_MS;
  let n = 0, bad = 0;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    if (row.anonymous || !row.answers?.email) {
      await q("UPDATE outbox SET state = 'cancelled', claim_until = NULL, claim_token = NULL WHERE id = $1 AND claim_token = $2", [row.outbox_id, token]);
      continue;
    }
    try {
      await call(cfg, { action: "publicReceipt", dedupeKey: row.dedupe_key, ref: row.ref, form: row.form_key, template: `public.${row.form_key}.receipt`, to: row.answers.email, sender });
      await sent(row, token, { to: "receipt" });
      n++;
    } catch (e) { await failed(row, token, e); bad++; }
  }
  /* Rows the budget cut off keep this run's claim token until it expires unless it
     is cleared here (Q-3027): sent, failed and cancelled rows have already cleared
     or replaced their own claim, so this statement reaches only the unstarted
     rows and makes them claimable by the next run at once, not after
     CLAIM_SECONDS. With no rows claimed there is nothing to release, and the
     statement is not run at all. */
  if (rows.length) await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL, attempts = greatest(attempts - 1, 0) WHERE claim_token = $1", [token]);
  return { sent: n, failed: bad, configured: true };
}

/* Notices to the owning team, once a sender is verified: the held rows are released, then each is
   handed to Connect's mail path with its dedupe key (PROPOSED: Connect's publicNotify). The site
   names no recipient: Connect addresses the notice to the team that owns the form's queue. */
async function notifies(cfg, opts) {
  const sender = receiptSender();
  if (!sender) return { sent: 0, failed: 0, configured: false };
  await q("UPDATE outbox SET state = 'pending', hold_reason = NULL WHERE kind = 'mail.notify' AND state = 'held' AND hold_reason = 'sender-unverified'");
  const { token, rows } = await claim("mail.notify", opts);
  const deadline = opts.deadline ?? Date.now() + DELIVERY_BUDGET_MS;
  let n = 0, bad = 0;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    try {
      await call(cfg, { action: "publicNotify", dedupeKey: row.dedupe_key, ref: row.ref, form: row.form_key, template: `public.${row.form_key}.notify`, sender });
      await sent(row, token, { to: "notify" });
      n++;
    } catch (e) { await failed(row, token, e); bad++; }
  }
  /* Rows the deadline cut off release this run's claims on the way out, as the
     ingest and receipt loops do, so the next run can claim them at once. */
  if (rows.length) await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL, attempts = greatest(attempts - 1, 0) WHERE claim_token = $1", [token]);
  return { sent: n, failed: bad, configured: true };
}

/* Backup rows, once the workbook is set up (backup.mjs): written together, each kept once by its reference. */
async function backups(opts) {
  const b = backupConfig();
  if (!b) return { sent: 0, failed: 0, configured: false };
  if (opts.deadline && Date.now() >= opts.deadline) return { sent: 0, failed: 0, configured: true, deferred: true };
  const { token, rows } = await claim("sheets.backup", opts);
  if (!rows.length) return { sent: 0, failed: 0, configured: true };
  try {
    const written = await writeBackup(b, rows);
    let n = 0;
    for (const row of rows) if (written.has(row.ref)) { await sent(row, token, { to: "backup" }); n++; } else await failed(row, token, { code: "backup.missing" });
    return { sent: n, failed: rows.length - n, configured: true };
  } catch (e) {
    /* The write may have partly landed: writeBackup appends a form's rows before it rewrites the
       Start and Dashboard tabs, so a late failure can leave answers already in the workbook
       (T14-M12). Marking every row failed and releasing its claim would leave that copy invisible
       to a rights deletion, which collects only 'sent' rows. Reconcile once instead — writeBackup
       is idempotent (a reference already in its tab is not written again), so the retry's answer,
       or the references the failed attempt names on its error, say which rows are truly there;
       only the rest are failed. */
    /* The reconcile keeps the references either attempt confirmed: the retry can fail
       earlier than the first attempt did, and its smaller set must not discard references
       the first attempt already placed in the workbook. */
    let present = e?.backupPresent instanceof Set ? new Set(e.backupPresent) : null;
    try {
      const retry = await writeBackup(b, rows);
      present = present ? new Set([...present, ...retry]) : retry;
    } catch (e2) {
      if (e2?.backupPresent instanceof Set) present = present ? new Set([...present, ...e2.backupPresent]) : e2.backupPresent;
    }
    if (!present) {
      for (const row of rows) await failed(row, token, e);
      return { sent: 0, failed: rows.length, configured: true };
    }
    let n = 0;
    for (const row of rows) if (present.has(row.ref)) { await sent(row, token, { to: "backup" }); n++; } else await failed(row, token, { code: "backup.missing" });
    return { sent: n, failed: rows.length - n, configured: true };
  }
}

/* When the outbox next has work it can do, written where a scheduled run reads it without the database
   (published.mjs, noteSet). Kinds not set up here are left out, so a row that cannot be sent never keeps
   the database awake. */
const activeKinds = () => [connectConfig() && "connect.ingest", connectConfig() && receiptSender() && "mail.receipt", connectConfig() && receiptSender() && "mail.notify", connectConfig() && receiptSender() && "mail.rights", backupConfig() && "sheets.backup"].filter(Boolean);
/* How long a "nothing due" note is trusted (T14-M14): an empty note used to hold forever, so one
   that landed over work — or under a world that changed — put every later scheduled run to sleep
   indefinitely. Twenty-four hours bounds it: past that, a scheduled run checks the database once
   and leaves a fresh note behind. New mail spoils the note at once, so the bound is only the
   backstop for a spoil that never landed. A note naming a due time is not bounded this way; its
   time is the bound. */
export const OUTBOX_NOTE_MAX_AGE_MS = 24 * 60 * 60_000;
async function noteNextDue() {
  const kinds = activeKinds();
  /* The note is written only if it did not change while the database was being asked (T14-M14):
     a submission saved during the query spoils the note (published.mjs spoilOutboxNote), and an
     unconditional write from the older query would land after that spoil and report "nothing due"
     over the new work. A changed note restarts the computation from the newer state; a note that
     keeps changing is left as its newest writer wrote it — the scheduled run trusts a spoiled
     note (at: 0) and wakes, which is the safe direction. */
  for (let attempt = 0; attempt < 3; attempt++) {
    /* A failed note read is not "no note" (Q-3014): noteGetEntry throws on a read
       error and returns null only for a confirmed-absent key, and the two must stay
       distinct. On a read error this computation writes nothing at all — an
       unconditional write from a blind read could land after a spoil (at: 0) that
       arrived during the query and erase it, putting the scheduled run back to
       sleep behind the stale note. The caller already tolerates a failed
       noteNextDue; the next delivery run recomputes the note. */
    let before, after, r;
    try {
      before = await noteGetEntry("outbox-next");
      /* Only claimable states count toward the note (Q-3029): claim() takes 'pending' and
         'failed' (and 'stuck' only when forced), never 'held' — a held row is released inside
         a run, not by one. A held row's next_at is its insertion time (migration 001 defaults
         it to now() and the held inserts set none), so counting it pins the note in the past
         and the scheduled run wakes on every tick for as long as the row sits held — the same
         fault the stuck rule above names ("nothing wakes the schedule for a stuck row"). A
         hold released by a configuration change is picked up by the next natural wake or by
         the empty note's 24-hour backstop, never by a standing wake of its own. */
      r = kinds.length ? await one("SELECT min(greatest(next_at, coalesce(claim_until, next_at))) AS at FROM outbox WHERE state IN ('pending', 'failed') AND kind = ANY($1::text[])", [kinds]) : null;
      after = await noteGetEntry("outbox-next");
    } catch { return; }
    /* Entry versions are compared across the query as well as values (Q-3112):
       a spoil that rewrites the note with the identical { at: 0, kinds: null }
       value while the query runs changes only the entry's etag, so a
       value-only comparison passes over it and the conditional write below —
       keyed to the newer etag — would land over that spoil and erase the
       notification it recorded. An etag that moved restarts the computation
       from the newer state, exactly as a changed value does; entries that
       carry no etag fall back to the value comparison alone. */
    if ((before?.etag ?? null) !== (after?.etag ?? null)) continue;
    if (JSON.stringify(before?.value ?? null) !== JSON.stringify(after?.value ?? null)) continue;
    const value = { at: r?.at ? new Date(r.at).toISOString() : null, kinds, writtenAt: new Date().toISOString() };
    /* The write itself is conditional on the copy just read (P19-16): a spoil landing
       between that read and this write refuses the write instead of being overwritten
       by the stale note, and the loop recomputes from the newer state. A confirmed-absent
       note (after === null) is written only if the key is still new. There is no
       unconditional path. */
    const res = await noteSetEntry("outbox-next", value, after ? { onlyIfMatch: after.etag, expected: after.value } : { onlyIfNew: true }).catch(() => null);
    if (res?.modified) return;
  }
}

/* Send whatever is due to Connect. force sends failed rows now, without waiting out their back-off. forms,
   when given, is the list of form keys to send and nothing else; null means every form. */
async function run({ limit, force, forms }) {
  /* Records requests filed since the last wake are handled on any delivery run (rights.mjs):
     the handling itself needs no Connect setup, so it runs before the early return below. */
  await processPendingRights().catch(() => {});
  /* Delivered files' byte copies past their thirty days go on the same wakes (files.mjs):
     a run is already awake, and an idle site never reaches here. */
  await sweepDeliveredFileBytes().catch(() => {});
  const cfg = connectConfig();
  if (!cfg) {
    /* A forced run is the staff recovery path, and the backup kind needs no Connect
       configuration — the scheduled worker serves it in exactly this state — so a
       forced run still runs backups, and only that kind. The Connect kinds report
       configured: false, as before. */
    if (!force || (forms && !forms.length)) return { sent: 0, failed: 0, configured: false };
    try {
      const backupR = await backups({ limit, force, forms });
      return { sent: backupR.sent || 0, failed: backupR.failed || 0, configured: false, backup: backupR };
    } finally {
      await noteNextDue().catch(() => {});
    }
  }
  if (forms && !forms.length) return { sent: 0, failed: 0, configured: true };
  // An explicit permitted retry also repairs legacy rows marked sent before their PDFs arrived.
  if (force) await q(`UPDATE outbox o SET state = 'pending', sent_at = NULL, next_at = now()
    WHERE o.kind = 'connect.ingest' AND o.state = 'sent'
      AND (o.claim_until IS NULL OR o.claim_until < now())
      AND EXISTS (SELECT 1 FROM uploads u WHERE u.submission_id = o.submission_id AND u.delivered_at IS NULL)
      AND ($1::jsonb IS NULL OR o.submission_id IN (SELECT id FROM submissions WHERE form_key IN (SELECT jsonb_array_elements_text($1::jsonb))))`,
    [forms ? JSON.stringify(forms) : null]);
  try {
    const r = await ingest(cfg, { limit, force, forms });
    if (!force) return { ...r, configured: true };
    /* Try again is a person's decision to retry, and it covers every kind (T14-M13): a forced run
       used to call ingest alone, so a receipt, notice or backup row that had parked in 'stuck'
       after five failures had no path back — the scheduled run never claims stuck rows and this
       was the only forced run. The other kinds run with the same force and form scope; the totals
       cover everything the run sent, and each kind's own result rides along by name. */
    const receiptsR = await receipts(cfg, { limit, force, forms });
    const notifiesR = await notifies(cfg, { limit, force, forms });
    const backupR = await backups({ limit, force, forms });
    /* The rights-mail queue is global, not a form: a form-scoped retry (forms given)
       never forces it out of back-off and never sees its totals. Only an unscoped
       run (forms null) carries it, as before. */
    const rightsR = forms === null ? await deliverRightsMail({ limit, force: true }) : null;
    const parts = [r, receiptsR, notifiesR, backupR, ...(rightsR ? [rightsR] : [])];
    return {
      sent: parts.reduce((n, p) => n + (p.sent || 0), 0),
      failed: parts.reduce((n, p) => n + (p.failed || 0), 0),
      configured: true,
      ingest: r, receipts: receiptsR, notifies: notifiesR, backup: backupR,
      ...(rightsR ? { rightsMail: rightsR } : {}),
    };
  } finally {
    // Even a failed run rewrites when work is next due, so the scheduled run's note never
    // says "nothing due" over rows this run left waiting.
    await noteNextDue().catch(() => {});
  }
}

/* One delivery run at a time in this process: a second caller waits for the first. Another instance may run
   at the same moment; claim() keeps them off each other's rows. */
export function deliverDue({ limit = 5, force = false, forms = null } = {}) {
  const next = inflight.then(() => run({ limit, force, forms }));
  inflight = next.catch(() => {});
  return next;
}

/* Tests run two workers at once, as two instances would, without this process's queue. */
export const deliverOnce = (opts = {}) => run({ limit: 5, force: false, forms: null, ...opts });

/* What a scheduled function calls. It reads when work is next due without the database, and returns at once
   when nothing is (or nothing can be sent); otherwise it sends every kind that is set up, then notes when
   work is next due. A note it cannot read counts as work due, so a fault never stops delivery. */
export async function runOutbox({ now = Date.now(), limit = 20, deadline } = {}) {
  let note;
  try { note = await noteGet("outbox-next"); } catch { note = undefined; }
  // the note holds only while the same kinds are set up: a sender or a workbook switched on since wakes it
  const same = note && JSON.stringify(note.kinds || []) === JSON.stringify(activeKinds());
  // a "nothing due" note holds only within its lifetime (OUTBOX_NOTE_MAX_AGE_MS): one with no
  // writtenAt, or an old one, is not trusted — the run checks the database and leaves a fresh note
  const emptyFresh = note?.at === null && !!note.writtenAt && Date.parse(note.writtenAt) + OUTBOX_NOTE_MAX_AGE_MS > now;
  if (same && ((note.at === null && emptyFresh) || Date.parse(note.at) > now)) return { woke: false };
  /* The database-awake guard (lib/db-awake-guard.mjs): this point is where the run
     would wake the database, and the guard is consulted before any statement runs.
     A refused episode answers exactly as a quiet run does. Only the scheduled
     caller passes here — a signed-in person's own retry calls deliver() directly. */
  const guard = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick", now });
  if (!guard.allowed) return { woke: false, guardRefused: true, episodes: guard.episodes };
  /* The whole pass shares one deadline (Q-3244): each kind is handed the time
     remaining, not a budget of its own, so the kinds' budgets cannot add up past
     the scheduled function's limit. A kind the deadline reaches first is not
     started at all — its rows stay due for the next run — and the next-due note
     is still written on the way out. */
  const passDeadline = deadline ?? now + DELIVERY_BUDGET_MS;
  const left = () => passDeadline - Date.now();
  const deferred = (configured) => ({ sent: 0, failed: 0, configured, deferred: true });
  try {
    await processPendingRights().catch(() => {});
    await sweepDeliveredFileBytes().catch(() => {});
    const cfg = connectConfig();
    return {
      woke: true,
      ingest: cfg ? (left() > 0 ? await ingest(cfg, { limit, deadline: passDeadline }) : deferred(true)) : { configured: false },
      receipts: cfg ? (left() > 0 ? await receipts(cfg, { limit, deadline: passDeadline }) : deferred(true)) : { configured: false },
      notifies: cfg ? (left() > 0 ? await notifies(cfg, { limit, deadline: passDeadline }) : deferred(true)) : { configured: false },
      rightsMail: cfg && receiptSender() ? (left() > 0 ? await deliverRightsMail({ limit, deadline: passDeadline }) : deferred(true)) : { configured: false },
      backup: left() > 0 ? await backups({ limit: 200, deadline: passDeadline }) : deferred(!!backupConfig()),
    };
  } finally {
    await noteNextDue().catch(() => {});
  }
}

/* Tests wait for the run a submission kicked off. */
export const deliveriesSettled = () => inflight;

/* Per form: how many rows are waiting, sent, failing and parked (stuck) — for every kind, not
   only the Connect ingest the staff page first showed (WF89-19). The ingest counts keep their
   own fields, as before; the other kinds ride in `kinds`, with held mail and the failed/stuck
   totals of the mail and backup kinds counted out on their own, so the staff page can say
   "receipts are held" and how many are waiting without opening the database. The last error is
   kept for stuck rows as well as failed ones (WF89-20): a parked row is the one a person must
   act on, so its reason is the one the page most needs. */
export async function deliveryCounts() {
  const rows = await many(
    `SELECT s.form_key, o.kind, CASE WHEN o.kind = 'connect.ingest' AND o.state = 'sent' AND EXISTS
       (SELECT 1 FROM uploads u WHERE u.submission_id = s.id AND u.delivered_at IS NULL)
       THEN 'pending' ELSE o.state END AS state, count(*)::int AS n, max(o.last_error) AS last_error
       FROM outbox o JOIN submissions s ON s.id = o.submission_id
      GROUP BY s.form_key, o.kind, 3`);
  const out = {};
  for (const r of rows) {
    const f = (out[r.form_key] ||= { pending: 0, sent: 0, failed: 0, held: 0, cancelled: 0, stuck: 0, lastError: null,
      kinds: {}, heldMail: 0, mailFailed: 0, mailStuck: 0, backupFailed: 0, backupStuck: 0 });
    const k = (f.kinds[r.kind] ||= { pending: 0, sent: 0, failed: 0, held: 0, cancelled: 0, stuck: 0, lastError: null });
    k[r.state] = r.n;
    if (r.state === "failed" || r.state === "stuck") {
      if (r.last_error) k.lastError = r.last_error;
      if (r.kind === "mail.receipt" || r.kind === "mail.notify") { if (r.state === "failed") f.mailFailed += r.n; else f.mailStuck += r.n; }
      if (r.kind === "sheets.backup") { if (r.state === "failed") f.backupFailed += r.n; else f.backupStuck += r.n; }
    }
    if ((r.kind === "mail.receipt" || r.kind === "mail.notify") && r.state === "held") f.heldMail += r.n;
    if (r.kind === "connect.ingest") {
      f[r.state] = r.n;
      if ((r.state === "failed" || r.state === "stuck") && r.last_error) f.lastError = r.last_error;
    }
  }
  return out;
}
