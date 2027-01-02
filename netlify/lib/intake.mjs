/* Form intake: what state a form is in, and accepting one submission.
 *
 * The server decides everything a browser might have got wrong or stale: whether the form is
 * open, which version is current, which questions were visible, and whether each answer is
 * acceptable (the same rules the browser ran, from src/shared/forms.mjs). A submission and all
 * the work it causes — hand-off to Connect, the Sheets backup, a receipt, claiming its uploaded
 * files (files.mjs) — are written in one transaction, so none of it can be half-done.
 */

import crypto from "node:crypto";
import { q, one, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { fileRecords, claimFiles } from "./files.mjs";
import { definitionFor, spoilOutboxNote } from "./deliver.mjs";
import { definitionProblems, readRaw, validateAnswers, canonicalJSON, allQuestions, answerWords, KEY_RE, OTHER, withResources } from "../../src/shared/forms.mjs";
import { hiringContext, AGREE_VALUE_RE } from "../../src/shared/identifiers.mjs";
import { sharedNow } from "./live-content.mjs";
import { chicagoDate } from "../../src/render/context.mjs";
import { readFormSettings, settingsFromRow, effectiveForm } from "./form-settings.mjs";
import { invalidateDrawState } from "./draw-state.mjs";
import { programsOff } from "./programs.mjs";
import { withoutProgramOptions } from "../../src/shared/programs.mjs";
import { wordedForm } from "./form-wording.mjs";
import { legalNow } from "./legal.mjs";

const REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const IDEM_RE = /^[A-Za-z0-9-]{8,64}$/;
/* The exact shape of a server-derived key (below): "d-" plus 40 hex characters. A chosen
   key in this shape is never honoured as chosen (Q-1500 / DS-12) — it would occupy the
   derived namespace, so a submission whose derived key it predicted (the answers, the
   drawing's nonce and the day are all knowable to whoever drew the form) would be
   discarded as a duplicate of a different submission, with no payload comparison. */
const DERIVED_KEY_RE = /^d-[0-9a-f]{40}$/;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

/* The form as it stands: the shipped definition — the one source of a form's questions since
   the December 2026 combine (docs/FORM-SOURCE-RECONCILIATION-2026-12-03.md: the reconciliation
   found the shipped file already held the live questions of every form) — its words as changed
   in Connect (form-wording.mjs), then its switch. form_versions no longer decides the live
   form: it is the archive of the versions a form has had, read only so a submission can be read
   against the questions it answered (deliver.mjs, definitionFor). A form switched open that has no questions stays closed —
   an application cannot open by accident before it has been written. Once a switch row exists the
   launch build's link to the Google Form (`elsewhere`) is dropped: a form a director closed is
   closed, with its own message. The pages draw forms from this too (pages.mjs). */
export async function currentForm(key, { now = Date.now(), draw = null } = {}) {
  if (!KEY_RE.test(String(key))) return null;
  /* Own property, as in router.mjs (shippedForm): the form map is parsed JSON, so a key
     like "constructor" would otherwise find the prototype, not a shipped form. */
  const forms = serverContent().forms || {};
  let def = Object.hasOwn(forms, key) ? forms[key] : null;
  if (!def) return null;
  // Connect's changed words are the form's words; the site's own form settings govern only its switch fields.
  def = await wordedForm(def, { now });
  if (allQuestions(def).some(({ q }) => q.type === "agree")) def = withAgreements(def, await legalNow({ now: Number(now) }));
  if (Array.isArray(def.sections) && def.sections.some(s => Array.isArray(s.questions) && s.questions.some(q => q.type === "resource"))) {
    const live = await sharedNow(serverContent().render, { kinds: ["resources"] });
    if (live?.resources) def = withResources(def, live.resources.value.resources);
  }
  if (definitionProblems({ ...def, state: "closed" }).length) throw new HttpError(503, "form.broken");
  /* With a draw state (draw-state.mjs, passed only by the page draw in pages.mjs) the switch
     and the settings come from the rows the published store holds, so the draw does not wake
     the database; without one they are read live, as the state check and a submission need. */
  const sw = draw ? (Object.hasOwn(draw.states, key) ? { state: draw.states[key] } : null) : await one("SELECT state FROM form_state WHERE form_key = $1", [key]);
  if (sw && def.elsewhere) { const { elsewhere, ...own } = def; def = own; }
  const manualState = sw ? sw.state : def.state;
  // A form asking for agreement to a document Connect has not published (or cannot be read) does not open.
  const unavailable = !allQuestions(def).length || allQuestions(def).some(({ q }) => (q.type === "resource" && !q.resources?.length) || (q.type === "agree" && !q.current));
  /* A required question whose every choice belongs to a switched-off program is a question
     nobody can answer: with those choices taken out — the stripping submit applies before
     it validates — the form would stand open and unsubmittable, its required question
     failing every send. It closes as unavailable instead, the same answer as a resource
     question with no resources. Only the state is decided here, from the switches as the
     draw state holds them or as the rows read live; the definition returned is the
     unstripped one, as it was. */
  const off = draw ? new Set(draw.programsOff || []) : await programsOff().catch(() => new Set());
  const emptied = off.size > 0 && allQuestions(withoutProgramOptions(def, off)).some(({ q }) => q.required && Array.isArray(q.options) && !q.options.length);
  const settings = draw ? settingsFromRow(draw.settings[key] ?? null, def) : await readFormSettings(key, def);
  const result = effectiveForm(def, settings, manualState, now);
  if (result.state === "open" && (unavailable || emptied)) { result.state = "closed"; result.stateReason = "unavailable"; }
  return { ...result, closedMessage: def.closedMessage };
}

/* Each agreement question with its document's current version laid on, as `current`, on a copy. */
function withAgreements(def, legal) {
  const out = structuredClone(def);
  for (const { q } of allQuestions(out)) if (q.type === "agree") {
    const d = legal?.[q.doc];
    if (d) q.current = { title: d.title, version: d.version, sha256: d.sha256, words: d.words };
    else delete q.current;
  }
  return out;
}

/* What the person agreed to, checked against the versions on the form now. Returns { errors, agreements } and takes
   the agreement values out of answers: they travel as the submission's agreements, not as answers. */
function agreementsOf(def, answers) {
  const errors = {}, agreements = [];
  for (const { q } of allQuestions(def)) {
    if (q.type !== "agree" || !Object.hasOwn(answers, q.id)) continue;
    const m = AGREE_VALUE_RE.exec(answers[q.id]);
    delete answers[q.id];
    /* A value present but not in the agreement's shape: the shipped rules no longer test the
       shape (the format is internal, identifiers.mjs), so it is answered here with the same
       word the browser's own check used before the split. */
    if (!m) { errors[q.id] = "confirm-needed"; continue; }
    if (!q.current || Number(m[1]) !== q.current.version || m[2] !== q.current.sha256) errors[q.id] = "agreement-out-of-date";
    else agreements.push({ doc: q.doc, version: q.current.version, sha256: q.current.sha256 });
  }
  return { errors, agreements };
}

/* A form's switch, set from the staff page (router.mjs, formSwitch). `by` is the Connect id of whoever
   set it. The row's closed message, if any, is kept. */
export async function writeFormSwitch(t, key, state, by, expectedState) {
  if (expectedState === undefined) return t.query(`INSERT INTO form_state (form_key, state, changed_by) VALUES ($1, $2, $3)
           ON CONFLICT (form_key) DO UPDATE SET state = EXCLUDED.state, changed_by = EXCLUDED.changed_by, changed_at = now()`, [key, state, by]);
  const existing = await t.one("SELECT state FROM form_state WHERE form_key=$1 FOR UPDATE", [key]);
  if (existing && existing.state !== expectedState) throw new HttpError(409, "settings.conflict");
  const changed = existing
    ? await t.one("UPDATE form_state SET state=$2,changed_by=$3,changed_at=now() WHERE form_key=$1 AND state=$4 RETURNING form_key", [key, state, by, expectedState])
    : await t.one("INSERT INTO form_state(form_key,state,changed_by) VALUES($1,$2,$3) ON CONFLICT(form_key) DO NOTHING RETURNING form_key", [key, state, by]);
  if (!changed) throw new HttpError(409, "settings.conflict");
}
export async function setSwitch(key, state, by) {
  /* A retired form cannot be switched back open: the retirement stands in the shipped
     definition, and a switch row laid over it must never resurrect it (effectiveForm
     would still read it retired, but the row itself is refused here, at the one write). */
  if (state === "open" && serverContent().forms?.[key]?.retired === true) throw new HttpError(409, "form.retired");
  const out = await writeFormSwitch({ query: q, one }, key, state, by);
  /* The page draw holds this row in the published store (draw-state.mjs): a switch empties
     that note at once, so the next draw reads the new state from the database. */
  await invalidateDrawState();
  return out;
}

/* The same write, refusing (settings.conflict) when the row no longer stands at
   expectedState: the write itself checks, inside its transaction, so two switches set
   from the same reading cannot both land. Connect's service door (application-switch.mjs)
   sends the state its panel read; the staff page's switch sends none and keeps setSwitch. */
export async function setSwitchExpected(key, state, by, expectedState) {
  const out = await tx((t) => writeFormSwitch(t, key, state, by, expectedState));
  await invalidateDrawState();
  return out;
}

function newRef(def) {
  const prefix = (def.refPrefix || def.key.split("-").map((w) => w[0]).join("")).toUpperCase().slice(0, 3);
  const bytes = crypto.randomBytes(8);
  const body = [...bytes].map((b) => REF_ALPHABET[b % 32]).join("");
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4)}`;
}

const field = (input, k) => (typeof input?.get === "function" ? input.get(k) : input?.[k]);

/* The person's answers as label/value rows, for a page that has to give them back. A file is
   left out: it is still on their own device, and its id would mean nothing to them. */
export function answersForPerson(def, raw) {
  const rows = [];
  for (const { q } of allQuestions(def)) {
    if (q.type === "file" || q.type === "agree") continue;
    let v = raw[q.id];
    if (q.type === "rank" || q.type === "links") v = v == null ? [] : answerWords(q, v).filter(Boolean);
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) continue;
    const label = (id) => (id === OTHER ? raw[`${q.id}${OTHER}`] || "" : (q.options || []).find((o) => o.id === id)?.label || id);
    if (q.type === "rank" || q.type === "links") v = v.join(", ");
    else if (q.type === "resource") v = answerWords(q, v);
    else v = Array.isArray(v) ? v.map(label).join(", ") : q.options ? label(v) : String(v);
    rows.push({ label: q.label, value: v });
  }
  return rows;
}

/* What someone typed for questions the form no longer asks, read with the version their page had,
   so a reply that puts the new form in front of them can show it instead of losing it. Nothing
   here is stored or sent; a question renamed by its id counts as gone, which is why ids stay. */
async function leftBehind(def, versionSeen, input) {
  if (!versionSeen || versionSeen === def.version) return [];
  const seen = await definitionFor(def.key, versionSeen).catch(() => null);
  if (!seen || seen.version !== versionSeen) return [];
  const still = new Set(allQuestions(def).map(({ q }) => q.id));
  const gone = { ...seen, sections: seen.sections.map((s) => ({ ...s, questions: s.questions.filter((q) => !still.has(q.id)) })) };
  return answersForPerson(gone, readRaw(gone, input));
}

/* The accepted submission a closed form's re-send repeats, if any. A chosen key is
   looked up as it stands; a derived key is rebuilt the way submit() builds it, and only
   when the answers still validate — anything else is not shown to be a duplicate, and
   the caller refuses it as closed. */
async function acceptedDuplicate(def, input, raw, context, now) {
  let idem = String(field(input, "_key") || "").trim();
  if (!IDEM_RE.test(idem) || DERIVED_KEY_RE.test(idem)) {
    const versionRaw = field(input, "_version");
    const versionSeen = versionRaw == null || String(versionRaw).trim() === "" ? null : Number(versionRaw);
    if (versionSeen !== null && (!Number.isInteger(versionSeen) || versionSeen < 1)) return null;
    const check = validateAnswers(def, raw);
    const agreed = agreementsOf(def, check.answers);
    if (!check.ok || Object.keys(agreed.errors).length) return null;
    const ctx = agreed.agreements.length ? { ...context, agreements: agreed.agreements } : context;
    const contextKey = Object.keys(ctx).length ? `|${canonicalJSON(ctx)}` : "";
    idem = `d-${sha256(`${def.key}|${def.version}|${canonicalJSON(check.answers)}${contextKey}|${String(field(input, "_nonce") || "")}|${chicagoDate(now)}`).slice(0, 40)}`;
  }
  const existing = await one("SELECT ref FROM submissions WHERE form_key = $1 AND idem_key = $2", [def.key, idem]);
  return existing ? { ok: true, ref: existing.ref, def, duplicate: true } : null;
}

/* One submission. Returns one of
     { ok: true, ref, def, duplicate }               accepted (or the same one again)
     { ok: false, error: "form.closed", ... }        switched off, or closed while the tab was open
     { ok: false, error: "answers.invalid", ... }    with errors by question id, and `gone`: answers
                                                     to questions dropped since the page loaded
   Throws HttpError for an unknown form. */
export async function submit(key, input, { now = new Date() } = {}) {
  const form = await currentForm(key, { now });
  if (!form) throw new HttpError(404, "form.unknown");
  /* A program whose requesting is switched off has no choice on the form (programs.mjs), so an
     answer naming one is refused by the form's own checks, as an answer naming a choice the form
     does not offer is. The saved definition itself is untouched. */
  let off = new Set();
  try { off = await programsOff(); } catch { /* every program counts as on */ }
  const def = withoutProgramOptions(form.def, off);
  const raw = readRaw(def, input);
  const context = hiringContext(key, input);
  if (form.state !== "open") {
    /* A re-send of a submission already accepted is answered as that submission, even
       though the form has since closed: its idem key is already on record. The trap
       field keeps its meaning here — a trapped send is refused as closed, as now. */
    if (!String(field(input, "_website") || "").trim()) {
      const dup = await acceptedDuplicate(def, input, raw, context, now);
      if (dup) return dup;
    }
    return { ok: false, error: "form.closed", closedMessage: form.closedMessage, stateReason: form.stateReason || null, def, raw, context };
  }

  // The trap field: only automated spam fills it. It is told it succeeded and nothing is kept.
  if (String(field(input, "_website") || "").trim()) return { ok: true, ref: newRef(def), def, trapped: true };

  /* The version the page held, as the database will store it: version_seen is an integer
     column, so a value that is not a positive integer (a fractional 1.5 above all) is
     refused here as a bad request instead of failing the insert as a server error.
     Absent or empty keeps its old meaning: the page named no version. */
  const versionRaw = field(input, "_version");
  const versionSeen = versionRaw == null || String(versionRaw).trim() === "" ? null : Number(versionRaw);
  if (versionSeen !== null && (!Number.isInteger(versionSeen) || versionSeen < 1)) throw new HttpError(400, "form.version");
  const check = validateAnswers(def, raw);
  const agreed = agreementsOf(def, check.answers);
  if (Object.keys(agreed.errors).length) Object.assign(check, { ok: false, errors: { ...check.errors, ...agreed.errors } });
  if (agreed.agreements.length) context.agreements = agreed.agreements;
  if (!check.ok) return { ok: false, error: "answers.invalid", errors: check.errors, version: def.version, versionSeen, def, raw, context, gone: await leftBehind(def, versionSeen, input) };

  // The browser sends one key per filled-in form. Without JavaScript there is none, so the key
  // is derived: the answers themselves, the form's render nonce, and the day. The nonce is the
  // mark the server minted when it drew the form (render/form.mjs), so pressing Send twice on
  // one drawing, or reloading the reply, is one submission — while two people's identical
  // answers on separately drawn forms are two submissions (workflow audit PF-8: the derived key
  // used to be the answers alone, so identical answers from different people on the same day
  // collapsed into one). A drawing from before the nonce existed carries none, and derives as
  // it always did.
  let idem = String(field(input, "_key") || "").trim();
  const contextKey = Object.keys(context).length ? `|${canonicalJSON(context)}` : "";
  if (!IDEM_RE.test(idem) || DERIVED_KEY_RE.test(idem)) idem = `d-${sha256(`${def.key}|${def.version}|${canonicalJSON(check.answers)}${contextKey}|${String(field(input, "_nonce") || "")}|${chicagoDate(now)}`).slice(0, 40)}`;

  const out = await tx(async (t) => {
    const existing = await t.one("SELECT ref FROM submissions WHERE form_key = $1 AND idem_key = $2", [def.key, idem]);
    if (existing) return { ok: true, ref: existing.ref, def, duplicate: true };
    // Each file's id becomes its record, and an upload that is gone is said on its question. The
    // id is cleared from what is given back, so the page asks for the file again.
    const files = await fileRecords(t, def, check.answers);
    if (files.errors) {
      /* A twin send with the same key may have claimed a shared upload a moment ago: the
         file reads as missing here, but the twin's submission is this send's answer, not
         an error on its question. The twin's commit is what released the file lock, so
         its row is visible to this read. */
      const twin = await t.one("SELECT ref FROM submissions WHERE form_key = $1 AND idem_key = $2", [def.key, idem]);
      if (twin) return { ok: true, ref: twin.ref, def, duplicate: true };
      const back = { ...raw };
      for (const id of Object.keys(files.errors)) back[id] = [];
      return { ok: false, error: "answers.invalid", errors: files.errors, version: def.version, versionSeen, def, raw: back, context };
    }
    let row = null;
    for (let attempt = 0; !row && attempt < 5; attempt++) {
      /* No conflict target: a twin send that committed first conflicts on
         (form_key, idem_key), a minted ref that is already taken conflicts on (ref) —
         either must leave this insert a no-op, never an error, so the twin's row can be
         read back below and a ref collision can be retried with a fresh ref. Naming
         only (ref) here let the idem conflict raise and fail the losing send. */
      row = await t.one(
        `INSERT INTO submissions (ref, form_key, form_version, version_seen, idem_key, answers, anonymous, context)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb)
         ON CONFLICT DO NOTHING RETURNING id, ref`,
        [newRef(def), def.key, def.version, versionSeen, idem, JSON.stringify(files.answers), !!def.anonymous, JSON.stringify(context)]);
      if (!row) {
        const twin = await t.one("SELECT ref FROM submissions WHERE form_key = $1 AND idem_key = $2", [def.key, idem]);
        if (twin) return { ok: true, ref: twin.ref, def, duplicate: true };
      }
    }
    if (!row) throw new Error("could not mint a unique reference");
    /* The archive takes the SHIPPED definition of this version, never the runtime one
       above: the runtime definition carries this moment's overlays — Connect's wording
       and resources as they stood at this submission, and the switched-off programs'
       choices already stripped — and the first submission of a version would freeze
       that transient state as the version's definition for every later read
       (deliver.mjs, definitionFor). The shipped file is the version's definition; the
       overlays are how it was asked, not what it is. */
    await t.query(
      `INSERT INTO form_versions (form_key, version, definition, published_by)
       VALUES ($1, $2, $3::jsonb, 'intake')
       ON CONFLICT (form_key, version) DO NOTHING`,
      [def.key, def.version, JSON.stringify(serverContent().forms[def.key])]);
    await claimFiles(t, row.id, files.ids);
    await t.query("INSERT INTO submission_events (submission_id, actor, kind, detail) VALUES ($1, 'public', 'received', $2::jsonb)",
      [row.id, JSON.stringify({ version: def.version, versionSeen })]);
    const outbox = (kind, state = "pending", hold = null) => t.query(
      "INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason) VALUES ($1, $2, $3, $4, $5)",
      [kind, row.id, `${kind}:${row.ref}`, state, hold]);
    await outbox("connect.ingest");
    await outbox("sheets.backup");
    // A receipt only where the form's workflow has it switched on ("proposed" is not on), and
    // even then it waits for a person: the sender address is not verified (docs/COMMUNICATIONS.md).
    if (!def.anonymous && def.workflow?.receipt === "on" && check.answers.email) await outbox("mail.receipt", "held", "sender-unverified");
    // A notice to the owning team, where its workflow has it on (Programs asked for one per
    // workshop request, 11 Nov 2026): held the same way, and addressed by Connect, which holds
    // the team's address — this site never names one (docs/COMMUNICATIONS.md).
    if (def.workflow?.notify === "on") await outbox("mail.notify", "held", "sender-unverified");
    return { ok: true, ref: row.ref, def, duplicate: false };
  });
  // New outbox rows exist: the scheduled run's next-due note must not say nothing is due
  // over them if the delivery run after the reply never lands.
  if (out.ok && !out.duplicate) await spoilOutboxNote();
  // Read after the transaction ends: on one connection (PGlite) a read beside it waits for it.
  if (out.error === "answers.invalid") out.gone = await leftBehind(def, versionSeen, input);
  return out;
}
