/* Visitor records requests: a person asks to see, correct, or delete what this site holds about
 * them, and the site carries the request out itself.
 *
 * The page is unadvertised (rights-page.mjs): an address leadership can hand to one person. The
 * proof that the requester is the person the records are about is control of the mailbox the
 * records name — the same proof a form receipt would rest on. The flow:
 *
 *   start     the person gives the email address they sent a form from. The answer is the same
 *             whatever the address's history; only an address this site holds records under is
 *             emailed a link, and the matching work happens after the answer (router.mjs).
 *   exchange  the link's token — in the address's fragment, so it reaches no server log — is
 *             spent for a one-hour session bound to that address. The session files one request,
 *             for its own address only: the filed request takes its address from the session,
 *             never from anything the browser sends.
 *   file      filing activates the request (below). Nothing about any record is ever shown on
 *             the page: an access copy travels by email to the verified address, and only there.
 *
 * What each kind does when it is filed (processRequest):
 *   access     the copy is assembled from the site's own stores and emailed to the verified
 *              address. It is never shown on the page.
 *   deletion   everything this site holds under the address is deleted in one transaction —
 *              the submissions, their history, their uploaded files, and every outbox row that
 *              would still carry them onward. A copy that already left (an ingest Connect
 *              accepted, a backup row written) cannot be called back from here: the request
 *              then waits for a person, with those references kept, and the notice goes out
 *              only when a director finishes it on the staff page.
 *   correction a new email address named in the person's words is confirmed by a link to that
 *              new address, and confirming swaps the address on every record. Anything else
 *              is a person's judgement: the request waits on the staff page, and finishing it
 *              there sends the notice — the standard words, or the director's own.
 *
 * The notice: when a request is done, the requester is emailed the outcome (the copy itself for
 * an access request). Mail leaves this site the way all its mail does — through Connect, from
 * the verified sender (deliver.mjs) — so a rights email waits, held, until that sender is set.
 * The words are this site's own text keys, carried in the call, so they are edited where every
 * other word on this site is edited.
 *
 * When a request is done and its notice has been sent, its address is replaced by a keyed
 * fingerprint: the finished record says what was done, and can no longer be read back to an
 * address. A completed deletion goes further at the moment it completes: the tokens and
 * sessions that name the address (rights_tokens, rights_sessions) are deleted in the same
 * transaction, so no tracking record keeps the address once the erasure it served is done.
 */

import crypto from "node:crypto";
import { q, one, many, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { call, connectConfig } from "./connect.mjs";
import { receiptSender } from "./deliver.mjs";
import { answersForPerson } from "./intake.mjs";
import { makeT } from "../../src/shared/text.mjs";
import { allQuestions } from "../../src/shared/forms.mjs";
import { spoilOutboxNote } from "./published.mjs";

/* The page's address. Unguessable on purpose: it is a link to hand to one person, and it is in
 * no menu, footer, sitemap or index (rights-page.mjs draws it; a test holds the line). */
export const RIGHTS_PATH = "/records-r6ywf7c8zx94wsvf";
export const RIGHTS_COOKIE = "__Host-bss_rights";

const KINDS = new Set(["access", "correction", "deletion"]);
const TOKEN_HOURS = 24;
const SESSION_MINUTES = 60;
export const RIGHTS_SESSION_SECONDS = SESSION_MINUTES * 60;
const SENDS_PER_DAY = 3;
const DETAILS_MAX = 2000;
const CUSTOM_MAX = 2000;
/* The address shape src/shared/forms.mjs checks form answers against (its EMAIL_RE). */
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
/* The same shape without its anchors, for finding an address inside a person's own words. */
const EMAIL_FIND_RE = /[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;
const REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const randomToken = () => crypto.randomBytes(24).toString("base64url");

/* The key the address fingerprints are made under: its own, or the rate limiter's salt. With
 * neither, production refuses — the same fail-closed rule connectionHash keeps (http.mjs). */
function rightsKey() {
  const k = process.env.RIGHTS_KEY || process.env.RATE_SALT || (process.env.LOCAL_DB === "pglite" ? "local-only" : null);
  if (!k) throw new HttpError(503, "config.missing");
  return k;
}
const fingerprint = (address, scope) => crypto.createHmac("sha256", rightsKey()).update(`${scope}:${address}`).digest("hex");
/* For the day's send count the fingerprint carries the day, so it names nobody tomorrow. */
const dayFingerprint = (address, day) => fingerprint(address, `rights-send:${day}`);
const tombstone = (address) => fingerprint(address, "rights-done");
/* One lock per address, taken inside the transaction that reads or purges that address's
 * records: the access copy's assembly and the deletion purge take the same lock, so a copy
 * is never assembled from records a deletion is purging, nor queued after that deletion has
 * committed (PR #19, P19-3). The lock key is the address's fingerprint, never the address. */
const lockAddress = (tr, address) => tr.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rights-addr:${fingerprint(address, "rights-lock")}`]);

const t = () => makeT(serverContent().text);
const normalise = (v) => String(v || "").trim().toLowerCase();

function newRef() {
  const bytes = crypto.randomBytes(8);
  const body = [...bytes].map((b) => REF_ALPHABET[b % 32]).join("");
  return `RR-${body.slice(0, 4)}-${body.slice(4)}`;
}

/* The email-typed question ids of ONE form's definition. Identity matching is per form:
 * a question id that is an email question on one form may be a plain text question on
 * another, and an address typed into that text question is not the typist's address —
 * matching it would hand one visitor another's submissions to read, correct and delete.
 * With no definition to resolve, only the standing email key is trusted. */
const emailKeysFor = (def) => {
  if (!def) return ["email"];
  try {
    const ids = [];
    for (const { q: question } of allQuestions(def)) if (question.type === "email") ids.push(question.id);
    return ids;
  } catch { return ["email"]; }
};

/* A submission's own definition, resolved the way deliver.mjs's definitionFor resolves
 * it: the shipped file when it is the version named — the archive holds the shipped
 * definition of each version (intake.mjs), so the two agree, and the file is the one
 * source — or the archived version when the shipped file has moved past it. The lookup
 * runs on the caller's runner, so a read inside a transaction reads under that
 * transaction's locks. */
async function definitionForSubmission(sub, run) {
  const shippedDef = serverContent().forms?.[sub.form_key];
  if (shippedDef?.version === Number(sub.form_version)) return shippedDef;
  const defRow = (await run.many("SELECT definition FROM form_versions WHERE form_key = $1 AND version = $2", [sub.form_key, sub.form_version]).catch(() => []))[0];
  return defRow ? defRow.definition : null;
}

/* Every submission this site holds under an address: its email answer — under a question
 * that is email-typed in ITS OWN form's definition — is the address. Any answer equal to
 * the address narrows the candidates (an archived form version's email question may not
 * appear in any shipped definition's key set); each candidate is then matched against its
 * own form's email questions alone, and only those matches are returned. A form's context
 * never holds an address (intake.mjs), and nothing else in the database keys a visitor
 * by one. */
export async function submissionsForAddress(address, run = { many }) {
  const candidates = await run.many(
    `SELECT s.id, s.ref, s.form_key, s.form_version, s.answers, s.received_at
       FROM submissions s
      WHERE EXISTS (SELECT 1 FROM jsonb_each_text(s.answers) e WHERE lower(e.value) = $1)
      ORDER BY s.received_at, s.id`, [address]);
  const defs = new Map();
  const matched = [];
  for (const sub of candidates) {
    const cacheKey = `${sub.form_key}:${sub.form_version}`;
    if (!defs.has(cacheKey)) defs.set(cacheKey, await definitionForSubmission(sub, run));
    const keys = emailKeysFor(defs.get(cacheKey));
    const answers = sub.answers || {};
    if (keys.some((k) => typeof answers[k] === "string" && answers[k].toLowerCase() === address)) matched.push(sub);
  }
  return matched;
}

/* ------------------------------------------------------------------ the mail
 * A records email is an outbox row of its own kind, with no submission: its words ride in the
 * row's payload, composed from the text registry at queue time. deliverRightsMail below sends
 * the rows the way receipts are sent (deliver.mjs): through Connect, from the verified sender,
 * held until there is one. Once a row is sent its payload is cut back to the template and the
 * reference, so a sent copy or a verified address does not sit in the queue. */

/* The insert alone, on any query runner: a caller carrying out a request transition runs
 * it inside that transition's transaction, so the queued mail and the state it belongs to
 * commit together or not at all (PR #14, T14-39). */
async function insertMail({ template, to, subject, text, dedupe, requestRef = null }, run = q) {
  const sender = receiptSender();
  const held = !sender || !connectConfig();
  await run(
    `INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason, payload)
     VALUES ('mail.rights', NULL, $1, $2, $3, $4::jsonb) ON CONFLICT (dedupe_key) DO NOTHING`,
    [dedupe, held ? "held" : "pending", held ? "sender-unverified" : null,
     JSON.stringify({ template, to, subject, text, sender: sender || null, requestRef })]);
}

async function queueMail(mail) {
  await insertMail(mail);
  await spoilOutboxNote();
}

const mailText = (heading, paragraphs, link = null, button = null) => {
  const lines = [heading, ""];
  for (const p of paragraphs) lines.push(p, "");
  if (link) lines.push(`${button}:`, link, "");
  lines.push(t()("rights.mail.signoff"));
  return lines.join("\n");
};

function linkMail(address, raw, origin) {
  const words = t();
  return {
    template: "link", to: address,
    subject: words("rights.mail.link.subject"),
    text: mailText(words("rights.mail.link.heading"),
      [words("rights.mail.link.body"), words("rights.mail.note", { hours: TOKEN_HOURS })],
      `${origin}${RIGHTS_PATH}/#t=${raw}`, words("rights.mail.link.button")),
    dedupe: `rights:link:${sha256(raw).slice(0, 32)}`,
  };
}

function swapMail(address, raw, origin) {
  const words = t();
  return {
    template: "swap", to: address,
    subject: words("rights.mail.swap.subject"),
    text: mailText(words("rights.mail.swap.heading"),
      [words("rights.mail.swap.body"), words("rights.mail.note", { hours: TOKEN_HOURS })],
      `${origin}${RIGHTS_PATH}/#t=${raw}`, words("rights.mail.swap.button")),
    dedupe: null, // set by the caller, which knows the request's ref
  };
}

function noticeMail(request, custom) {
  const words = t();
  const body = custom || words(`rights.mail.done.${request.kind}`);
  return {
    template: "notice", to: request.address,
    subject: words("rights.mail.done.subject"),
    text: mailText(words("rights.mail.done.subject"), [body]),
    dedupe: `rights:${request.ref}:notice`, requestRef: request.ref,
  };
}

/* Send the rights mail that is due: the held rows first released when a sender and a connection
 * exist, then each due row claimed the way the outbox's other kinds are claimed (deliver.mjs),
 * so two runs never send one row twice. A row that fails waits longer each time and parks at
 * the same ceiling the outbox keeps. A forced run (a person's Try again, through deliver.mjs)
 * also claims parked stuck rows and rows still in their wait; an ordinary run never does. */
const MAX_ATTEMPTS = 5;
const CLAIM_SECONDS = 120;
export async function deliverRightsMail({ limit = 5, force = false, deadline = null } = {}) {
  const cfg = connectConfig();
  const sender = receiptSender();
  if (!cfg || !sender) return { sent: 0, failed: 0, configured: false };
  await q("UPDATE outbox SET state = 'pending', hold_reason = NULL WHERE kind = 'mail.rights' AND state = 'held' AND hold_reason = 'sender-unverified'");
  const token = crypto.randomBytes(12).toString("base64url");
  const ids = await many(
    `UPDATE outbox SET claim_until = now() + ($2::int * interval '1 second'), claim_token = $1
      WHERE id IN (SELECT id FROM outbox WHERE kind = 'mail.rights' AND (state IN ('pending', 'failed') OR ($4::boolean AND state = 'stuck'))
        AND ($4::boolean OR next_at <= now()) AND (claim_until IS NULL OR claim_until < now())
        ORDER BY next_at, id LIMIT $3 FOR UPDATE SKIP LOCKED)
      RETURNING id`, [token, CLAIM_SECONDS, limit, !!force]);
  if (!ids.length) return { sent: 0, failed: 0, configured: true };
  const rows = await many("SELECT id, dedupe_key, attempts, payload FROM outbox WHERE id = ANY($1::bigint[]) ORDER BY next_at, id",
    [ids.map((r) => r.id)]);
  let sent = 0, failed = 0;
  for (const row of rows) {
    if (deadline && Date.now() >= deadline) break;
    const p = row.payload || {};
    try {
      await call(cfg, { action: "publicRightsMail", dedupeKey: row.dedupe_key, template: `public.rights.${p.template}`, to: p.to, sender, subject: p.subject, text: p.text });
      /* The notice is recorded BEFORE the row is marked sent (PR #14, T14-37): if the
       * recording fails, the row is still claimed, so the catch below parks it as failed
       * and a later run retries the recording — Connect dedupes the repeated send by the
       * row's dedupe key, so no second copy is mailed. Marking sent first would strand
       * the request: a 'sent' row is never selected again, and the request would stay
       * queued with its address unscrubbed. */
      if (p.requestRef && (p.template === "notice" || p.template === "copy")) await noteNoticeSent(p.requestRef);
      const held = await one("UPDATE outbox SET state = 'sent', sent_at = now(), last_error = NULL, claim_until = NULL, claim_token = NULL, payload = $3::jsonb WHERE id = $1 AND claim_token = $2 RETURNING id",
        [row.id, token, JSON.stringify({ template: p.template, requestRef: p.requestRef || null })]);
      if (!held) continue;
      sent++;
    } catch (e) {
      failed++;
      const wait = Math.min(2 ** (row.attempts + 1), 15);
      await q(`UPDATE outbox SET state = CASE WHEN attempts + 1 >= $5 THEN 'stuck' ELSE 'failed' END, attempts = attempts + 1,
               last_error = $3, claim_until = NULL, claim_token = NULL, next_at = now() + ($4::int * interval '1 minute')
                WHERE id = $1 AND claim_token = $2`,
        [row.id, token, String(e?.code || "send.failed").slice(0, 60), wait, MAX_ATTEMPTS]);
    }
  }
  if (rows.length) await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL WHERE claim_token = $1", [token]);
  return { sent, failed, configured: true };
}

/* A request's notice has been sent: the request row gives up its address for the fingerprint,
 * once the request itself is done. A row still waiting for a person keeps its address — the
 * person needs it, and the notice has not gone. */
async function noteNoticeSent(ref) {
  const r = await one("SELECT id, address, state FROM rights_requests WHERE ref = $1", [ref]);
  if (!r) return;
  await q("UPDATE rights_requests SET notice_state = 'sent' WHERE id = $1", [r.id]);
  if (r.state === "done" && r.address) {
    /* The correction's new address rides in the outcome while the swap is live; it comes out
       with the address, so a finished record cannot be read back to either address (tier-2
       review, finding L1). The free-text fields go with it: an address the person wrote into
       their own words, or a director wrote into the custom notice, is still the address in
       storage, so a finished record keeps neither (PR #14, T14-40). */
    await q("UPDATE rights_requests SET address = NULL, address_hash = $2, outcome = outcome - 'newAddress', details = '', notice_custom = NULL WHERE id = $1", [r.id, tombstone(r.address)]);
  }
}

/* Scrub the requests whose access copies a cancellation has just taken. A
 * cancelled copy is never sent, so the notice flow that scrubs a finished
 * request after its send can never reach these rows: without this, a completed
 * erasure (or a correction) would leave the access request's address and
 * free-text fields in storage indefinitely. Runs inside the cancelling
 * transaction, over the copies it cancelled; the request's notice state goes
 * back to 'none', as no notice is outstanding for it any more. */
async function scrubCancelledCopyRequests(tr, address) {
  const rows = await tr.many(
    `SELECT DISTINCT payload->>'requestRef' AS ref FROM outbox
      WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1 AND state = 'cancelled'`, [address]);
  for (const { ref } of rows) {
    if (!ref) continue;
    const req = await tr.one("SELECT id, address FROM rights_requests WHERE ref = $1 AND state = 'done'", [ref]);
    if (req?.address) {
      await tr.query("UPDATE rights_requests SET address = NULL, address_hash = $2, outcome = outcome - 'newAddress', details = '', notice_custom = NULL, notice_state = 'none' WHERE id = $1",
        [req.id, tombstone(req.address)]);
    }
  }
}

/* ------------------------------------------------------------------ the flow */

/* The email step. Answers nothing about the address: the router replies before this runs, and
 * this only ever emails an address the site holds records under, at most SENDS_PER_DAY times
 * a day. Returns what happened, for tests and the log — never for the reply. */
export async function startRequest(rawAddress, { origin, now = new Date() } = {}) {
  const address = normalise(rawAddress);
  if (!EMAIL_RE.test(address)) return { mailed: false, why: "shape" };
  const subs = await submissionsForAddress(address);
  if (!subs.length) return { mailed: false, why: "none" };
  const day = now.toISOString().slice(0, 10);
  const fp = dayFingerprint(address, day);
  const counted = await tx(async (tr) => {
    await tr.query("DELETE FROM rights_sends WHERE day < $1::date - interval '2 days'", [day]);
    const r = await tr.one(
      `INSERT INTO rights_sends (day, address_hash, n) VALUES ($1, $2, 1)
       ON CONFLICT (day, address_hash) DO UPDATE SET n = rights_sends.n + 1 RETURNING n`, [day, fp]);
    return r.n;
  });
  if (counted > SENDS_PER_DAY) return { mailed: false, why: "cap" };
  const raw = randomToken();
  await q("INSERT INTO rights_tokens (token_hash, purpose, address, expires_at) VALUES ($1, 'verify', $2, now() + ($3::int * interval '1 hour'))",
    [sha256(raw), address, TOKEN_HOURS]);
  await queueMail(linkMail(address, raw, origin));
  await deliverRightsMail().catch(() => {});
  return { mailed: true };
}

/* Spend a link. A verify link buys the session (its id is returned, for the cookie); a swap
 * link carries out the correction it confirms. Anything else — spent, expired, unknown — is
 * the same refusal. */
export async function exchange(rawToken, { origin } = {}) {
  if (!rawToken || typeof rawToken !== "string") return null;
  const row = await one("SELECT * FROM rights_tokens WHERE token_hash = $1", [sha256(rawToken)]);
  if (!row || row.used_at || new Date(row.expires_at) <= new Date()) return null;
  /* The token is spent LAST, once the work it authorises has completed (PR #14, T14-38):
   * spending it first meant a failure in the swap or the session insert left the link
   * permanently spent, and a swap whose answers had already changed could still be routed
   * to swapExpired. A failure now leaves the link usable, and the retry re-runs the work —
   * both operations are safe to run again (the swap's writes are conditional on the request
   * still processing, and its notice is deduped at queueing). The spend itself stays a
   * conditional update, so two exchanges racing on one link land exactly one success: the
   * loser of a verify race removes the session it just created, and the loser of a swap
   * race is refused the same way a spent link is. */
  if (row.purpose === "swap") {
    /* The spend below is only for a swap that applied. One that did not — a delivery or
       an access copy under a live claim, or a request that has moved out of 'processing'
       since the link was sent — changed nothing, so the link is not spent and the answer
       names the block: the visitor is told to try again, not that the address changed,
       and the request is not left to be escalated as though the visitor never confirmed
       (it escalates only when the link itself expires, as an unconfirmed one does). */
    const applied = await applySwap(row);
    if (!applied) return { kind: "blocked" };
    const spent = await one("UPDATE rights_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id", [row.id]);
    if (!spent) return null;
    return { kind: "swap" };
  }
  const session = randomToken();
  await q("INSERT INTO rights_sessions (id_hash, address, expires_at) VALUES ($1, $2, now() + ($3::int * interval '1 minute'))",
    [sha256(session), row.address, SESSION_MINUTES]);
  const spent = await one("UPDATE rights_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id", [row.id]);
  if (!spent) {
    await q("DELETE FROM rights_sessions WHERE id_hash = $1", [sha256(session)]);
    return null;
  }
  return { kind: "verify", session };
}

/* The session a cookie names, or null: spent, expired and unknown are one answer. A session
 * that has filed is spent for every purpose, the page's own check included (tier-2 review,
 * finding L6). */
/* As the staff session's dead-hash memory (staff.mjs, burn hunt round 3): a made-up
   rights cookie cost a SELECT on every ask. Bounded, hashes only, ten minutes; a cold
   instance still pays the one SELECT. */
const deadRightsSessions = new Map();
/* Hashes a lookup has already answered for: no session row, or a row with no
   filed request. The filed-reference lookup (filedRefForSession) consults this
   memory before paying its own SELECT, so a cookie with nothing to recover
   costs one statement on its first ask and none on repeats. A hash is never
   recorded here once a filed reference has been found for it. */
const unfiledRightsSessions = new Map();
export function forgetDeadRightsSessions() { deadRightsSessions.clear(); unfiledRightsSessions.clear(); }
const rememberUnfiled = (hash) => {
  if (unfiledRightsSessions.size >= 512) unfiledRightsSessions.clear();
  unfiledRightsSessions.set(hash, Date.now() + 10 * 60_000);
};

export async function sessionFor(cookieValue) {
  if (!cookieValue) return null;
  const hash = sha256(cookieValue);
  if ((deadRightsSessions.get(hash) || 0) > Date.now()) return null;
  const s = await one("SELECT * FROM rights_sessions WHERE id_hash = $1", [hash]);
  if (!s || s.filed_request_id || new Date(s.expires_at) <= new Date()) {
    if (deadRightsSessions.size >= 512) deadRightsSessions.clear();
    deadRightsSessions.set(hash, Date.now() + 10 * 60_000);
    if (!s) rememberUnfiled(hash);
    return null;
  }
  return s;
}

/* Whether the live session the cookie names belongs to the address a link
 * names: the recovery a failed exchange makes. The form files under the
 * session's address, so a session from an earlier trade for a different
 * address must never verify this link — the check binds the session to the
 * token's own address, whether the token stands spent (its trade landed)
 * or not. */
export async function sessionForToken(cookieValue, rawToken) {
  const s = await sessionFor(cookieValue);
  if (!s || !rawToken || typeof rawToken !== "string") return false;
  const row = await one("SELECT address FROM rights_tokens WHERE token_hash = $1", [sha256(rawToken)]);
  return !!row && row.address === s.address;
}

/* File one request under a session. The address is the session's; the kind is one of the
 * three; the words are trimmed and capped. The session is spent in the same transaction, by a
 * conditional update, so two filings racing on one session land exactly one request. */
export async function fileRequest(cookieValue, { kind, details } = {}) {
  const s = await sessionFor(cookieValue);
  if (!s) throw new HttpError(401, "rights.session");
  if (!KINDS.has(kind)) throw new HttpError(422, "rights.kind");
  const words = String(details || "").trim().slice(0, DETAILS_MAX);
  const ref = newRef();
  const id = await tx(async (tr) => {
    const row = await tr.one(
      "INSERT INTO rights_requests (ref, kind, address, details) VALUES ($1, $2, $3, $4) RETURNING id",
      [ref, kind, s.address, words]);
    const spent = await tr.one(
      "UPDATE rights_sessions SET filed_request_id = $1 WHERE id_hash = $2 AND filed_request_id IS NULL RETURNING id_hash",
      [row.id, s.id_hash]);
    if (!spent) throw new HttpError(401, "rights.session");
    return row.id;
  });
  // A request waiting in 'processing' is the scheduled run's work too (processPendingRights
  // rides it): empty its next-due note so a dead after-reply pass is picked up within fifteen
  // minutes instead of waiting behind a note that says nothing is due.
  await spoilOutboxNote();
  return { id, ref };
}

/* The reference of the request a session has already filed, or null. Filing spends the
 * session, so sessionFor cannot answer this: a visitor whose filing response was lost
 * holds only the spent session cookie, and this is how the page recovers the reference
 * they were told to keep instead of meeting a dead retry. The cookie is the proof — the
 * reference goes only to the session that filed it. */
export async function filedRefForSession(cookieValue) {
  if (!cookieValue) return null;
  const hash = sha256(cookieValue);
  if ((unfiledRightsSessions.get(hash) || 0) > Date.now()) return null;
  const s = await one("SELECT filed_request_id FROM rights_sessions WHERE id_hash = $1", [hash]);
  if (!s?.filed_request_id) { rememberUnfiled(hash); return null; }
  const r = await one("SELECT ref FROM rights_requests WHERE id = $1", [s.filed_request_id]);
  return r?.ref || null;
}

/* ------------------------------------------------------------------ the actions */

/* The copy for an access request: every submission under the address, read against the
 * questions it answered, as label and value rows (intake.mjs's answersForPerson — the same
 * rows a form page gives back), with the names of any files sent with it. Plain text: it is
 * emailed, and only ever to the verified address. */
/* An answer with no definition to read it against, as plain copy text: strings as they
 * stand, arrays joined, booleans and numbers stringified — the presentations
 * answersForPerson gives when a definition exists. Anything else (objects, null) has no
 * faithful plain form and is left out rather than printed as a placeholder. */
const fallbackAnswerText = (v) => {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => (x == null || typeof x === "object" ? "" : String(x))).filter(Boolean).join(", ");
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
};

export async function composeCopy(address, run = { many }) {
  const words = t();
  const subs = await submissionsForAddress(address, run);
  const lines = [words("rights.mail.copy.heading"), "", words("rights.mail.copy.intro"), ""];
  for (const sub of subs) {
    /* The definition lookup runs on this copy's own runner: the assembly runs inside the
     * access transaction, and a read on any other connection would wait on that
     * transaction's locks instead of reading under them. */
    const def = await definitionForSubmission(sub, run);
    const when = new Date(sub.received_at).toLocaleDateString("en-US", { timeZone: "America/Chicago", dateStyle: "medium" });
    lines.push(words("rights.mail.copy.formLine", { form: def?.title || sub.form_key, when, ref: sub.ref }), "");
    if (def) for (const row of answersForPerson(def, sub.answers || {})) lines.push(`${row.label}: ${row.value}`);
    else for (const [k, v] of Object.entries(sub.answers || {})) { const text = fallbackAnswerText(v); if (text) lines.push(`${k}: ${text}`); }
    const files = await run.many("SELECT name FROM uploads WHERE submission_id = $1 ORDER BY created_at", [sub.id]);
    for (const f of files) lines.push(words("rights.mail.copy.file", { name: f.name }));
    lines.push("");
  }
  lines.push(words("rights.mail.copy.end"), "", words("rights.mail.signoff"));
  return { text: lines.join("\n"), count: subs.length };
}

/* Carry out one filed request. Idempotent: a request not in 'processing' is left alone, and a
 * correction waiting on its swap link is left until the link is spent or dies. A failure
 * leaves the request in 'processing' for the next pass (processPendingRights) rather than
 * half-done: each kind's own writes are one transaction or one queued email. */
export async function processRequest(id, { origin } = {}) {
  const r = await one("SELECT * FROM rights_requests WHERE id = $1", [id]);
  if (!r || r.state !== "processing") return r;
  const words = t();

  if (r.kind === "access") {
    /* The copy is assembled, queued and the request's transition committed in one
     * transaction, under the address lock the deletion purge also takes (PR #19, P19-3):
     * assembled outside any lock, a copy could be queued after a deletion for the same
     * address had purged and committed, mailing out records the site had just erased.
     * The queueing/transition pairing is PR #14, T14-39: as two statements, a mail run
     * landing between them could send the copy and record notice_state 'sent' against a
     * still-processing request, and this update would then overwrite it back to 'queued'
     * — the pair was never selected again, and the address was never scrubbed. Inside
     * one transaction the mail row is not visible to any run until the transition has
     * committed with it. The request row is re-read under its lock, so a request another
     * processor already finished is left alone. */
    const acted = await tx(async (tr) => {
      await lockAddress(tr, r.address);
      const locked = await tr.one("SELECT * FROM rights_requests WHERE id = $1 FOR UPDATE", [r.id]);
      if (!locked || locked.state !== "processing" || locked.kind !== "access") return false;
      const copy = await composeCopy(locked.address, tr);
      await insertMail({
        template: "copy", to: locked.address, subject: words("rights.mail.copy.subject"), text: copy.text,
        dedupe: `rights:${locked.ref}:copy`, requestRef: locked.ref,
      }, tr.query);
      await tr.query("UPDATE rights_requests SET state = 'done', acted_at = now(), notice_state = 'queued', outcome = $2::jsonb WHERE id = $1",
        [locked.id, JSON.stringify({ submissions: copy.count })]);
      return true;
    });
    if (!acted) return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
    await spoilOutboxNote();
    await deliverRightsMail().catch(() => {});
    return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
  }

  if (r.kind === "deletion") {
    /* The whole deletion is one transaction, and it locks in a fixed order — the request row,
     * then every outbox row it can touch (the rows of its submissions, and any queued access
     * copy for this address) — before it decides anything:
     *
     *   - The purge and the outcome commit together (T14-MF9 / DS-20). If the outcome update
     *     fails, the purge rolls back with it, so a retry still sees the submissions and the
     *     delivered references; a second processor waits on the lock of the request row and
     *     then finds the state no longer 'processing', so it cannot overwrite the outcome
     *     with its own stale one.
     *   - The claim check and the delivered snapshot are re-read under those locks
     *     (T14-MF10 / DS-19). A delivery worker claims a row in one statement and records its
     *     result against its claim token, and claiming needs the row lock that the claim's
     *     SKIP LOCKED selection takes — so a worker either claimed before this transaction
     *     (the claim check sees it and the request waits) or cannot claim until the purge
     *     has committed and its rows are gone. No claim can start in between.
     *   - A queued access copy (DS-18) is a mail.rights row naming no submission, so the
     *     submission-scoped purge never saw it: its answers sat in the payload of a held or
     *     waiting row that could still be delivered after erasure reported done. An unsent
     *     copy for this address is cancelled here and its payload cut back to the template
     *     and reference, the same cut a sent row gets; a copy a sender holds a live claim on
     *     makes the request wait, like any other claimed delivery. A sent copy had its
     *     payload cut back when it was sent, so nothing of the answers remains in it. */
    const result = await tx(async (tr) => {
      await lockAddress(tr, r.address);
      const locked = await tr.one("SELECT * FROM rights_requests WHERE id = $1 FOR UPDATE", [r.id]);
      if (!locked || locked.state !== "processing" || locked.kind !== "deletion") return { skipped: true };
      const subs = await submissionsForAddress(locked.address, tr);
      const ids = subs.map((s) => s.id);
      await tr.many(
        `SELECT id FROM outbox
          WHERE submission_id = ANY($1::bigint[])
             OR (kind = 'mail.rights' AND payload->>'template' IN ('copy', 'link', 'swap') AND payload->>'to' = $2)
          ORDER BY id FOR UPDATE`, [ids, locked.address]);
      /* Live-claimed receipt and notify sends count here too (Q-3326): they name no
       * payload snapshot, but the purge below deletes their outbox rows by submission,
       * and a row deleted mid-send would let the send complete after erasure reports
       * done — so a live claim on one makes the request wait, like any other. */
      const claimed = await tr.one(
        `SELECT count(*)::int AS n FROM outbox
          WHERE claim_until > now()
            AND ((submission_id = ANY($1::bigint[]) AND kind IN ('connect.ingest', 'sheets.backup', 'mail.receipt', 'mail.notify'))
              OR (kind = 'mail.rights' AND payload->>'template' IN ('copy', 'link', 'swap') AND payload->>'to' = $2
                  AND state NOT IN ('sent', 'cancelled')))`, [ids, locked.address]);
      if (claimed.n) return { waiting: true };
      const deliveredRefs = ids.length ? (await tr.many(
        `SELECT DISTINCT s.ref FROM outbox o JOIN submissions s ON s.id = o.submission_id
          WHERE o.submission_id = ANY($1::bigint[]) AND o.kind IN ('connect.ingest', 'sheets.backup') AND o.state = 'sent'`, [ids])).map((x) => x.ref) : [];
      /* A delivery that was attempted but never recorded sent is not proof no copy left
       * (PR #19, P19-51): the worker may have delivered and lost the answer — a timeout
       * after Connect accepted records the same 'failed' as a refusal — so a row with
       * attempts behind it and no 'sent' state names an unknown outcome, and the request
       * waits for a person to check the other side, exactly as a delivered copy does.
       * A claim token still standing on an unsent row is the same started marker for a
       * row claimed before claims counted attempts. A row never attempted (attempts = 0,
       * no claim token) is still only here, and the purge below takes it with the
       * submissions. */
      const unknownRefs = ids.length ? (await tr.many(
        `SELECT DISTINCT s.ref FROM outbox o JOIN submissions s ON s.id = o.submission_id
          WHERE o.submission_id = ANY($1::bigint[]) AND o.kind IN ('connect.ingest', 'sheets.backup')
            AND o.state IN ('pending', 'failed', 'stuck') AND (o.attempts > 0 OR o.claim_token IS NOT NULL)`, [ids])).map((x) => x.ref) : [];
      /* The verification and swap mails for this address are cancelled and
       * scrubbed with the copy: they name no submission, so the
       * submission-scoped purge below never sees them, and an unsent one
       * would otherwise keep the address and its raw link in a held, failed
       * or stuck row after erasure reported done. A live claim on one makes
       * the request wait, under the same check as the copy's. */
      await tr.query(
        `UPDATE outbox SET state = 'cancelled', claim_until = NULL, claim_token = NULL,
                payload = jsonb_build_object('template', payload->>'template', 'requestRef', payload->'requestRef')
          WHERE kind = 'mail.rights' AND payload->>'template' IN ('copy', 'link', 'swap') AND payload->>'to' = $1
            AND state NOT IN ('sent', 'cancelled')`, [locked.address]);
      await scrubCancelledCopyRequests(tr, locked.address);
      /* The deletes re-check ownership at delete time, per submission and under its
       * own form's email keys — the same matching the selection made: a record a
       * correction has re-addressed since the selection no longer carries this
       * address under one of its own form's email questions, so it is skipped here
       * and left to its new address's own requests, while a record selected under an
       * archived form's email question is still recognised as this address's and
       * purged. The answers are re-read here, inside the transaction, so the check
       * decides on the record as it stands at the point of deletion, not as the
       * selection read it. (Corrections take this same address lock, so a swap
       * cannot commit between the two reads; the re-check is what makes the delete
       * itself conditional on the ownership it was selected under.) */
      let liveIds = ids;
      if (ids.length) {
        const current = await tr.many(
          "SELECT id, form_key, form_version, answers FROM submissions WHERE id = ANY($1::bigint[])", [ids]);
        liveIds = [];
        for (const sub of current) {
          const keys = emailKeysFor(await definitionForSubmission(sub, tr));
          const answers = sub.answers || {};
          if (keys.some((k) => typeof answers[k] === "string" && answers[k].toLowerCase() === locked.address)) liveIds.push(sub.id);
        }
      }
      if (liveIds.length) {
        await tr.query("DELETE FROM uploads WHERE submission_id = ANY($1::bigint[])", [liveIds]);
        await tr.query("DELETE FROM outbox WHERE submission_id = ANY($1::bigint[])", [liveIds]);
        await tr.query("DELETE FROM submission_events WHERE submission_id = ANY($1::bigint[])", [liveIds]);
        await tr.query("DELETE FROM submissions WHERE id = ANY($1::bigint[])", [liveIds]);
      }
      if (deliveredRefs.length || unknownRefs.length) {
        await tr.query("UPDATE rights_requests SET state = 'needs-person', reason = 'delivered', outcome = $2::jsonb WHERE id = $1",
          [locked.id, JSON.stringify({ purged: liveIds.length, deliveredRefs, ...(unknownRefs.length ? { unknownRefs } : {}) })]);
        return { needsPerson: true };
      }
      /* The notice row is queued in this same transaction (its dedupe key makes the insert
       * on a retry a no-op), so the request can never commit as done without its notice. */
      const notice = noticeMail(locked, null);
      const sender = receiptSender();
      const held = !sender || !connectConfig();
      await tr.query(
        `INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason, payload)
         VALUES ('mail.rights', NULL, $1, $2, $3, $4::jsonb) ON CONFLICT (dedupe_key) DO NOTHING`,
        [notice.dedupe, held ? "held" : "pending", held ? "sender-unverified" : null,
         JSON.stringify({ template: notice.template, to: notice.to, subject: notice.subject, text: notice.text, sender: sender || null, requestRef: notice.requestRef })]);
      await tr.query("UPDATE rights_requests SET state = 'done', acted_at = now(), notice_state = 'queued', outcome = $2::jsonb WHERE id = $1",
        [locked.id, JSON.stringify({ purged: liveIds.length })]);
      /* A completed deletion takes the tracking records that name the address with it:
       * the verify and swap tokens and the sessions exist only to work a request, so
       * once the deletion is done nothing in them is kept — not even for the window a
       * dead token would otherwise linger for duplicate detection. The deletes ride
       * this transaction, so a request that does not commit as done purges nothing. */
      await tr.query("DELETE FROM rights_tokens WHERE address = $1", [locked.address]);
      await tr.query("DELETE FROM rights_sessions WHERE address = $1", [locked.address]);
      return { done: true };
    });
    if (result.done) {
      await spoilOutboxNote();
      await deliverRightsMail().catch(() => {});
    }
    return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
  }

  /* correction — every transition below is guarded on the request still being in
   * 'processing': this branch works from a read taken outside any lock, and a transition
   * another path committed in between (a spent swap link completing the request, a
   * director finishing it) must not be overwritten by this pass's stale outcome. */
  if (r.outcome?.swap === "awaiting") {
    const alive = await one("SELECT id FROM rights_tokens WHERE request_id = $1 AND purpose = 'swap' AND used_at IS NULL AND expires_at > now()", [r.id]);
    if (alive) return r;
    await q("UPDATE rights_requests SET state = 'needs-person', reason = 'swapExpired', outcome = $2::jsonb WHERE id = $1 AND state = 'processing'",
      [r.id, JSON.stringify({ ...r.outcome, swap: "expired" })]);
    return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
  }
  const candidates = [...new Set((String(r.details || "").match(EMAIL_FIND_RE) || []).map((s) => s.toLowerCase()))]
    .filter((a) => a !== r.address && EMAIL_RE.test(a));
  if (candidates.length === 1) {
    const raw = randomToken();
    await q("INSERT INTO rights_tokens (token_hash, purpose, address, request_id, expires_at) VALUES ($1, 'swap', $2, $3, now() + ($4::int * interval '1 hour'))",
      [sha256(raw), candidates[0], r.id, TOKEN_HOURS]);
    const mail = swapMail(candidates[0], raw, origin || serverContent().site.origin || "");
    await queueMail({ ...mail, dedupe: `rights:${r.ref}:swap` });
    await q("UPDATE rights_requests SET outcome = $2::jsonb WHERE id = $1 AND state = 'processing'",
      [r.id, JSON.stringify({ swap: "awaiting", newAddress: candidates[0] })]);
    await deliverRightsMail().catch(() => {});
    return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
  }
  await q("UPDATE rights_requests SET state = 'needs-person', reason = 'correction', outcome = $2::jsonb WHERE id = $1 AND state = 'processing'",
    [r.id, JSON.stringify({ candidates: candidates.length })]);
  return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
}

/* A spent swap link: the address on every record under the old address becomes the new one,
 * and the request completes with its notice to the address that filed it. Returns whether
 * the swap applied: a swap that did not — a live claim over the records it would move, or
 * a request that has moved out of 'processing' — changes nothing, and its caller leaves
 * the link unspent (exchange). */
async function applySwap(tokenRow) {
  const r = await one("SELECT * FROM rights_requests WHERE id = $1", [tokenRow.request_id]);
  if (!r || r.state !== "processing") return false;
  const from = r.address, to = tokenRow.address;
  /* The address change, the notice's queueing and the request's completion commit in ONE
   * transaction (PR #19, P19-25): as two, an interruption between them left the records
   * under the new address with the request still processing, and a retry searched the old
   * address and recorded changed: 0. The submissions are read on this transaction's own
   * runner, so the count the outcome records is the count this transaction changed. The
   * notice/completion pairing is PR #14, T14-39: no mail run can record the notice as
   * sent against a request that does not yet show it queued. */
  const applied = await tx(async (tr) => {
    /* The address lock comes first, the order the access and deletion branches take it
     * in: while this swap holds it, no access copy can be assembled for the old address
     * and no deletion can purge under it, so neither can race the re-addressing below. */
    await lockAddress(tr, r.address);
    /* The request is locked and re-read inside the transaction, the same way the access
     * and deletion branches re-read theirs (Q-3281): the row read above stood outside any
     * lock, so a transition another path committed in between — a finish on the staff
     * page, an expiry — would be overwritten here with this swap's stale outcome. A
     * request that has moved out of 'processing', or is no longer a correction, is left
     * exactly as the move left it. */
    const locked = await tr.one("SELECT * FROM rights_requests WHERE id = $1 FOR UPDATE", [r.id]);
    if (!locked || locked.state !== "processing" || locked.kind !== "correction") return false;
    /* Already-queued deliveries are reconciled before anything is re-addressed
     * (Q-3326): the one payload snapshot among them is a queued access copy — a
     * mail.rights 'copy' row holds the pre-correction answers in its payload text,
     * addressed to the old address, and would still send them there after the swap.
     * The copy rows are locked here, the same order the deletion branch locks them:
     * a copy a sender holds a live claim on blocks the swap (the request stays
     * 'processing' and its link unspent, so the visitor can retry it, rather
     * than scrubbing a payload out from under its sender); an unclaimed
     * unsent copy is cancelled and scrubbed below, with the swap itself. The other
     * kinds carry no payload snapshot, but a worker that has claimed one holds the
     * answers in memory — a live claim on any of them blocks the swap below. */
    await tr.many(
      `SELECT id FROM outbox
        WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1
        ORDER BY id FOR UPDATE`, [locked.address]);
    const claimedCopy = await tr.one(
      `SELECT count(*)::int AS n FROM outbox
        WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1
          AND claim_until > now() AND state NOT IN ('sent', 'cancelled')`, [locked.address]);
    if (claimedCopy.n) return false;
    const subs = await submissionsForAddress(from, tr);
    /* A delivery of any kind under a live claim blocks the swap the same way the claimed
     * copy does: claim() snapshots the submission's answers into the worker's memory, so
     * a claimed receipt, ingest or backup could still carry the pre-correction answers
     * to the old address after the re-addressing. Unclaimed rows are reconciled by the
     * swap itself — their sends read the answers when they are claimed, and claiming
     * serialises on the row locks this transaction's updates hold. The request stays
     * 'processing' and its link unspent, as with a claimed copy. */
    const subIds = subs.map((s) => s.id);
    if (subIds.length) {
      const claimedDelivery = await tr.one(
        `SELECT count(*)::int AS n FROM outbox
          WHERE submission_id = ANY($1::bigint[])
            AND kind IN ('connect.ingest', 'sheets.backup', 'mail.receipt', 'mail.notify')
            AND claim_until > now() AND state NOT IN ('sent', 'cancelled')`, [subIds]);
      if (claimedDelivery.n) return false;
    }
    let changed = 0;
    for (const sub of subs) {
      /* Only the submission's own email-typed fields are rewritten: an address repeated
       * in a free-text or historical-address answer is the person's words, not the
       * record's address, and is left for staff review. The keys are the submission's
       * own form's, resolved the way submissionsForAddress resolves them. */
      const keys = emailKeysFor(await definitionForSubmission(sub, tr));
      const keySet = new Set(keys);
      const answers = { ...(sub.answers || {}) };
      let swap = false;
      for (const [k, v] of Object.entries(answers)) {
        if (keySet.has(k) && typeof v === "string" && v.toLowerCase() === from) { answers[k] = to; swap = true; }
      }
      if (!swap) continue;
      /* The update re-checks ownership as it commits (PR #19, P19-52): the record must
       * still carry the original address in an email answer, the same predicate that
       * found it. Two corrections for one address can interleave, and a write keyed on
       * the id alone would silently undo the correction that landed first; a record
       * that no longer carries the old address is left as the earlier correction made
       * it, and is not counted as changed here. */
      const updated = await tr.one(
        `UPDATE submissions SET answers = $2::jsonb WHERE id = $1
           AND EXISTS (SELECT 1 FROM jsonb_each_text(answers) e WHERE e.key = ANY($3::text[]) AND lower(e.value) = $4)
         RETURNING id`, [sub.id, JSON.stringify(answers), keys, from]);
      if (updated) changed++;
    }
    /* The unclaimed unsent copy for the old address is cancelled and its payload cut
     * back to the template and reference, the same cut the deletion branch makes:
     * it can never send the pre-correction answers to the old address now. */
    await tr.query(
      `UPDATE outbox SET state = 'cancelled', claim_until = NULL, claim_token = NULL,
              payload = jsonb_build_object('template', 'copy', 'requestRef', payload->'requestRef')
        WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1
          AND state NOT IN ('sent', 'cancelled')`, [locked.address]);
    await scrubCancelledCopyRequests(tr, locked.address);
    await insertMail(noticeMail(locked, null), tr.query);
    await tr.query("UPDATE rights_requests SET state = 'done', acted_at = now(), notice_state = 'queued', outcome = $2::jsonb WHERE id = $1",
      [locked.id, JSON.stringify({ ...(locked.outcome || {}), swap: "done", changed })]);
    return true;
  });
  if (!applied) return false;
  await spoilOutboxNote();
  await deliverRightsMail().catch(() => {});
  return true;
}

/* The backstop pass: every request still in 'processing' gets its next step, and dead sessions
 * and links are cleared out. Run when a request is filed, when the outbox wakes, when a form is
 * sent (deliver.mjs), and when a director opens the staff view — so a pass that died with its
 * function is picked up by the next ordinary event rather than waiting for a person to notice. */
export async function processPendingRights({ origin } = {}) {
  // One statement per batch, not three: this pass rides every delivery run, including the
  // ones that find no rights work at all.
  /* A request can be legitimately waiting inside 'processing' — a correction whose swap
   * link is still live, a deletion whose delivery is claimed right now — and
   * processRequest returns it unchanged. Selecting only the oldest 20 every pass let a
   * page of waiting requests starve every newer request behind them past its token
   * window (PR #14, T14-36). So a pass keeps scanning past the requests it has already
   * seen, in batches, until it has done a page's worth of real work (20 requests that
   * moved or failed — the per-pass bound this pass has always kept), the queue is
   * exhausted, or it has scanned 200 waiting rows. A waiting request is recognised by
   * what processRequest returns: still processing, with the outcome it went in with. */
  const seen = [];
  let processed = 0, worked = 0;
  while (worked < 20 && seen.length < 200) {
    const rows = await many(
      `WITH dead_sessions AS (DELETE FROM rights_sessions WHERE expires_at <= now()),
            dead_tokens AS (DELETE FROM rights_tokens WHERE expires_at <= now() - interval '7 days')
       SELECT id, outcome FROM rights_requests WHERE state = 'processing' AND NOT (id = ANY($1::bigint[])) ORDER BY created_at LIMIT 20`, [seen]);
    if (!rows.length) break;
    for (const row of rows) {
      seen.push(row.id);
      processed++;
      let after = null;
      try { after = await processRequest(row.id, { origin }); }
      catch (e) { console.error(`rights: request ${row.id} waits (${e.code || e.message})`); worked++; }
      const waited = after && after.state === "processing"
        && JSON.stringify(after.outcome || {}) === JSON.stringify(row.outcome || {});
      if (after && !waited) worked++;
      if (worked >= 20) break;
    }
  }
  return { processed };
}

/* ------------------------------------------------------------------ the staff side */

/* How many requests wait for a person — the staff page's Overview line and view heading. */
export const rightsWaiting = async () => (await one("SELECT count(*)::int AS n FROM rights_requests WHERE state = 'needs-person'")).n;

/* What the staff view reads: the requests waiting for a person and still working, in full —
 * the address and the person's words are the work — and the lately finished, which carry no
 * address once their notice has been sent. */
export async function listForStaff() {
  const open = await many(
    `SELECT id, ref, kind, address, details, state, reason, outcome, created_at
       FROM rights_requests WHERE state IN ('needs-person', 'processing') ORDER BY created_at`);
  const done = await many(
    `SELECT id, ref, kind, state, outcome, notice_state, handled_by, handled_at, acted_at, created_at
       FROM rights_requests WHERE state = 'done' ORDER BY coalesce(handled_at, acted_at, created_at) DESC LIMIT 20`);
  const shape = (r, full) => ({
    id: r.id, ref: r.ref, kind: r.kind, state: r.state,
    ...(full ? { address: r.address, details: r.details, reason: r.reason } : {}),
    outcome: r.outcome || {},
    createdAt: new Date(r.created_at).toISOString(),
    ...(r.acted_at ? { actedAt: new Date(r.acted_at).toISOString() } : {}),
    ...(r.handled_by ? { handledBy: r.handled_by, handledAt: new Date(r.handled_at).toISOString() } : {}),
    ...(r.notice_state ? { noticeState: r.notice_state } : {}),
  });
  return { waiting: open.filter((r) => r.state === "needs-person").map((r) => shape(r, true)),
           working: open.filter((r) => r.state === "processing").map((r) => shape(r, true)),
           done: done.map((r) => shape(r, false)) };
}

/* A director finishes a waiting request on the staff page: the outside work is done (the
 * delivered copies deleted, the correction made), and the notice goes out — the director's
 * own words when they wrote some, the standard words when they did not. Who and when are kept
 * on the row. No reason is asked. */
export async function completeRequest(id, who, { customNotice } = {}) {
  const r = await one("SELECT * FROM rights_requests WHERE id = $1", [id]);
  if (!r) throw new HttpError(404, "not.found");
  if (r.state !== "needs-person") throw new HttpError(409, "rights.state");
  const custom = String(customNotice || "").trim().slice(0, CUSTOM_MAX) || null;
  /* The notice's queueing and the completion commit in one transaction, under the request
   * row's lock (PR #19, P19-4) — the pairing the access branch was fixed for (T14-39).
   * As separate commits, a mail run landing between them could send the notice and record
   * it 'sent' against a still-waiting request, after which this completion overwrote
   * notice_state back to 'queued' and the private fields were never scrubbed. Inside one
   * transaction the mail row is not visible until the completion has committed with it,
   * and the locked re-read means a request another director already finished is refused
   * here instead of completed twice. Queueing cannot duplicate (the row's dedupe key), so
   * a failure leaves the request waiting and finishable, never done without a notice
   * (tier-2 review, finding M3). */
  await tx(async (tr) => {
    const locked = await tr.one("SELECT * FROM rights_requests WHERE id = $1 FOR UPDATE", [r.id]);
    if (!locked || locked.state !== "needs-person") throw new HttpError(409, "rights.state");
    await insertMail(noticeMail(locked, custom), tr.query);
    await tr.query("UPDATE rights_requests SET state = 'done', handled_by = $2, handled_at = now(), acted_at = now(), notice_custom = $3, notice_state = 'queued' WHERE id = $1",
      [locked.id, who?.sub || "", custom]);
    /* A deletion finished here takes the tracking records that name the address with
     * it, the same cut the automatic completion makes: the tokens and sessions exist
     * only to work a request, and a finished deletion keeps none of them. */
    if (locked.kind === "deletion") {
      await tr.query("DELETE FROM rights_tokens WHERE address = $1", [locked.address]);
      await tr.query("DELETE FROM rights_sessions WHERE address = $1", [locked.address]);
    }
  });
  await spoilOutboxNote();
  await deliverRightsMail().catch(() => {});
  return one("SELECT * FROM rights_requests WHERE id = $1", [r.id]);
}
