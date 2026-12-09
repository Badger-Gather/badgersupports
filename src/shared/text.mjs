/* Every word the site shows, by key. Follows Badger SPILL's content registry: keys are permanent,
 * content/text.json holds the shipped default (the floor), and a published edit from Connect wins
 * over it. Page content, menus, form questions and photo descriptions are edited where they live;
 * this registry holds everything else — buttons, labels read by screen readers, statuses, errors,
 * day and month names.
 *
 * Imported by the build, the intake API and the browser. ops/editable.mjs fails the check when a
 * renderer or a browser script carries a word that is not a key here.
 */

export const TEXT_SCHEMA = "bss.text/1";
export const KEY_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/;

export const placeholders = (s) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);

/* Problems with the registry itself, or with a set of edits about to be published. */
export function textProblems(registry, edits = {}) {
  const problems = [];
  if (registry?.schema !== TEXT_SCHEMA) problems.push("schema: must be bss.text/1");
  const groups = new Set((registry?.groups || []).map((g) => g.id));
  for (const [key, e] of Object.entries(registry?.text || {})) {
    if (!KEY_RE.test(key)) problems.push(`${key}: key shape`);
    if (typeof e.text !== "string") problems.push(`${key}: text must be a string`);
    if (!e.optional && !String(e.text || "").trim()) problems.push(`${key}: required text is empty`);
    if (!e.where) problems.push(`${key}: says nowhere where it shows (the editor needs it)`);
    if (!groups.has(e.group)) problems.push(`${key}: group ${e.group} is not declared`);
  }
  for (const [key, value] of Object.entries(edits)) {
    const e = registry?.text?.[key];
    if (!e) { problems.push(`${key}: not a text key`); continue; }
    if (typeof value !== "string") { problems.push(`${key}: an edit must be text`); continue; }
    if (!e.optional && !value.trim()) problems.push(`${key}: required text cannot be published empty`);
  }
  return problems;
}

/* The words in force: each default, replaced by its edit where the edit is acceptable. An edit
   that would blank required text is ignored here as well as refused at publish, so a page never
   shows an empty button whatever the store holds. Placeholders are the editor's choice (ruling,
   28 November 2026): an edit may drop one, or name one the default does not, and the words are
   used as written — fill() leaves a placeholder with no value standing as written. */
export function resolveText(registry, edits = {}) {
  const table = {};
  for (const [key, e] of Object.entries(registry.text)) {
    const v = edits[key];
    const ok = typeof v === "string" && (e.optional || !!v.trim());
    table[key] = ok ? v : e.text;
  }
  return table;
}

/* t("key", { name: value }). An unknown key is a programming error and throws, so the build and
   the tests find it; the browser's copy (src/client/text.js) cannot throw at a reader. */
export function makeT(table) {
  const t = (key, vars = {}) => {
    if (!(key in table)) throw new Error(`text key "${key}" is not in content/text.json`);
    return fill(table[key], vars);
  };
  t.table = table;
  return t;
}

export const fill = (s, vars = {}) => String(s).replace(/\{\{(\w+)\}\}/g, (m, v) => (v in vars ? String(vars[v]) : m));

/* The keys a browser module may ask for. A page carries only the keys its modules need, as a
   JSON island; ops/editable.mjs checks every t("…") in src/client/ is listed here. A key ending
   in ".*" takes every key under it. */
export const CLIENT_TEXT = {
  "form.js": ["form.errors.one", "form.errors.many", "form.closedNow.title", "form.closedNow.body", "form.updated.title", "form.updated.body", "form.updated.ahead", "form.sending", "form.status.*", "form.done.*", "form.draft.*", "form.error.*", "form.upload.*", "form.preview.sent", "form.preview.file", "form.left", "form.step.of", "form.review.yes", "form.review.blank", "form.review.change", "form.review.changeFor", "resourceFeedback.discard", "error.reference"],
  "mood.js": ["mood.error", "mood.sending", "mood.count.one", "mood.count.other", "error.reference"],
  "rights.js": ["rights.sending", "rights.error.*", "rights.start.done", "rights.form.ref", "error.reference"],
  "strip.js": ["strip.count"],
  "carousel.js": ["carousel.count", "carousel.pause", "carousel.play"],
  "schedule.js": ["schedule.today", "schedule.happening", "schedule.nextUp"],
  "notebook.js": ["schedule.today", "events.showMore.craft", "events.showFewer"],
  "hero.js": ["hero.pause", "hero.play", "hero.youFace", "hero.youWord"],
  "staff-signin.js": ["staff.checking", "staff.tryAgain", "staff.ended", "staff.notConfigured", "staff.loadError", "error.reference"],
  "staff.js": ["staff.*", "error.reference"],
  "edit.js": ["edit.*", "error.reference"],
  "resources.js": ["resources.count.*", "resources.chip.remove", "resources.loading", "resources.failed", "error.reference"],
  "courses.js": ["classes.count.*", "classes.loading", "classes.failed", "error.reference"],
  "search.js": ["search.loading", "search.failed", "search.count.*", "search.kind.*", "search.visit", "error.reference"],
  "campus-events.js": ["explore.events.*", "schedule.today", "date.dow.*", "error.reference"],
  "bus-routes.js": ["explore.bus.*"],
  "email.js": ["email.*"],
  "accessibility.js": ["a11y.statusSaved", "a11y.statusReset", "a11y.statusResetFailed", "a11y.statusSession"],
};

export function clientTable(table, modules) {
  const out = {};
  for (const m of modules) for (const k of CLIENT_TEXT[m] || []) {
    if (k.endsWith(".*")) { for (const key of Object.keys(table)) if (key.startsWith(k.slice(0, -1))) out[key] = table[key]; }
    else out[k] = table[k];
  }
  return out;
}
