/* What a signed-in director reads on the staff page: the forms their Connect role lets them read or
 * switch, how many answers each holds and whether those reached Connect (for a reader only), and the
 * latest answers.
 *
 * Connect's Website Forms queue is where answers are worked on. This is the copy the site kept, so
 * a director can check that nothing is stuck on the way. Nothing records who looked.
 */

import { many } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { currentForm } from "./intake.mjs";
import { connectConfig } from "./connect.mjs";
import { definitionFor, deliveryCounts, ingestPayload, receiptSender } from "./deliver.mjs";
import { backupConfig } from "./backup.mjs";
import { can } from "./staff.mjs";
import { answerColumns, proseText } from "../../src/shared/forms.mjs";

const LATEST = 50;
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

/* The newest answers to one form, each as the words the person chose, with whether it has reached
   Connect. Columns follow the form as it is now; an answer to a question since retired keeps a
   column of its own at the end. A confidential answer (an applicant's work study, their other
   commitments) is not shown here at all: it goes to Connect, whose permissions decide who reads it.
   An answer whose form definition cannot be read at all is withheld whole (withheld: true). */
export async function latestAnswers(key) {
  const f = await formOrNull(key);
  const rows = await many(
    `SELECT s.id, s.ref, s.form_key, s.form_version, s.answers, s.anonymous, s.received_at, o.state AS delivery
       FROM submissions s LEFT JOIN outbox o ON o.submission_id = s.id AND o.kind = 'connect.ingest'
      WHERE s.form_key = $1 ORDER BY s.received_at DESC, s.id DESC LIMIT $2`, [key, LATEST]);
  if (!f && !rows.length) return null;
  const total = (await many("SELECT count(*)::int AS n FROM submissions WHERE form_key = $1", [key]))[0].n;
  const secret = new Set(f ? answerColumns(f.def).filter((c) => c.confidential).map((c) => c.id) : []);
  const columns = f ? answerColumns(f.def).filter((c) => !secret.has(c.id)).map((c) => ({ id: c.id, label: c.label })) : [];
  const known = new Set(columns.map((c) => c.id));
  const defs = new Map();
  const items = [];
  for (const r of rows) {
    if (!defs.has(r.form_version)) defs.set(r.form_version, (await definitionFor(key, r.form_version)) || f?.def || null);
    const def = defs.get(r.form_version);
    /* No definition for this answer — neither its own version's nor the form's current one —
       means nothing can say which of its answers are confidential, so every answer is withheld
       (workflow audit PF-10: this fallback used to render the raw answers unfiltered, failing
       open on the one path where failing closed costs nothing). The row still stands, marked,
       so the reader sees an answer arrived and why it is not shown. */
    if (!def) {
      items.push({ ref: r.ref, receivedAt: new Date(r.received_at).toISOString(), anonymous: !!r.anonymous, delivery: r.delivery || "pending", answers: {}, withheld: true });
      continue;
    }
    for (const c of answerColumns(def)) if (c.confidential) secret.add(c.id);
    const answers = ingestPayload(r, def).answers;
    const words = {};
    for (const [id, v] of Object.entries(answers || {})) {
      if (secret.has(id)) continue;
      words[id] = Array.isArray(v) ? v.join(", ") : String(v);
      if (!known.has(id)) {
        known.add(id);
        columns.push({ id, label: answerColumns(def).find((c) => c.id === id)?.label || id });
      }
    }
    items.push({ ref: r.ref, receivedAt: new Date(r.received_at).toISOString(), anonymous: !!r.anonymous, delivery: r.delivery || "pending", answers: words });
  }
  return { key, title: f?.def.title || key, total, columns, items };
}
