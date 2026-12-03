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
import { connectConfig } from "./connect.mjs";
import { deliveryCounts, receiptSender } from "./deliver.mjs";
import { backupConfig } from "./backup.mjs";
import { can } from "./staff.mjs";
import { proseText } from "../../src/shared/forms.mjs";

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
  const forms = [];
  for (const key of [...keys].sort()) {
    const canRead = can(who, `forms.read:${key}`), canSwitch = can(who, `forms.switch:${key}`);
    const canEdit = can(who, "site.edit");
    if (!canRead && !canSwitch && !canEdit) continue;
    const f = await formOrNull(key);
    const c = canRead ? counts.get(key) : null;
    forms.push({
      key, title: f?.def.title || key, state: f?.settings?.googleFormUrl ? "elsewhere" : (f?.state || "closed"), canRead, canSwitch,
      manualState: f?.manualState || "closed", stateReason: f?.stateReason || null, canEdit,
      ...((canSwitch || canEdit) && f ? { settings: f.settings, definitionVersion: f.def.version, workflow: { owner: f.def.workflow?.owner || "", destination: ["resource-problem", "resource-update", "resource-suggestion"].includes(key) ? "resources" : key === "wall-note" ? "wall" : "forms" }, defaults: { title: f.def.title, introduction: proseText(f.def.intro).join("\n\n"), closedMessage: f.closedMessage } } : {}),
      total: c?.n || 0, latest: c ? new Date(c.latest).toISOString() : null,
      delivery: (canRead && delivery[key]) || NONE,
    });
  }
  /* Why a kind may be sending nothing (WF89-19): receipts and notices wait for a verified
     sender, backup rows for the workbook. The counts say how many wait; this says whether the
     door is open at all. */
  return { connect: !!connectConfig(), deliveryState: { senderVerified: !!receiptSender(), backupSet: !!backupConfig() }, forms };
}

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
    `SELECT s.ref, s.received_at, o.state AS delivery
       FROM submissions s LEFT JOIN outbox o ON o.submission_id = s.id AND o.kind = 'connect.ingest'
      WHERE s.form_key = $1 ORDER BY s.received_at DESC, s.id DESC LIMIT $2`, [key, RECEIPTS]);
  if (!f && !rows.length) return null;
  const total = (await many("SELECT count(*)::int AS n FROM submissions WHERE form_key = $1", [key]))[0].n;
  return { key, title: f?.def.title || key, total, items: rows.map((r) => ({ ref: r.ref, receivedAt: new Date(r.received_at).toISOString(), delivery: r.delivery || "pending" })) };
}
