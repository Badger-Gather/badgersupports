/* One definition of what a form is, shared by the build, the browser and the intake API.
 *
 * The model follows Badger SPILL's site/shared/forms.mjs (stable question IDs, server-side
 * validation is the authority, answers keyed by ID so a relabelled question keeps its history)
 * and adds what the public BSS forms need and SPILL's do not: branching by `showIf`, option IDs
 * separate from option labels, an "Other" choice, and an open/closed state.
 *
 * Nothing here touches the network, the DOM or the database. The browser imports it to show and
 * hide branches; the server imports it to decide. When the two disagree the server wins, because
 * a hidden branch's answers are dropped on the server whatever the browser sent.
 */

export const FORM_SCHEMA = "bss.form/1";
export const KEY_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const OTHER = "__other";
/* The shapes of the identifiers a form value can carry — a hiring cycle's id, an agreement's
   version-and-hash value — are internal, and live in identifiers.mjs, which the build never
   ships (source-exposure audit, F-2). Nothing here tests a value against either shape: the
   browser carries them as opaque strings, and the server checks them where it files. */

export const QUESTION_TYPES = {
  short:      { input: "text",           max: 200 },
  long:       { input: "textarea",       max: 4000 },
  email:      { input: "email",          max: 254 },
  number:     { input: "number" },
  choice:     { input: "radio",          options: true },
  select:     { input: "select",         options: true },
  checkboxes: { input: "checkbox",       options: true },
  date:       { input: "date" },
  datetime:   { input: "datetime-local" },
  confirm:    { input: "checkbox" },
  /* Added for the two applications (WORK.md item 14). A phone number is never refused for its
     format. A ranking gives each option a different place, first choice first. A file is one PDF
     that goes up in its own request before Send (netlify/lib/files.mjs); the answer names it by
     fileId and never carries it. */
  tel:        { input: "tel",            max: 40 },
  links:      { input: "textarea",       maxItems: 5 },
  rank:       { input: "select",         options: true },
  file:       { input: "file",           maxBytes: 3 * 1024 * 1024, accept: "application/pdf" },
  /* One resource from the site's resource list. Its `resources` ([{ id, name }]) are filled in by
     the build from the list the resource viewer shows (withResources), never typed into the file,
     so the form and the viewer always offer the same resources. The answer is the resource's id. */
  resource:   { input: "select",         list: true },
  /* Agreement to one legal document published in Connect (netlify/lib/legal.mjs). `doc` names it; the server lays
     its current { title, version, sha256, words } on the question as `current` before drawing or checking. The box's
     value is "<version>:<sha256>", so a Send names the exact words shown. It is carried with the submission as an
     agreement, never kept as an answer. */
  agree:      { input: "checkbox" },
};
export const LEGAL_DOC_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

/* What Connect keeps as a suggestion's resource id (its suggestionFields()), so no id Connect
   exports is refused here and none it would cut short is sent. */
export const RESOURCE_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

export const LINK_MAX = 2000;
/* The largest raw answer validateAnswers will clean in full (Q-1500 / DS-08): four times
   the largest answer maximum (long, 4000), so an answer whose bulk is whitespace the
   cleanup would remove still cleans normally, while an unbounded raw answer is refused
   "too-long" from a bounded slice instead of being cleaned at whatever size it arrived. */
export const RAW_ANSWER_MAX = 16384;
export const FILE_ID_RE = /^[A-Za-z0-9_-]{32}$/;
/* Types whose answer is not one value a condition could test. */
const UNCONDITIONAL = new Set(["links", "rank", "file", "resource", "agree"]);

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/* ------------------------------------------------------------------ at launch */

/* The address of the Google Form a native form replaces, from its source note, or null. */
export function googleFormUrl(def) {
  const id = def?.source?.system === "google-forms" ? String(def.source.publishedId || "") : "";
  return /^[A-Za-z0-9_-]{20,}$/.test(id) ? `https://docs.google.com/forms/d/e/${id}/viewform` : null;
}

/* The definition with every `resource` question given the site's resource list, by name. The
   list is the build's: the resource viewer's own records. A definition with no such question comes
   back unchanged. */
/* Whether a resource record is offered at all: the resource viewer's own rule
   (resourceVisible, src/render/blocks/resources.mjs) — a record naming a source
   shows only under that source's approval. Kept here, in the shared module, so
   a form's resource question offers exactly what the viewer shows, whoever
   hands the list in (P18-42). */
const resourceOffered = (r) => {
  const s = r?.source;
  if (!s || typeof s !== "object") return true;
  if (s.status != null) return s.status === "approved";
  return s.kind == null || s.kind === "badger-supports";
};

export function withResources(def, resources) {
  if (!def || !Array.isArray(def.sections) || !def.sections.some((s) => (s.questions || []).some((q) => q.type === "resource"))) return def;
  const list = (resources || []).filter((r) => r && r.id && r.name && resourceOffered(r)).map((r) => ({ id: String(r.id), name: String(r.name) }))
    .sort((a, z) => a.name.localeCompare(z.name, "en") || a.id.localeCompare(z.id));
  return { ...def, ...(list.length ? {} : { state: "closed" }), sections: def.sections.map((s) => ({ ...s, questions: (s.questions || []).map((q) => (q.type === "resource" ? { ...q, resources: list } : q)) })) };
}

/* ------------------------------------------------------------------ walking a definition */

export function allQuestions(def) {
  const out = [];
  for (const section of Array.isArray(def?.sections) ? def.sections : []) {
    if (!section || typeof section !== "object") continue;
    for (const q of Array.isArray(section.questions) ? section.questions : []) {
      if (!q || typeof q !== "object") continue;
      out.push({ section, q });
    }
  }
  return out;
}

export function questionById(def, id) {
  for (const { q } of allQuestions(def)) if (q.id === id) return q;
  return null;
}

/* ------------------------------------------------------------------ definition checks */

/* Every problem a definition has, as { code, at } rows. An empty list means it may be published.
   The editor in Connect is expected to call the same function before it offers Publish; the intake
   API calls it again on every definition it loads, and refuses a form whose definition fails. */
export function definitionProblems(def) {
  const problems = [];
  const add = (code, at) => problems.push({ code, at });
  if (!def || typeof def !== "object") return [{ code: "not-an-object", at: "" }];
  if (def.schema !== FORM_SCHEMA) add("schema-unknown", "schema");
  if (!KEY_RE.test(String(def.key || ""))) add("key-shape", "key");
  if (!Number.isInteger(def.version) || def.version < 1) add("version-shape", "version");
  if (!String(def.title || "").trim()) add("title-missing", "title");
  if (!["open", "closed"].includes(def.state)) add("state-unknown", "state");
  if (def.state === "closed" && !String(def.closedMessage || "").trim()) add("closed-message-missing", "closedMessage");
  if (proseProblem(def.intro)) add("prose-shape", "intro");
  if (proseProblem(def.after)) add("prose-shape", "after");
  if (!Array.isArray(def.sections)) { add("sections-missing", "sections"); return problems; }

  const seenSections = new Set();
  const seen = new Map(); // question id -> question, in order: a condition may only look backwards
  let answerable = 0;
  for (const section of def.sections) {
    /* A malformed entry is a problem row, never a throw (Q-1406): the checks below
       dereference the entry throughout. */
    if (!section || typeof section !== "object") { add("section-shape", "sections"); continue; }
    const at = `sections.${section.id}`;
    if (!ID_RE.test(String(section.id || ""))) add("section-id-shape", at);
    if (seenSections.has(section.id)) add("section-id-duplicate", at);
    seenSections.add(section.id);
    if (!String(section.title || "").trim()) add("section-title-missing", at);
    if (proseProblem(section.intro)) add("prose-shape", `${at}.intro`);
    if (section.showIf) conditionProblems(section.showIf, seen, at, add);
    /* A collection whose shape has failed is not walked: a non-array value
       passes an `|| []` guard and the walk throws instead of returning the
       recorded diagnostic (P18-9). */
    if (section.questions != null && !Array.isArray(section.questions)) add("questions-shape", at);
    for (const q of Array.isArray(section.questions) ? section.questions : []) {
      if (!q || typeof q !== "object") { add("question-shape", at); continue; }
      const qat = `${at}.${q.id}`;
      if (!ID_RE.test(String(q.id || ""))) add("question-id-shape", qat);
      /* The __other suffix is reserved for the generated answer key of an
         Other-allowing question: an authored question wearing it would collide
         with that key (Q-1406). */
      if (String(q.id || "").endsWith(OTHER)) add("question-id-other-suffix", qat);
      if (seen.has(q.id)) add("question-id-duplicate", qat);
      /* Only the registry's own keys are types: a name the object inherits
         (constructor, toString) is not a question type (Q-1406). */
      const type = typeof q.type === "string" && Object.hasOwn(QUESTION_TYPES, q.type) ? QUESTION_TYPES[q.type] : undefined;
      if (!type) { add("type-unknown", qat); seen.set(q.id, q); continue; }
      if (!String(q.label || "").trim()) add("label-missing", qat);
      if (type.options) {
        if (!Array.isArray(q.options) || q.options.length === 0) add("options-missing", qat);
        const ids = new Set();
        for (const o of Array.isArray(q.options) ? q.options : []) {
          if (!o || typeof o !== "object") { add("option-shape", qat); continue; }
          if (!ID_RE.test(String(o.id || ""))) add("option-id-shape", `${qat}.${o.id}`);
          if (ids.has(o.id)) add("option-id-duplicate", `${qat}.${o.id}`);
          if (!String(o.label || "").trim()) add("option-label-missing", `${qat}.${o.id}`);
          ids.add(o.id);
        }
      }
      if (type.list) {
        if (!Array.isArray(q.resources) || (!q.resources.length && def.state !== "closed")) add("resources-missing", qat);
        const ids = new Set();
        for (const r of Array.isArray(q.resources) ? q.resources : []) {
          if (!RESOURCE_ID_RE.test(String(r?.id || ""))) add("resource-id-shape", `${qat}.${r?.id}`);
          else if (ids.has(r.id)) add("resource-id-duplicate", `${qat}.${r.id}`);
          if (!String(r?.name || "").trim()) add("resource-name-missing", `${qat}.${r?.id}`);
          ids.add(r?.id);
        }
      }
      if (q.allowOther && !["choice", "checkboxes"].includes(q.type)) add("other-not-allowed", qat);
      if (q.type === "number" && q.min != null && q.max != null && q.min > q.max) add("number-range", qat);
      if (q.maxLength != null && !(Number.isInteger(q.maxLength) && q.maxLength > 0)) add("max-length-shape", qat);
      /* An override may only tighten its type's own maximum, never raise it. */
      if (q.maxLength != null && Number.isInteger(q.maxLength) && ["short", "long", "email", "tel"].includes(q.type) && type.max != null && q.maxLength > type.max) add("max-length-above-type-max", qat);
      if (proseProblem(q.help)) add("prose-shape", `${qat}.help`);
      if (q.confidential != null && typeof q.confidential !== "boolean") add("confidential-shape", qat);
      // A confirmation's checkbox words, when its label is a heading above it rather than the words.
      if (q.confirmText != null && (q.type !== "confirm" || !words(q.confirmText))) add("confirm-text-shape", qat);
      if (q.type === "links" && q.maxLinks != null && !(Number.isInteger(q.maxLinks) && q.maxLinks >= 1 && q.maxLinks <= 10)) add("max-links-shape", qat);
      if (q.type === "email" && q.emailDomain != null && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(String(q.emailDomain))) add("email-domain-shape", qat);
      if (q.type === "datetime" && q.minAheadDays != null && !(Number.isInteger(q.minAheadDays) && q.minAheadDays >= 0)) add("min-ahead-shape", qat);
      if (q.type === "rank" && (q.options || []).length < 2) add("rank-needs-two-options", qat);
      // An anonymous form keeps no name with its answers; a resume would carry one.
      if (q.type === "file" && def.anonymous) add("file-on-anonymous-form", qat);
      // An agreement names one document, once per form, and is always asked: Connect checks each one it is sent.
      if (q.type === "agree") {
        if (!LEGAL_DOC_RE.test(String(q.doc || ""))) add("agree-doc-shape", qat);
        else if (allQuestions(def).some(({ q: o }) => o !== q && o.type === "agree" && o.doc === q.doc)) add("agree-doc-duplicate", qat);
        if (q.required !== true || q.showIf || section.showIf) add("agree-required", qat);
      }
      if (q.showIf) conditionProblems(q.showIf, seen, qat, add);
      seen.set(q.id, q);
      answerable++;
    }
  }
  /* An open form with nothing to answer is how an application "opens" with no questions on it.
     Refused by name rather than rendered as an empty page with a Send button. */
  if (def.state === "open" && answerable === 0) add("open-without-questions", "state");
  const delivery = {
    "resource-problem": { resource: ["resource", true], problem: ["long", true] },
    "resource-update": { resource: ["resource", true], field: ["select", true], words: ["long", true] },
    "resource-suggestion": { name: ["short", true], link: ["links", false], about: ["long", false] },
    "wall-note": { note: ["long", true] },
    "email-list": { email: ["email", true] },
  }[def.key];
  if (delivery) {
    const qs = def.sections.filter((s) => s && typeof s === "object").flatMap((s) => (Array.isArray(s.questions) ? s.questions : []).filter((q) => q && typeof q === "object").map((q) => ({ q, section: s })));
    for (const [id, [type, required]] of Object.entries(delivery)) {
      const row = qs.find(({ q }) => q.id === id);
      if (required && (!row || row.q.required !== true || row.q.showIf || row.section.showIf)) add("delivery-required", id);
      if (row && row.q.type !== type) add("delivery-type", id);
    }
    const link = qs.find(({ q }) => q.id === "link")?.q;
    if (link && link.maxLinks !== 1) add("delivery-links", "link");
    if (qs.some(({ q }) => !Object.hasOwn(delivery, q.id))) add("delivery-fields", def.key);
    if (def.anonymous !== (def.key !== "email-list") || def.workflow?.receipt !== "none") add("delivery-anonymous", def.key);
    if (def.key === "wall-note" && (qs.length !== 1 || qs[0]?.q.maxLength !== 280)) add("wall-shape", def.key);
  }

  /* A requiredUnless waiver must name a real question other than itself,
     or the waiver can never be satisfied and the question is required in
     effect while claiming otherwise. Reads the walk's own map, so a
     malformed entry is a problem row here too, never a throw. */
  for (const [id, q] of seen) {
    if (q.requiredUnless != null && (q.requiredUnless === id || !seen.has(q.requiredUnless))) add("required-unless-target", `${def.key}.${id}`);
  }

  return problems;
}

/* Words longer than a line (a form's intro, a section's intro, a question's help) are prose: one
   paragraph as a string, or a list of parts. A part is a paragraph (a string), { heading },
   { list, ordered }, { links: [{ href, label }] } or { more, body }: secondary help folded under
   its label, body being parts of the other kinds and never empty. Plain words only: the renderer
   adds the markup, so nothing an editor types becomes HTML. True when the shape is wrong. */
export function proseProblem(v) {
  if (v == null || typeof v === "string") return false;
  return !Array.isArray(v) || !v.every((p) => prosePartOk(p));
}

const words = (x) => typeof x === "string" && x.trim() !== "";
function prosePartOk(p, folded = false) {
  if (typeof p === "string") return true;
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  const keys = Object.keys(p);
  if ("more" in p) return !folded && keys.length === 2 && words(p.more) && Array.isArray(p.body) && p.body.length > 0 && p.body.every((b) => prosePartOk(b, true));
  if ("heading" in p) return keys.length === 1 && words(p.heading);
  if ("list" in p) return keys.every((k) => k === "list" || k === "ordered") && Array.isArray(p.list) && p.list.length > 0 && p.list.every(words) && (p.ordered == null || typeof p.ordered === "boolean");
  if ("links" in p) return keys.length === 1 && Array.isArray(p.links) && p.links.length > 0 && p.links.every((l) => l && typeof l === "object" && /^(\/|#|https:\/\/|mailto:)/.test(String(l.href || "")) && words(l.label));
  return false;
}

/* The paragraphs of a piece of prose as plain text, for a place with no room for markup (the
   closed page's kept answers, a receipt). Headings, list items and a fold's label become their own
   lines; a fold's body follows its label. */
export function proseText(v) {
  if (v == null) return [];
  if (typeof v === "string") return [v];
  return v.flatMap((p) => (typeof p === "string" ? [p] : p.heading ? [p.heading] : p.list ? p.list : p.links ? p.links.map((l) => l.label) : p.more ? [p.more, ...proseText(p.body)] : []));
}

function conditionProblems(cond, seen, at, add) {
  const target = seen.get(cond.question);
  if (!target) { add("condition-target-unknown-or-later", at); return; }
  if (UNCONDITIONAL.has(target.type)) { add("condition-target-type", at); return; }
  const ops = ["equals", "in", "includes"].filter((k) => k in cond);
  if (ops.length !== 1) { add("condition-operator", at); return; }
  const optionIds = new Set((Array.isArray(target.options) ? target.options : []).map((o) => o?.id));
  /* The Other value is a legal condition value wherever the target allows it:
     the answer check admits it (typeProblem adds it for allowOther), so the
     definition check must not refuse a condition written against it. */
  if (target.allowOther) optionIds.add(OTHER);
  const values = ops[0] === "in" ? cond.in : [cond[ops[0]]];
  if (!Array.isArray(values) || values.length === 0) add("condition-values", at);
  if (QUESTION_TYPES[target.type]?.options) {
    for (const v of Array.isArray(values) ? values : []) if (!optionIds.has(v)) add("condition-option-unknown", at);
  }
  if (ops[0] === "includes" && target.type !== "checkboxes") add("condition-includes-needs-checkboxes", at);
}

/* ------------------------------------------------------------------ branching */

/* A condition's operand is compared in the cleaned answer's shape: clean() carries every
   scalar answer as a string, so an operand written as a JSON number (equals: 2) is read as
   its string form rather than never matching. The answer itself is read as an own property
   only, so a question id that names an Object prototype member reads as unanswered. */
export function conditionHolds(cond, answers) {
  if (!cond) return true;
  const v = Object.hasOwn(answers, cond.question) ? answers[cond.question] : undefined;
  const operand = (x) => (typeof x === "string" ? x : String(x));
  if ("equals" in cond) { const e = operand(cond.equals); return Array.isArray(v) ? v.includes(e) : v === e; }
  if ("in" in cond) { const set = (Array.isArray(cond.in) ? cond.in : []).map(operand); return Array.isArray(v) ? v.some((x) => set.includes(x)) : set.includes(v); }
  if ("includes" in cond) return Array.isArray(v) && v.includes(operand(cond.includes));
  return false;
}

/* Which sections and questions are live for these answers. A question inside a hidden section is
   hidden, and a question whose condition reads a hidden question is hidden too — evaluated in
   order, so a chain of conditions resolves in one pass. */
export function visibility(def, answers) {
  const sections = new Set();
  const questions = new Set();
  const live = {};
  for (const section of def.sections || []) {
    if (!conditionHolds(section.showIf, live)) continue;
    sections.add(section.id);
    for (const q of section.questions || []) {
      if (!conditionHolds(q.showIf, live)) continue;
      questions.add(q.id);
      /* A visible question with no answer in the map reads as blank, so a condition on the blank value reads the same whether the caller carried the blank or omitted it. Own properties only: an id like "constructor" is not an answer the caller gave. */
      live[q.id] = Object.hasOwn(answers, q.id) ? answers[q.id] : "";
    }
  }
  return { sections, questions };
}

/* A long form is walked a section at a time (src/client/form.js): enough sections to be worth
   dividing, and enough questions that one scroll is a burden. A short form stays on one page.
   Sections with no questions still count: they are steps of words (an introduction, an agreement). */
export function steppedForm(def) {
  /* A folded section (a section with a `fold` summary, rendered as a <details>) is not a
     step: it opens in place on the page that carries it, so it counts neither as a
     section nor toward the question total. */
  const sections = (def.sections || []).filter((s) => !s.fold);
  const questions = sections.reduce((n, s) => n + (s.questions || []).length, 0);
  return sections.length >= 2 && questions >= 10;
}

/* The applications and the other long forms keep a draft of their text answers on the
   visitor's own device (src/client/form.js): they are the longest forms on the site and are
   most often filled in more than one sitting. Named here so the render and the browser agree
   on which forms they are. A draft never holds a file or a confirmation — form.js keeps those out. */
export function draftForm(def) {
  return ["staff-application", "volunteer-application", "workshop-request", "program-request", "programming-feedback", "referral-card-survey"].includes(def.key);
}

/* The control names a draft must never hold: a confidential question's answers go to
   Connect and nowhere else, so they are not kept on the visitor's device either. Named
   here, beside draftForm, so the render can hand the browser the names without handing
   it the reason — the browser definition never carries the confidential flag itself. */
export function draftExcluded(def) {
  const names = [];
  for (const { q } of allQuestions(def)) {
    if (!q.confidential) continue;
    if (q.type === "rank") for (const o of q.options || []) names.push(`${q.id}.${o.id}`);
    else names.push(q.id);
    if (q.allowOther) names.push(`${q.id}${OTHER}`);
  }
  return names;
}

/* ------------------------------------------------------------------ reading raw input */

/* Turns what arrived — URLSearchParams-like pairs from a no-JS POST, or a JSON object from the
   enhanced form — into one shape: strings, arrays for checkboxes and files, and for a ranking an
   object of option id to rank, read from its one select per option ("<id>.<option>"). Unknown
   keys are ignored. */
export function readRaw(def, input) {
  const get = (k) => {
    if (input == null) return undefined;
    if (typeof input.getAll === "function") {
      const all = input.getAll(k);
      return all.length === 0 ? undefined : all.length === 1 ? all[0] : all;
    }
    return Object.hasOwn(input, k) ? input[k] : undefined;
  };
  const raw = {};
  for (const { q } of allQuestions(def)) {
    let v = get(q.id);
    if (q.type === "checkboxes" || q.type === "file") v = v == null ? [] : Array.isArray(v) ? v : [v];
    else if (q.type === "rank") v = v != null && typeof v === "object" ? v : Object.fromEntries((q.options || []).map((o) => [o.id, get(`${q.id}.${o.id}`)]).filter(([, x]) => x != null));
    else if (Array.isArray(v) && q.type !== "links") v = v[0];
    raw[q.id] = v;
    if (q.allowOther) {
      const other = get(`${q.id}${OTHER}`);
      raw[`${q.id}${OTHER}`] = Array.isArray(other) ? other[0] : other;
    }
  }
  return raw;
}

/* ------------------------------------------------------------------ validating answers */

/* The server's decision. Returns { ok, answers, errors }:
   - answers holds only questions visible for these answers, cleaned and typed;
   - errors maps a question id to a code from ERROR_CODES. */
export function validateAnswers(def, raw) {
  const errors = {};
  const typed = {};
  const oversize = new Set();
  for (const { q } of allQuestions(def)) {
    /* Own properties only: a raw map that never carried an answer for an id like
       "constructor" must read as unanswered, not as the prototype member. */
    const rv = Object.hasOwn(raw, q.id) ? raw[q.id] : undefined;
    /* A links answer is bounded by what the question itself allows — the renderer offers
       one string of up to maxLinks links of LINK_MAX each — not by the single-value bound,
       so a full supported links answer is never refused for its size alone. */
    const bound = q.type === "links" ? Math.max(RAW_ANSWER_MAX, (q.maxLinks || QUESTION_TYPES.links.maxItems) * (LINK_MAX + 2)) : RAW_ANSWER_MAX;
    if (typeof rv === "string" && rv.length > bound) {
      oversize.add(q.id);
      typed[q.id] = clean(q, rv.slice(0, bound));
    } else typed[q.id] = clean(q, rv);
  }
  /* Visibility is read from the values as the answers will carry them (Q-1406):
     the renderers — the review, the confirmation, the correction page — compute
     it on the validated answers, where a ranking stands as its ordered list,
     not the option-to-rank map it is cleaned to. Reading it here from the
     cleaned map instead lets the two disagree about which questions are live. */
  const shaped = {};
  for (const { q } of allQuestions(def)) {
    const v = typed[q.id];
    shaped[q.id] = q.type === "rank" && !isEmpty(v) && !typeProblem(q, v) ? rankOrder(q, v) : v;
  }
  const vis = visibility(def, shaped);
  const answers = {};
  for (const { q } of allQuestions(def)) {
    if (!vis.questions.has(q.id)) continue;
    const v = typed[q.id];
    if (oversize.has(q.id)) { errors[q.id] = "too-long"; answers[q.id] = v; continue; }
    if (isEmpty(v)) {
      /* A question may name another question that satisfies it instead
         (requiredUnless): the applications' resume upload is required
         unless the applicant used the Alternative Submission(s) field
         (Q-3230). The named question must itself be visible and answered. */
      const waived = q.requiredUnless != null && vis.questions.has(q.requiredUnless) && !isEmpty(typed[q.requiredUnless]);
      if (q.required && !waived) errors[q.id] = "required";
      continue;
    }
    const code = typeProblem(q, v);
    if (code) { errors[q.id] = code; answers[q.id] = v; continue; }
    answers[q.id] = q.type === "rank" ? rankOrder(q, v) : v;
    if (q.allowOther) {
      const picked = Array.isArray(v) ? v.includes(OTHER) : v === OTHER;
      const rawOther = Object.hasOwn(raw, `${q.id}${OTHER}`) ? raw[`${q.id}${OTHER}`] : undefined;
      /* The raw bound the main answer path applies before cleaning applies
         here too: without it, an over-limit value padded with whitespace
         cleans down under the limit and is accepted, where the same value in
         the main field is refused as too long. */
      const otherOversize = typeof rawOther === "string" && rawOther.length > RAW_ANSWER_MAX;
      const other = otherOversize ? "" : clean({ type: "short", maxLength: 200 }, rawOther);
      if (picked) {
        if (otherOversize) errors[q.id] = "too-long";
        else if (!other) errors[q.id] = "other-missing";
        else if (other.length > 200) errors[q.id] = "too-long";
        answers[`${q.id}${OTHER}`] = other || "";
      }
    }
  }
  /* Settle the two readings (Q-1406): whatever a renderer would compute from
     these answers must find every answered question visible, so anything the
     answers' own reading hides is dropped — answer, error and Other words
     alike — until the readings agree. */
  for (let pass = 0; pass < 4; pass++) {
    const settled = visibility(def, answers);
    let changed = false;
    for (const { q } of allQuestions(def)) {
      if (settled.questions.has(q.id)) continue;
      if (Object.hasOwn(answers, q.id)) { delete answers[q.id]; changed = true; }
      if (Object.hasOwn(errors, q.id)) { delete errors[q.id]; changed = true; }
      if (Object.hasOwn(answers, `${q.id}${OTHER}`)) { delete answers[`${q.id}${OTHER}`]; changed = true; }
    }
    if (!changed) break;
  }
  return { ok: Object.keys(errors).length === 0, answers, errors };
}

const isEmpty = (v) => v == null || v === "" || (Array.isArray(v) ? v.length === 0 : typeof v === "object" && Object.keys(v).length === 0);

/* A ranking as option ids, first choice first. Accepts the object the form sends or a list. */
export function rankOrder(q, v) {
  if (Array.isArray(v)) return v.map(String);
  const r = rankFrom(q, v);
  return (q.options || []).filter((o) => Object.hasOwn(r, o.id)).sort((a, b) => Number(r[a.id]) - Number(r[b.id])).map((o) => o.id);
}

/* Option id -> rank as a string, for the options that have one. Reads only the definition's own
   options, so a key that is not one of them is ignored rather than trusted. */
function rankFrom(q, v) {
  const out = {};
  if (v == null || typeof v !== "object") return out;
  for (const o of q.options || []) {
    let x = Array.isArray(v) ? (v.includes(o.id) ? v.indexOf(o.id) + 1 : null) : Object.hasOwn(v, o.id) ? v[o.id] : null;
    if (Array.isArray(x)) x = x[0];
    const s = x == null ? "" : String(x).trim();
    if (s) out[o.id] = s;
  }
  return out;
}

function httpsLink(s) {
  if (/\s/.test(s) || !/^https:\/\//i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && /^[^.]+(\.[^.]+)+$/.test(u.hostname) && !u.username && !u.password;
  } catch { return false; }
}

/* A link pasted without a scheme gets the scheme the check requires, so the common paste
   works as pasted. A line that already carries a scheme (https or anything else) is left
   alone, so a wrong scheme still fails the check below. A host:port line is not a scheme. */
function withScheme(s) {
  if (/^https:\/\//i.test(s)) return s;
  const m = s.match(/^([a-z][a-z0-9+.-]*):(.*)$/i);
  if (m && !/^\d+(\/|$)/.test(m[2])) return s;
  return `https://${s}`;
}

/* Trailing spaces and tabs off the end of each line, in one pass over the text
   (Q-1500 / DS-08): the multiline pattern this replaces rescanned a line's trailing
   run from every position in it when no line-end match followed, so a 128,000-space
   run ending in a letter cost ~44 seconds. This walk touches each character once. */
function trimLineEnds(s) {
  return s.split("\n").map((line) => {
    let end = line.length;
    while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
    return line.slice(0, end);
  }).join("\n");
}

function clean(q, v) {
  if (q.type === "rank") return rankFrom(q, v);
  if (v == null) return ["checkboxes", "file", "links"].includes(q.type) ? [] : "";
  if (q.type === "checkboxes") {
    const arr = (Array.isArray(v) ? v : [v]).map((x) => String(x));
    return [...new Set(arr)];
  }
  if (q.type === "file") return [...new Set((Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).filter(Boolean))];
  if (q.type === "links") return (Array.isArray(v) ? v.map(String) : String(v).split(/\r\n?|\n/)).map((s) => s.trim()).filter(Boolean).map(withScheme);
  let s = String(v).replace(/\r\n?/g, "\n");
  s = q.type === "long" ? trimLineEnds(s).trim() : s.replace(/\s+/g, " ").trim();
  if (q.type === "email") s = s.toLowerCase();
  if (q.type === "confirm") return s === "yes" ? "yes" : s ? "invalid" : "";
  return s;
}

function typeProblem(q, v) {
  const t = QUESTION_TYPES[q.type];
  const ids = new Set((q.options || []).map((o) => o.id));
  if (q.allowOther) ids.add(OTHER);
  switch (q.type) {
    case "short": case "long": case "email": case "tel": {
      const max = q.maxLength || t.max;
      if (v.length > max) return "too-long";
      if (q.type === "email" && !EMAIL_RE.test(v)) return "email-shape";
      if (q.type === "email" && q.emailDomain && v.slice(v.lastIndexOf("@") + 1).toLowerCase() !== String(q.emailDomain).toLowerCase()) return "email-shape";
      return null;
    }
    case "number": {
      if (!/^-?\d+$/.test(v)) return "number-shape";
      const n = Number(v);
      if (q.min != null && n < q.min) return "number-low";
      if (q.max != null && n > q.max) return "number-high";
      return null;
    }
    case "choice": case "select":
      return ids.has(v) ? null : "option-unknown";
    case "resource":
      return (q.resources || []).some((r) => r.id === v) ? null : "option-unknown";
    case "checkboxes":
      if (v.some((x) => !ids.has(x))) return "option-unknown";
      if (q.maxSelected && v.length > q.maxSelected) return "too-many";
      return null;
    case "date":
      return DATE_RE.test(v) && realDate(v) ? null : "date-shape";
    case "datetime":
      if (!(DATETIME_RE.test(v) && realDate(v.slice(0, 10)))) return "datetime-shape";
      /* The shape allows any two digits for the hour and the minute; the time
         itself must exist (Q-1406). */
      if (Number(v.slice(11, 13)) > 23 || Number(v.slice(14, 16)) > 59) return "datetime-shape";
      if (q.minAheadDays != null && v.slice(0, 10) < chicagoDatePlus(q.minAheadDays)) return "datetime-early";
      return null;
    case "confirm":
      return v === "yes" ? null : "confirm-needed";
    case "agree":
      /* Presence only, in these shipped rules: the value's exact shape is an internal format
         (identifiers.mjs), and the server checks the value itself against the document's
         current version and hash before anything is filed (netlify/lib/intake.mjs). */
      return v ? null : "confirm-needed";
    case "links":
      if (v.length > (q.maxLinks || t.maxItems)) return "links-too-many";
      if (v.some((s) => s.length > LINK_MAX)) return "link-too-long";
      return v.every(httpsLink) ? null : "link-shape";
    case "rank": {
      const n = (q.options || []).length;
      const ranks = Object.values(v);
      if (ranks.some((r) => !/^\d+$/.test(r) || Number(r) < 1 || Number(r) > n)) return "rank-shape";
      if (new Set(ranks.map(Number)).size !== ranks.length) return "rank-repeated";
      return ranks.length === n ? null : "rank-incomplete";
    }
    case "file":
      if (v.length > 1) return "files-too-many";
      return v.every((x) => FILE_ID_RE.test(x)) ? null : "file-shape";
    default:
      return "type-unknown";
  }
}

/* The calendar date in Chicago `days` from today, as YYYY-MM-DD, so a date-and-time answer
   can be held to a lead time stated on the form itself. Both the browser and the server run
   this same code, so they agree on the earliest day. */
export function chicagoDatePlus(days, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (k) => Number(parts.find((p) => p.type === k).value);
  const dt = new Date(Date.UTC(get("year"), get("month") - 1, get("day") + days));
  return dt.toISOString().slice(0, 10);
}

function realDate(s) {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/* What a person reads beside a field, from the text registry (form.error.*) through `t`, which the
   build, the API and the browser each pass in. Written as what to do next, never as a code. */
export function errorText(code, q, t) {
  const label = (q && q.label) || t("form.error.thisQuestion");
  switch (code) {
    case "required":
      if (q?.type === "agree") return t("form.error.confirmNeeded");
      if (q?.type === "file") return t("form.error.requiredFile", { label });
      if (q?.type === "rank") return t("form.error.requiredRank", { label });
      return q && (QUESTION_TYPES[q.type]?.options || QUESTION_TYPES[q.type]?.list) ? t("form.error.requiredChoice", { label }) : t("form.error.required", { label });
    case "links-too-many": return t("form.error.linksTooMany", { max: q.maxLinks || QUESTION_TYPES.links.maxItems });
    case "link-too-long": return t("form.error.linkTooLong", { max: LINK_MAX.toLocaleString("en-US") });
    case "link-shape": return t("form.error.linkShape");
    case "rank-shape": return t("form.error.rankShape", { max: (q.options || []).length });
    case "rank-repeated": return t("form.error.rankRepeated");
    // A required ranking cannot be left blank, so it is not offered as a way out.
    case "rank-incomplete": return q.required ? t("form.error.requiredRank", { label }) : t("form.error.rankIncomplete");
    case "file-shape": return t("form.error.fileShape");
    case "file-missing": return t("form.error.fileMissing");
    case "files-too-many": return t("form.error.filesTooMany");
    case "too-long": return t("form.error.tooLong", { max: (q && (q.maxLength || QUESTION_TYPES[q.type]?.max)) || 200 });
    case "email-shape": return t("form.error.emailShape");
    case "number-shape": return t("form.error.numberShape");
    case "number-low": return t("form.error.numberLow", { min: q.min });
    case "number-high": return t("form.error.numberHigh", { max: q.max });
    case "option-unknown": return t("form.error.optionUnknown");
    case "too-many": return t("form.error.tooMany", { max: q.maxSelected });
    case "other-missing": return t("form.error.otherMissing");
    case "date-shape": return t("form.error.dateShape");
    case "datetime-shape": return t("form.error.datetimeShape");
    case "datetime-early": return t("form.error.datetimeEarly", { days: q.minAheadDays });
    case "upload-not-pdf": return t("form.upload.notPdf");
    case "upload-too-big": return t("form.upload.tooBig", { max: QUESTION_TYPES.file.maxBytes / (1024 * 1024) });
    case "upload-failed": return t("form.upload.failed");
    case "upload-rate": return t("form.status.rateLimited");
    case "confirm-needed": return t("form.error.confirmNeeded");
    case "agreement-out-of-date": return t("form.error.agreementOutOfDate");
    default: return t("form.error.other");
  }
}

/* ------------------------------------------------------------------ backups and exports */

/* One column per question, in definition order, by ID. Old answers keep their column when a
   label changes; a retired question keeps its column because the backup reads every version.
   A confidential question's column says so: its answers go to Connect and nowhere else (not the
   backup, logs or analytics), and whatever copies answers onward has to skip it. */
export function answerColumns(def) {
  const cols = [];
  for (const { q } of allQuestions(def)) {
    if (q.type === "agree") continue;
    cols.push({ id: q.id, label: q.label, type: q.type, ...(q.confidential ? { confidential: true } : {}) });
    if (q.allowOther) cols.push({ id: `${q.id}${OTHER}`, label: `${q.label} (other)`, type: "short", ...(q.confidential ? { confidential: true } : {}) });
  }
  return cols;
}

/* An answer as the words a person reads: a string, or a list of strings for an answer in parts.
   Option IDs become labels, a ranking reads "1. Programs" first choice first, links stay as they
   were typed, and a file reads as its name and size — never its contents. Connect's copy, the
   backup and the staff page all use this, so they say the same thing. */
export function answerWords(q, v) {
  if (v == null) return "";
  // A file record reads as a file even where its question has since been retired.
  const type = q?.type || (Array.isArray(v) && v.length && v.every(isFileRecord) ? "file" : null);
  switch (type) {
    case "rank": return rankOrder(q, v).map((id, i) => `${i + 1}. ${optionLabel(q, id)}`);
    case "file": return (Array.isArray(v) ? v : [v]).map((f) => (isFileRecord(f) ? `${f.name} (${sizeWords(f.bytes)})` : String(f)));
    case "links": return Array.isArray(v) ? v.map(String) : String(v).split("\n");
    case "resource": return resourceName(q, v);
    default:
      if (Array.isArray(v)) return v.map((x) => optionLabel(q, x));
      return q && QUESTION_TYPES[q.type]?.options ? optionLabel(q, v) : String(v);
  }
}

const isFileRecord = (f) => !!f && typeof f === "object" && typeof f.name === "string" && Number.isFinite(f.bytes);

export function sizeWords(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/* A cell for a spreadsheet or CSV, from answerWords: parts joined with "; ", links one per line.
   Anything that a spreadsheet would read as a formula is prefixed with an apostrophe, because the
   answers are untrusted. */
export function cellText(def, id, value) {
  const q = id.endsWith(OTHER) ? null : questionById(def, id);
  const w = value == null ? "" : answerWords(q, value);
  const s = Array.isArray(w) ? w.join(q?.type === "links" ? "\n" : "; ") : w;
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/* A resource's name, or its id when the list no longer holds it. */
export function resourceName(q, v) {
  const r = q && (q.resources || []).find((x) => x.id === v);
  return r ? r.name : String(v);
}

export function optionLabel(q, v) {
  if (v === OTHER) return "Other";
  const o = q && (q.options || []).find((x) => x.id === v);
  return o ? o.label : String(v);
}

/* ------------------------------------------------------------------ digests */

/* Canonical JSON (sorted keys) so a definition has one digest however it was written down. The
   submission records the digest of the exact definition it was validated against. */
export function canonicalJSON(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJSON(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/* ------------------------------------------------------------------ wording slots */

/* Every piece of words on a form, each under a stable slot id built only from the form's own ids and positions, so
   Connect can change words (its publicFormDefinitions / publicFormWording) and never a question, an option or an id.
     title · closedMessage · intro.<i> · confirmation.title · confirmation.body.<i>
     section:<id>.title · section:<id>.intro.<i>
     question:<id>.label · question:<id>.help.<i> · question:<id>.confirmText · question:<id>.option:<id>.label
   Prose parts nest under their position: .heading, .item.<j>, .link.<j> (its label), .more, .body.<j>.
   visit(slot, words, set) is called for each; set(words) replaces those words in the object being walked. */
const SLOT_MAX = 4000;
function walkProse(prefix, holder, key, visit) {
  const v = holder[key];
  if (typeof v === "string") return visit(`${prefix}.0`, v, (w) => { holder[key] = w; });
  if (!Array.isArray(v)) return;
  v.forEach((p, i) => prosePart(`${prefix}.${i}`, p, (w) => { v[i] = w; }, visit));
}

/* One part of a prose list, and the parts nested inside it: a { more, body } part holds a whole
   prose list of its own (the renderer draws it with the same prose()), so its headings, list
   items and link labels are slots too, nested under .body.<j> as the scheme above names them. */
function prosePart(at, p, set, visit) {
  if (typeof p === "string") return visit(at, p, set);
  if (!p || typeof p !== "object") return;
  if (typeof p.heading === "string") visit(`${at}.heading`, p.heading, (w) => { p.heading = w; });
  if (Array.isArray(p.list)) p.list.forEach((x, j) => typeof x === "string" && visit(`${at}.item.${j}`, x, (w) => { p.list[j] = w; }));
  if (Array.isArray(p.links)) p.links.forEach((l, j) => l && typeof l.label === "string" && visit(`${at}.link.${j}`, l.label, (w) => { l.label = w; }));
  if (typeof p.more === "string") visit(`${at}.more`, p.more, (w) => { p.more = w; });
  if (Array.isArray(p.body)) p.body.forEach((x, j) => prosePart(`${at}.body.${j}`, x, (w) => { p.body[j] = w; }, visit));
}
export function walkWording(def, visit) {
  const one = (slot, holder, key) => typeof holder?.[key] === "string" && visit(slot, holder[key], (w) => { holder[key] = w; });
  one("title", def, "title");
  one("closedMessage", def, "closedMessage");
  walkProse("intro", def, "intro", visit);
  if (def.confirmation && typeof def.confirmation === "object") {
    one("confirmation.title", def.confirmation, "title");
    if (Array.isArray(def.confirmation.body)) def.confirmation.body.forEach((x, i) => typeof x === "string" && visit(`confirmation.body.${i}`, x, (w) => { def.confirmation.body[i] = w; }));
  }
  for (const s of def.sections || []) {
    one(`section:${s.id}.title`, s, "title");
    walkProse(`section:${s.id}.intro`, s, "intro", visit);
    for (const q of s.questions || []) {
      one(`question:${q.id}.label`, q, "label");
      walkProse(`question:${q.id}.help`, q, "help", visit);
      one(`question:${q.id}.confirmText`, q, "confirmText");
      for (const o of q.options || []) one(`question:${q.id}.option:${o.id}.label`, o, "label");
    }
  }
}

/* Whether a form's introduction can be edited as one plain-text field: only
   when every part of it is a plain string. An introduction carrying list,
   heading or link blocks has no faithful plain-text form — the flattened
   text the staff field would show cannot be mapped back onto the parts — so
   the staff editor is not offered for it, and a save naming it is refused
   rather than miswritten. */
export function introIsPlainText(def) {
  const intro = def?.intro;
  if (typeof intro === "string") return true;
  return Array.isArray(intro) && intro.length > 0 && intro.every((p) => typeof p === "string");
}

/* The form's words as Connect keeps them: { slot: words }, blank and over-long words left out. */
export function wordingSlots(def) {  const slots = {};
  walkWording(def, (slot, words) => { if (words.trim() && words.length <= SLOT_MAX) slots[slot] = words; });
  return slots;
}

/* The form with Connect's changed words laid on a copy. Only slots this form has are used, only as one line of plain
   text (the renderer escapes it); an unknown slot or anything else is ignored. */
export function withWording(def, overrides) {
  if (!overrides || typeof overrides !== "object" || !Object.keys(overrides).length) return def;
  const out = structuredClone(def);
  walkWording(out, (slot, _words, set) => {
    const w = Object.hasOwn(overrides, slot) ? overrides[slot] : null;
    if (typeof w === "string" && w.trim() && w.length <= SLOT_MAX && !/[\u0000-\u001f\u007f]/.test(w)) set(w);
  });
  return out;
}
