/* What a signed-in director reads on the staff page: the forms their Connect role lets them read or
 * switch, how many answers each holds and whether those reached Connect (for a reader only).
 *
 * Connect's Website Forms queue is where answers are read and worked on — the only place. This
 * page keeps the counts, the delivery state, and a receipt list (form, time, delivery state —
 * never answer content), so a director can check that nothing is stuck on the way and that a
 * submission they are expecting, such as their own test, arrived. Nothing records who looked.
 */

import { many } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { currentForm } from "./intake.mjs";
import { call, connectConfig } from "./connect.mjs";
import { deliveryCounts, receiptSender } from "./deliver.mjs";
import { backupConfig } from "./backup.mjs";
import { can } from "./staff.mjs";
import { proseText, introIsPlainText } from "../../src/shared/forms.mjs";

const NONE = { pending: 0, sent: 0, failed: 0, held: 0, cancelled: 0, stuck: 0, lastError: null, kinds: {}, heldMail: 0, mailFailed: 0, mailStuck: 0, backupFailed: 0, backupStuck: 0 };

const formOrNull = (key) => currentForm(key).catch(() => null);

export async function formsFor(who) {
  const keys = new Set(Object.keys(serverContent().forms || {}));
  const counts = new Map();
  for (const r of await many("SELECT form_key, count(*)::int AS n, max(received_at) AS latest FROM submissions GROUP BY form_key")) {
    keys.add(r.form_key);
    counts.set(r.form_key, r);
  }
  const delivery = await deliveryCounts();
  /* A form with no switch row has never been opened or closed by hand: its first opening is
     its first-time setup's last step, and the card marks it so the opening can be reviewed
     before it happens (workflow review P1). */
  const switched = new Set((await many("SELECT form_key FROM form_state")).map((r) => r.form_key));
  const forms = [];
  for (const key of [...keys].sort()) {
    const canRead = can(who, `forms.read:${key}`), canSwitch = can(who, `forms.switch:${key}`);
    const canEdit = can(who, "site.edit");
    if (!canRead && !canSwitch && !canEdit) continue;
    const f = await formOrNull(key);
    const c = canRead ? counts.get(key) : null;
    forms.push({
      key, title: f?.def.title || key, state: f?.settings?.googleFormUrl ? "elsewhere" : (f?.state || "closed"), canRead, canSwitch,
      manualState: f?.manualState || "closed", stateReason: f?.stateReason || null, canEdit, firstOpen: !switched.has(key),
      ...((canSwitch && f) ? { settings: f.settings, definitionVersion: f.def.version, introEditable: introIsPlainText(f.def), workflow: { owner: f.def.workflow?.owner || "", destination: ["resource-problem", "resource-update", "resource-suggestion"].includes(key) ? "resources" : key === "wall-note" ? "wall" : "forms" }, defaults: { title: f.def.title, introduction: proseText(f.def.intro).join("\n\n"), closedMessage: f.closedMessage } } : {}),
      total: c?.n || 0, latest: c ? new Date(c.latest).toISOString() : null,
      delivery: (canRead && delivery[key]) || NONE,
    });
  }
  /* Why a kind may be sending nothing (WF89-19): receipts and notices wait for a verified
     sender, backup rows for the workbook. The counts say how many wait; this says whether the
     door is open at all. */
  return { connect: !!connectConfig(), deliveryState: { senderVerified: !!receiptSender(), backupSet: !!backupConfig() }, forms };
}

/* A receipt whose ingest stands 'sent' while one of its files is still undelivered reads
 * 'pending' here, as deliveryCounts reads the same case (deliver.mjs): the words on this
 * page and the counts beside them never disagree about a stuck PDF. */

/* The newest submissions to one form as delivery receipts only: each submission's reference,
   when it arrived, and whether it has reached Connect. No answer content is read here at all —
   the query never touches the answers column — so this list can stand on the staff page while
   the answers themselves are read and worked only in Connect's Website Forms queue. It exists
   for the arrival check: a director who sends a test submission can see that it arrived, and
   how its delivery stands, without a second surface showing the answers. */
const RECEIPTS = 50;
export async function latestReceipts(key) {
  const f = await formOrNull(key);
  const rows = await many(
    `SELECT s.ref, s.received_at, CASE WHEN o.state = 'sent' AND EXISTS
       (SELECT 1 FROM uploads u WHERE u.submission_id = s.id AND u.delivered_at IS NULL)
       THEN 'pending' ELSE o.state END AS delivery
       FROM submissions s LEFT JOIN outbox o ON o.submission_id = s.id AND o.kind = 'connect.ingest'
      WHERE s.form_key = $1 ORDER BY s.received_at DESC, s.id DESC LIMIT $2`, [key, RECEIPTS]);
  if (!f && !rows.length) return null;
  const total = (await many("SELECT count(*)::int AS n FROM submissions WHERE form_key = $1", [key]))[0].n;
  return { key, title: f?.def.title || key, total, items: rows.map((r) => ({ ref: r.ref, receivedAt: new Date(r.received_at).toISOString(), delivery: r.delivery || "pending" })) };
}

/* The delivery detail for one form's answers that have not arrived cleanly, for the staff
   page's pop-up (Nicholas, 3 December 2026): every answer this site still holds a held, failed
   or stuck outbox row for, with the row's own facts — its kind, its state, how many times it
   was tried, when it is next due and the code or hold it kept — and what Connect holds for the
   same answers, asked for live through Connect's publicDeliveryDetail. The pop-up shows the two
   sides together, so why a delivery stopped can be read where it is seen. Like the receipts
   above, this read never touches the answers column: delivery facts only. Connect not
   answering, or not being set up at all, never fails the read — the pop-up then shows what
   this site holds and says Connect could not be asked. For the recommendation letter, each
   answer also carries the cycle-link context intake stored for it (Q-1046): this site's own
   filing metadata, read from the context stored beside the answers, never from them. */
const DETAIL = 50;
const DETAIL_KIND = { "connect.ingest": "ingest", "mail.receipt": "receipt", "mail.notify": "notice", "sheets.backup": "backup" };

/* What a recommendation letter's stored context says about the cycle link it arrived by
   (WORK #31; Nicholas's scope ruling, 14 December 2026): the cycle id the link carried, an
   explicitly empty one — the link carried a cycle value that was empty or unreadable, so
   Connect files the letter Unassigned rather than by another period — or no link context
   at all, where Connect files by its own period. Intake's three shapes, read back from the
   context stored beside the answers; the answers column is never read for this. */
function cycleFact(context) {
  let ctx = context;
  if (typeof ctx === "string") { try { ctx = JSON.parse(ctx); } catch { ctx = null; } }
  if (!ctx || !Object.hasOwn(ctx, "hiringCycleId")) return { state: "none" };
  return ctx.hiringCycleId ? { state: "cycle", id: ctx.hiringCycleId } : { state: "empty" };
}
export async function deliveryDetail(key) {
  const f = await formOrNull(key);
  /* The reference limit is applied in SQL (P19-57): the subquery names the newest
     DETAIL submissions carrying a held, failed or stuck row, and only their rows
     are read — the cap no longer depends on reading every such row ever held and
     trimming the list in memory. */
  const rows = await many(
    `SELECT s.ref, s.received_at, s.context, o.kind, o.state, o.attempts, o.next_at, o.last_error, o.hold_reason, o.sent_at
       FROM outbox o JOIN submissions s ON s.id = o.submission_id
      WHERE s.form_key = $1 AND o.state IN ('held', 'failed', 'stuck')
        AND s.id IN (SELECT s2.id FROM submissions s2 JOIN outbox o2 ON o2.submission_id = s2.id
                      WHERE s2.form_key = $1 AND o2.state IN ('held', 'failed', 'stuck')
                      GROUP BY s2.id, s2.received_at
                      ORDER BY s2.received_at DESC, s2.id DESC LIMIT $2)
      ORDER BY s.received_at DESC, s.id DESC, o.kind`, [key, DETAIL]);
  if (!f && !rows.length) return null;
  const byRef = new Map();
  for (const r of rows) {
    if (!byRef.has(r.ref) && byRef.size >= DETAIL) continue;
    const a = byRef.get(r.ref) || { ref: r.ref, receivedAt: new Date(r.received_at).toISOString(), rows: [],
      ...(key === "recommendation-letter" ? { cycle: cycleFact(r.context) } : {}) };
    a.rows.push({ kind: DETAIL_KIND[r.kind] || r.kind, state: r.state, attempts: r.attempts,
      nextAt: r.next_at ? new Date(r.next_at).toISOString() : null,
      ...(r.last_error ? { lastError: r.last_error } : {}),
      ...(r.hold_reason ? { holdReason: r.hold_reason } : {}),
      ...(r.sent_at ? { sentAt: new Date(r.sent_at).toISOString() } : {}) });
    byRef.set(r.ref, a);
  }
  const answers = [...byRef.values()];
  let connect = null;
  const cfg = connectConfig();
  if (cfg && answers.length) {
    const reply = await call(cfg, { action: "publicDeliveryDetail", form: key, refs: answers.map((a) => a.ref) }).catch(() => null);
    if (reply?.ok && Array.isArray(reply.answers)) connect = Object.fromEntries(reply.answers.map((a) => [a.ref, a]));
  }
  return { key, title: f?.def.title || key, senderVerified: !!receiptSender(), backupSet: !!backupConfig(), connectAsked: !!cfg, answers, connect };
}
