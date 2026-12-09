/* The edit button, for staff whose Connect role includes site.edit (netlify/lib/staff.mjs). site.js
 * loads this file only on a browser where someone has signed in; it asks the server who that is
 * and draws nothing for anyone else. Its words come from that answer too, so a visitor's page
 * carries none of them.
 *
 * Edit text marks every word on the page that can be changed. Choosing one opens a box with the
 * words, their permanent key, what the site shipped with, who changed them last, and under Earlier
 * versions every version saved, each of which Restore saves again as the newest. Saving keeps the
 * change and publishes it (netlify/lib/edits.mjs, published.mjs): the pages are drawn with it, every
 * cache in under 30 minutes, the page it is on at once.
 * Words not on the screen right now — a line shown only when something goes wrong, a label read
 * aloud — are under More words, as are the lines every page shares; its search finds keys too.
 * So are the values that are not words (a link, a photo from the library, a layout choice, a number,
 * a section switched on or off, its dates), each opened with a control of its kind; the server checks
 * each again (src/shared/edits.mjs, valueProblem).
 *
 * Finding a word on the page: the deepest element whose text is exactly that word, inside its own
 * block for a page's words, outside every block for the menus and footer. Words the page builds in
 * a way that does not match (a paragraph with a link inside it) are left to More words.
 * A library photo is found by its picture in its own block, and is outlined and opened like words.
 * A value is named by what it is and the section it sits in (nameOf), never by its key alone. The box
 * for words inside a link offers the link's address, and lists the section's other values.
 */

import { CLIENT_TYPES } from "./error-reference.mjs";

/* An error carries its reference after its words (shared/error-reference.mjs): the server
   reference from its answer, or the browser type alone when no answer came. */
const withReference = (words, r) => {
  const id = r?.body?.reference || (r?.status ? null : CLIENT_TYPES.network);
  return id ? `${words} ${t("error.reference", { id })}` : words;
};

let table = {};
const t = (key, vars = {}) => String(table[key] ?? "").replace(/\{\{(\w+)\}\}/g, (m, v) => (v in vars ? String(vars[v]) : m));

const SKIP = "script, style, template, svg, option, noscript, [data-edit-ui]";
const SHORT = 90;
/* The server rejects note anchor text over 80 characters (netlify/lib/notes.mjs), so anchor text is truncated to that limit, not the display limit. */
const ANCHOR_SHORT = 80;
const shortAnchor = (s) => (s.length > ANCHOR_SHORT ? `${s.slice(0, ANCHOR_SHORT - 1)}…` : s);

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
};
const norm = (s) => String(s).replace(/\s+/g, " ").trim();
const short = (s) => (s.length > SHORT ? `${s.slice(0, SHORT - 1)}…` : s);
const kindOf = (target) => target.split(":")[0];
const blockOf = (target) => (kindOf(target) === "page" ? target.split(":")[2].split("/")[0] : null);
const blockEl = (target) => (blockOf(target) ? document.querySelector(`[data-block="${blockOf(target)}"]`) : null);

/* The section a target sits in, by the section's own heading as the page shows it now. */
function sectionOf(target) {
  if (kindOf(target) === "site") return t("edit.value.site");
  const s = blockEl(target);
  const by = s?.getAttribute("aria-labelledby");
  const name = norm((by && document.getElementById(by)?.textContent) || s?.getAttribute("aria-label") || "");
  return name ? `“${short(name)}”` : t("edit.value.page");
}

/* A value that is not words, named by its field (an entry of a list by the list's) and its section. */
const FIELD = { media: "photo", photos: "photo" };
/* A value's field name alone (an entry of a list by the list's field). */
function fieldName(entry) {
  const path = entry.target.split("/");
  const last = /^\d+$/.test(path.at(-1)) ? path.at(-2) : path.at(-1);
  const field = FIELD[last] || last;
  return table[`edit.field.${field}`] ? t(`edit.field.${field}`) : t("edit.field.other");
}
function nameOf(entry) {
  if (!entry.kind) return entry.where || "";
  return t("edit.value.where", { what: fieldName(entry), section: sectionOf(entry.target) });
}

async function call(url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET", credentials: "same-origin",
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

let me = null;
let entries = null;           // target -> entry, from the server
let library = [];             // the photo library { id, alt, src }, for a photo value's picker (WF89-83)
const marks = new Map();      // target -> [elements showing it]
const templateBound = new Set(); // targets bound to a filled-in sentence's element (data-text-template)
const added = new Set();      // elements given a tabindex here, to take it away again
let editing = false;
let ui = null;
let opened = null;            // the entry the box is showing
let historyAsked = 0;         // the newest ask for Earlier versions; an older answer is dropped

/* ---------- finding words on the page ---------- */

function textIndex() {
  const index = new Map();
  for (const node of document.body.querySelectorAll("*")) {
    if (node.closest(SKIP)) continue;
    const words = norm(node.textContent);
    if (!words || words.length > 2100) continue;
    if ([...node.children].some((c) => norm(c.textContent) === words)) continue;
    if (!index.has(words)) index.set(words, []);
    index.get(words).push(node);
  }
  return index;
}

function fits(target, node) {
  const block = node.closest("[data-block]")?.getAttribute("data-block") || null;
  if (kindOf(target) === "page") return block === blockOf(target);
  if (kindOf(target) === "site") return block === null;
  return true;
}

function place() {
  const index = textIndex();
  const claimed = new Set();
  const twins = new Map();
  const scope = (e) => `${blockOf(e.target) ?? kindOf(e.target)}\n${norm(e.shown)}`;
  for (const e of entries.values()) twins.set(scope(e), (twins.get(scope(e)) || 0) + 1);
  marks.clear();
  for (const kind of ["page", "site", "text"]) {
    for (const e of entries.values()) {
      if (kindOf(e.target) !== kind || e.kind) continue;
      const found = (index.get(norm(e.shown)) || []).filter((n) => !claimed.has(n) && fits(e.target, n));
      // Two places in one block with the same words: one element each, in order.
      const take = twins.get(scope(e)) > 1 ? found.slice(0, 1) : found;
      for (const n of take) claimed.add(n);
      if (take.length) marks.set(e.target, take);
    }
  }
  // A library photo: its picture in its own block, one each, in order, for a photo shown twice.
  for (const e of entries.values()) {
    if (e.kind !== "media") continue;
    const s = blockEl(e.target);
    const img = s && [...s.querySelectorAll(`picture.media-${CSS.escape(e.current)} img`)].find((n) => !claimed.has(n));
    if (!img) continue;
    claimed.add(img);
    marks.set(e.target, [img]);
  }
  // A sentence filled in from a template names the template on its element
  // (data-text-template, src/shared/edits.mjs): its words on the page are the
  // template with its {{placeholders}} filled, so the word matching above can
  // never find it. Bind the element to the template's own entry, so clicking
  // the sentence edits the template and the filled-in values stay the page's.
  templateBound.clear();
  for (const n of document.querySelectorAll("[data-text-template]")) {
    if (n.closest(SKIP) || claimed.has(n)) continue;
    const target = `text:${n.getAttribute("data-text-template")}`;
    if (!entries.has(target)) continue;
    claimed.add(n);
    marks.set(target, [...(marks.get(target) || []), n]);
    templateBound.add(target);
  }
}

function show(node, words) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let first = true;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || n.parentElement.closest(SKIP)) continue;
    n.data = first ? words : "";
    first = false;
  }
}

/* ---------- edit mode ---------- */

/* Words name themselves; a photo is given its name while outlined, and its own back after. */
const named = new Map();      // element -> the aria-label it had, or null
function markAll(on) {
  for (const [target, nodes] of marks) for (const n of nodes) {
    if (on) {
      n.setAttribute("data-edit-target", target);
      if (n.tabIndex < 0 && !n.hasAttribute("tabindex")) { n.tabIndex = 0; added.add(n); }
      if (entries.get(target)?.kind && !named.has(n)) { named.set(n, n.getAttribute("aria-label")); n.setAttribute("aria-label", nameOf(entries.get(target))); }
    } else {
      n.removeAttribute("data-edit-target");
      if (added.has(n)) { n.removeAttribute("tabindex"); added.delete(n); }
      if (named.has(n)) { const was = named.get(n); if (was == null) n.removeAttribute("aria-label"); else n.setAttribute("aria-label", was); named.delete(n); }
    }
  }
}

let loadAnswer = null;
async function load() {
  const page = document.body.dataset.page;
  const r = await call(`/api/staff/edit/source?page=${encodeURIComponent(page)}`).catch(() => ({ status: 0, body: {} }));
  loadAnswer = r;
  if (r.status !== 200) return r.status;
  entries = new Map(r.body.entries.map((e) => [e.target, e]));
  library = Array.isArray(r.body.media) ? r.body.media : [];
  place();
  return 200;
}

async function enter() {
  if (!entries) {
    ui.toggle.disabled = true;
    const got = await load();
    ui.toggle.disabled = false;
    if (got === 401) { say(t("edit.error.ended"), " ", signInAgain(false)); return; }
    if (got !== 200) { say(withReference(t("edit.error.failed"), loadAnswer)); return; }
  }
  editing = true;
  document.documentElement.classList.add("is-editing");
  markAll(true);
  drawBar();
  say(t("edit.hint"));
}

function leave() {
  editing = false;
  document.documentElement.classList.remove("is-editing");
  markAll(false);
  ui.more.hidden = true;
  notesOff();
  drawBar();
  ui.toggle.focus();
}

/* A click on marked words, or Enter or Space on them — or on the link or button they sit in —
   opens the box instead of doing what the page would. While Notes mode is on, clicks are the
   notes' (noteClick, below), and this stands aside. */
function pick(e) {
  if (!editing || notesOn || e.target.closest?.("[data-edit-ui]")) return;
  if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
  const inside = e.type === "keydown" && e.target.matches?.("a, button, summary") ? e.target.querySelector("[data-edit-target]") : null;
  const node = e.target.closest?.("[data-edit-target]") || inside;
  if (!node) return;
  e.preventDefault();
  e.stopPropagation();
  open(entries.get(node.getAttribute("data-edit-target")), node);
}

/* ---------- the box ---------- */

const when = (at) => new Date(at).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });

/* The control for an entry: the words' box, or one that fits a value of its kind. Same id, so the label
   and the form read it the same way. */
/* A photo value's control (WF89-83): the photo now in place, shown at reading size, and the
   library behind the Choose a Photo button — the staff console's photo picker, in the edit
   box. The wrapper reads and writes like the input it replaces: `.value` is the photo's id.
   With no library in the answer, the plain text input below stands in, as before.
   The picker is its own view of the box (Q-1436): pictures only — a photo's description is
   its tile's name for a screen reader and its tooltip, said in words once, in the Now line —
   the photo in place ringed and tagged, and one Done back to the photo box. Picking a tile
   moves the ring; Done is what leaves, and the box's own Save still saves the pick. */
function photoControl(entry) {
  if (!library.length) return el("input", { id: "edit-d-v", type: "text", maxLength: 500, spellcheck: false });
  const pick = el("div", { className: "photo-pick", id: "edit-d-v", tabIndex: -1 });
  let current = entry.current || "";
  const img = el("img", { className: "photo-pick-img", alt: "", width: 192, height: 144 });
  const cap = el("p", { className: "photo-pick-cap" });
  const chosen = el("div", { className: "photo-pick-chosen" }, img, cap);
  const nowImg = el("img", { className: "photo-pick-now-img", alt: "", width: 48, height: 36 });
  const nowCap = el("span", { className: "photo-pick-now-cap" });
  const nowLine = el("p", { className: "photo-pick-now" }, el("strong", { textContent: t("edit.now") }), " ", nowImg, nowCap);
  const grid = el("div", { className: "photo-pick-grid" });
  grid.setAttribute("role", "radiogroup");
  grid.setAttribute("aria-label", t("edit.photo.choose"));
  const tiles = [];
  const draw = () => {
    const p = library.find((x) => x.id === current);
    img.hidden = !p;
    if (p) img.src = p.src;
    cap.textContent = p ? (p.alt || p.id) : current;
    nowImg.hidden = !p;
    if (p) nowImg.src = p.src;
    nowCap.textContent = p ? (p.alt || p.id) : current;
    for (const [id, tile] of tiles) { tile.classList.toggle("is-chosen", id === current); tile.setAttribute("aria-checked", String(id === current)); }
  };
  const pickerDone = el("button", { type: "button", className: "btn", textContent: t("edit.dialog.done") });
  const picker = el("div", { className: "photo-picker", hidden: true }, nowLine, grid,
    el("div", { className: "photo-picker-actions" }, pickerDone));
  const toggle = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.photo.choose") });
  toggle.setAttribute("aria-expanded", "false");
  const toggleRow = el("div", {}, toggle);
  const setPicker = (on) => {
    picker.hidden = !on;
    chosen.hidden = on;
    toggleRow.hidden = on;
    toggle.setAttribute("aria-expanded", String(on));
    const d = ui.dialog;
    if (d) {
      d.box.classList.toggle("edit-dialog--picker", on);
      d.heading.textContent = on ? t("edit.photo.choose") : t("edit.dialog.title");
      /* The picker is a view of the box, as Settings and Earlier Versions are:
         it shelves the box's own action row while it stands, so the picker's
         Done is the only Done showing, and closing restores the row from the
         field baseline showEntry recorded. The Choose a Photo button lives in
         that row; nothing needs it while the picker stands, and focus returns
         to it below only once the row is back. */
      d.actions.hidden = on ? true : d.fieldHidden.get(d.actions);
    }
    (on ? (tiles.find(([, tile]) => tile.classList.contains("is-chosen"))?.[1] || pickerDone) : toggle).focus();
  };
  toggle.addEventListener("click", () => setPicker(true));
  pickerDone.addEventListener("click", () => setPicker(false));
  for (const p of library) {
    const tile = el("button", { type: "button", className: "photo-tile" },
      el("img", { src: p.src, alt: "", width: 144, height: 108, loading: "lazy" }),
      el("span", { className: "photo-tile-now", textContent: t("edit.photo.now") }));
    tile.setAttribute("role", "radio");
    tile.setAttribute("aria-checked", "false");
    tile.setAttribute("aria-label", p.alt || p.id);
    tile.title = p.alt || p.id;
    tile.addEventListener("click", () => { current = p.id; draw(); });
    tiles.push([p.id, tile]);
    grid.append(tile);
  }
  pick.append(chosen, toggleRow, picker);
  Object.defineProperty(pick, "value", { get: () => current, set: (v) => { current = v || ""; draw(); } });
  /* The wrapper disables like the input it replaces: save() sets .disabled on
     the control while a save is in flight, and on a plain element that sets
     nothing — the picker's buttons would stay live and a pick made against a
     request already carrying the earlier photo would be discarded when the
     box closes on its answer. */
  Object.defineProperty(pick, "disabled", {
    get: () => toggle.disabled,
    set: (on) => { for (const b of [toggle, pickerDone, ...tiles.map(([, tile]) => tile)]) b.disabled = !!on; },
  });
  pick.replaceButton = toggle;
  draw();
  return pick;
}

function control(entry) {
  const id = "edit-d-v";
  const k = entry.kind;
  if (k === "media") return photoControl(entry);
  if (!k) return el("textarea", { id, rows: 4, maxLength: 2000 });
  if (k === "choice" || k === "icon" || k === "boolean") {
    const options = k === "boolean" ? [["true", t("edit.on")], ["false", t("edit.off")]] : (entry.options || [entry.current]).map((o) => [o, o]);
    return el("select", { id }, ...options.map(([v, label]) => el("option", { value: v, textContent: label })));
  }
  if (k === "date") return el("input", { id, type: "date" });
  if (k === "datetime") return el("input", { id, type: "datetime-local" });
  if (k === "number") return el("input", { id, type: "number", min: 0, max: 99, step: 1 });
  return el("input", { id, type: "text", inputMode: k === "link" ? "url" : "text", maxLength: 500, spellcheck: false });
}

/* The address of the link the chosen words are, or sit in: a link value of the same block whose
   address is the one the link has on the page. */
function linkOf(entry, from) {
  const a = !entry.kind && from?.closest?.("a[href]");
  if (!a) return null;
  return [...entries.values()].find((e) => e.kind === "link" && e.current === a.getAttribute("href") && kindOf(e.target) === kindOf(entry.target) && fits(e.target, a)) || null;
}

/* Whether the announcement strip is on, read from the same values the box lists for its section:
   the strip's switch and its dates, as saved now. The renderer applies this rule (registry.mjs,
   liveBlocks): switched on, and today in Chicago inside the dates, both included. The line is
   read-only — it adds no control; the switch and dates stay the section's values below. A strip
   may instead carry a start and end date and time (startsAt / endsAt); the times win where both
   stand, and now is taken in Chicago in the same written shape, so the comparison is the
   renderer's and not this browser's clock. */
const dayWords = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
const dayOf = (v) => dayWords.format(new Date(`${v}T00:00:00Z`));
const whenWords = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
const whenOf = (v) => whenWords.format(new Date(`${v}:00Z`));
function stripWords(entry) {
  const prefix = entry.target.slice(0, entry.target.indexOf("/") + 1);
  const saved = (name) => entries.get(prefix + name)?.current;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const timed = !!(saved("startsAt") || saved("endsAt"));
  const from = (timed ? saved("startsAt") : saved("startsOn")) || null;
  const until = (timed ? saved("endsAt") : saved("endsOn")) || null;
  const moment = timed ? `${today}T${parts.hour}:${parts.minute}` : today;
  const show = timed ? whenOf : dayOf;
  const why = saved("enabled") === "false" ? "off"
    : from && moment < from ? "early"
    : until && moment > until ? "ended" : "on";
  const head = why === "off" ? t("edit.strip.off")
    : why === "early" ? t("edit.strip.starts", { date: show(from) })
    : why === "ended" ? t("edit.strip.ended", { date: show(until) })
    : t("edit.strip.on");
  /* A head that already names one date (not started, or ended) is followed by the other date
     only; the rest are followed by the whole span. */
  const dates = why === "early" ? (until ? t("edit.strip.until", { date: show(until) }) : "")
    : why === "ended" ? (from ? t("edit.strip.from", { date: show(from) }) : "")
    : from && until ? t("edit.strip.dates", { from: show(from), to: show(until) })
    : from ? t("edit.strip.from", { date: show(from) })
    : until ? t("edit.strip.until", { date: show(until) }) : "";
  return [head, dates].filter(Boolean).join(" ");
}

/* The values of the section an entry is in, other than the entry itself. */
function sectionValues(entry) {
  if (kindOf(entry.target) === "text") return [];
  return [...entries.values()].filter((e) => e.kind && e.target !== entry.target && kindOf(e.target) === kindOf(entry.target) && blockOf(e.target) === blockOf(entry.target));
}

function pickButton(e, from) {
  const where = e.kind ? nameOf(e) : e.where || "";
  const b = el("button", { type: "button", className: "edit-pick" }, el("span", { textContent: short(e.current) }), where ? el("span", { className: "edit-pick-where", textContent: where }) : null);
  b.addEventListener("click", () => open(e, from || b));
  return b;
}

/* The section settings view (Q-1434): the box swaps its field for the section's
   values as quiet rows — the value's name, what it is set to now (a photo as its
   thumbnail), and a chevron. A row opens that value in the box, as the folded list
   did; Done closes the box. The field parts come back on every open(). */
function showSettings() {
  const d = ui.dialog;
  if (!opened) return;
  const rows = sectionValues(opened.entry).map((e) => {
    const pic = e.kind === "media" ? library.find((x) => x.id === e.current) : null;
    const val = e.kind === "media"
      ? (pic ? el("img", { className: "edit-set-thumb", src: pic.src, alt: "" }) : el("span", { className: "edit-set-val", textContent: short(e.current) }))
      : el("span", { className: "edit-set-val", textContent: e.kind === "boolean" ? (e.current === "true" ? t("edit.on") : t("edit.off")) : short(e.current) });
    const row = el("button", { type: "button", className: "edit-set-row" },
      el("span", { className: "edit-set-name", textContent: fieldName(e) }), val,
      el("span", { className: "edit-set-chev", textContent: "›", "aria-hidden": "true" }));
    row.addEventListener("click", () => { const back = opened?.from || row; open(e, back); });
    return row;
  });
  d.settingsRows.replaceChildren(...rows);
  d.box.classList.add("edit-dialog--settings");
  d.heading.textContent = t("edit.dialog.section");
  for (const n of d.fieldParts) n.hidden = true;
  d.settingsView.hidden = false;
  d.closeX.hidden = false;
  (rows[0] || d.settingsDone).focus();
}

/* The earlier versions view (Q-1435): the box swaps its field for the words' history —
   a Now line anchoring what the site says today, then each earlier wording with who
   saved it and when, and a small Restore pill. Restore saves through save(), as it did
   from the fold. Done closes the box; the field parts come back on every open(). */
function showVersions() {
  const d = ui.dialog;
  if (!opened) return;
  d.versionsOpen = true;
  d.nowWords.textContent = opened.entry.current;
  d.box.classList.add("edit-dialog--versions");
  d.heading.textContent = t("edit.history.title");
  for (const n of d.fieldParts) n.hidden = true;
  d.versionsView.hidden = false;
  d.closeX.hidden = false;
  versions();
  d.versionsDone.focus();
}

function showField() {
  const d = ui.dialog;
  d.versionsOpen = false;
  d.box.classList.remove("edit-dialog--settings");
  d.box.classList.remove("edit-dialog--versions");
  d.settingsView.hidden = true;
  d.versionsView.hidden = true;
  for (const n of d.fieldParts) n.hidden = d.fieldHidden.get(n);
  /* The picker view stands inside the field itself, so putting the field back
     does not close it: while it stands, its shelving of the action row stands
     too (the discard prompt's own buttons live in the status line, not the
     row, so the prompt is unaffected). */
  if (d.box.classList.contains("edit-dialog--picker")) d.actions.hidden = true;
}

function open(entry, from) {
  if (!entry) return;
  /* Switching targets with unsaved words in the box asks first (Q-1412): the
     discard guard stood only on Cancel and Escape, so the box's own pick
     buttons replaced the entry and silently threw the typed words away. The
     ask is the close guard's own — keep editing, or discard and switch. */
  if (opened && ui?.dialog.box.open && entry.target !== opened.entry.target && ui.dialog.value.value !== opened.initial) {
    const d = ui.dialog;
    const keep = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.keep") });
    const drop = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.yes") });
    keep.addEventListener("click", () => { d.status.textContent = ""; d.value.focus(); });
    drop.addEventListener("click", () => showEntry(entry, from));
    /* The prompt stands in the field view: from Section Settings or Earlier
       Versions every field part is hidden, so the field is restored first or
       the prompt and its buttons stay hidden and the editor is trapped. */
    showField();
    d.status.replaceChildren(t("edit.discard.ask"), " ", keep, " ", drop);
    keep.focus();
    return;
  }
  showEntry(entry, from);
}

function showEntry(entry, from) {
  opened = { entry, from, initial: entry.current };
  const d = ui.dialog;
  const fresh = control(entry);
  d.value.replaceWith(fresh);
  d.value = fresh;
  const where = nameOf(entry);
  d.where.textContent = where;
  d.where.hidden = !where;
  d.strip.textContent = entry.strip ? stripWords(entry) : "";
  d.strip.hidden = !entry.strip;
  d.linkTo = linkOf(entry, from);
  d.link.hidden = !d.linkTo;
  const others = sectionValues(entry);
  d.sectionBtn.hidden = !others.length;
  d.historyBtn.hidden = !!entry.kind;
  /* A box closed while its photo picker was up (Q-1436) reopens on the photo, under
     the box's own title: the picker view never carries into the next open. */
  d.box.classList.remove("edit-dialog--picker");
  d.heading.textContent = t("edit.dialog.title");
  d.key.replaceChildren(`${t("edit.key")} `, el("code", { textContent: entry.target }));
  d.value.value = entry.current;
  /* Unsaved changes are visible while typing: the status line names them whenever the box's
     words differ from the saved ones, and goes back to the waiting note (or blank) when they
     match again. Save and error states write the same line after this, as before. */
  fresh.addEventListener("input", () => {
    if (!opened || opened.entry !== entry) return;
    d.status.textContent = fresh.value !== opened.initial ? t("edit.unsaved") : (entry.waiting ? t("edit.waitingNote") : "");
  });
  d.original.textContent = t("edit.original", { words: entry.original });
  d.currentLine.hidden = true;
  d.currentLine.textContent = "";
  d.by.textContent = entry.by ? t("edit.lastBy", { name: entry.by, when: when(entry.at) }) : "";
  d.by.hidden = !entry.by;
  d.revert.hidden = entry.current === entry.original;
  d.status.textContent = entry.waiting ? t("edit.waitingNote") : "";
  d.save.disabled = d.revert.disabled = false;
  /* The minimal boxes (Q-1433 words, Q-1432 Option C photo): a words field is titled
     with the name of the place being edited and shelves the original line, the key
     line, the saved-by line, the section settings and Earlier Versions under More
     options, with Put Back the Original on the action row; a photo field is titled
     Photo and shelves the original line, Put Back the Original, the section
     settings, Earlier Versions and the saved-by line under More options, with
     Replace photo on the action row. Both take the round close instead of Cancel
     and one filled Done. Nothing is dropped, only re-shelved, and the save is the
     same save. Any other kind gets the box exactly as it was: the shelving is
     undone here on every open that is neither words nor a photo. */
  const words = !entry.kind;
  const photo = entry.kind === "media";
  const minimal = words || photo;
  d.box.classList.toggle("edit-dialog--minimal", words);
  d.box.classList.toggle("edit-dialog--photo", photo);
  d.heading.textContent = photo ? t("edit.dialog.photoTitle") : words ? (entry.where || t("edit.dialog.title")) : t("edit.dialog.title");
  d.closeX.hidden = !minimal;
  d.more.hidden = !minimal;
  d.more.open = false;
  d.cancel.hidden = minimal;
  d.label.hidden = minimal;
  d.key.hidden = photo;
  for (const b of d.actions.querySelectorAll(".photo-replace")) b.remove();
  if (words) {
    d.where.hidden = true;
    d.more.append(d.original, d.key, d.by, d.sectionBtn, d.historyBtn);
    d.save.textContent = t("edit.dialog.done");
  } else if (photo) {
    d.where.hidden = true;
    d.more.append(d.original, d.revert, d.sectionBtn, d.historyBtn, d.by);
    if (fresh.replaceButton) d.actions.insertBefore(fresh.replaceButton, d.save);
    d.save.textContent = t("edit.dialog.done");
  } else {
    d.form.insertBefore(d.original, d.currentLine);
    d.form.insertBefore(d.key, d.label);
    d.form.insertBefore(d.by, d.status);
    d.actions.insertBefore(d.revert, d.save);
    d.form.insertBefore(d.sectionBtn, d.more);
    d.form.insertBefore(d.historyBtn, d.more);
    d.save.textContent = t("edit.save");
  }
  historyAsked++;
  d.versions.replaceChildren();
  /* The status line, the action row and the original line take their baseline
     explicitly, as the other parts do above: a secondary view hides every
     field part, and a hidden state carried into the baseline would open the
     next field with its status and save controls hidden. */
  d.status.hidden = false;
  d.actions.hidden = false;
  d.original.hidden = false;
  /* The box always opens on its field: the settings (Q-1434) and versions (Q-1435) views are put away, and
     each field part's own hidden state — set above, line by line — is remembered so
     showSettings/showField can hide and restore the parts without re-deciding them. */
  d.fieldParts = [d.where, d.strip, d.key, d.label, d.value, d.original, d.currentLine, d.by, d.status, d.actions, d.sectionBtn, d.historyBtn, d.more];
  d.fieldHidden = new Map(d.fieldParts.map((n) => [n, n.hidden]));
  showField();
  if (!d.box.open) d.box.showModal();
  d.value.focus();
}

/* Other words saved here before, newest first (netlify/lib/edits.mjs, editHistory), asked for when
   Earlier versions is opened. The words in the box are not listed again, and words saved more than
   once are listed once, at their newest. Restore saves one again through save(), so it passes the
   same checks as typing it and becomes the newest. An answer for words the box has moved on from,
   or to an ask that a newer one replaced, is dropped. */
async function versions() {
  const d = ui.dialog;
  if (!opened || !d.versionsOpen) return;
  const mine = opened;
  const ask = ++historyAsked;
  d.versions.replaceChildren(el("p", { className: "edit-by", textContent: t("edit.history.loading") }));
  const r = await call(`/api/staff/edit/history?target=${encodeURIComponent(mine.entry.target)}`).catch(() => ({ status: 0, body: {} }));
  if (ask !== historyAsked || opened !== mine || !d.box.open || !d.versionsOpen) return;
  if (r.status === 401) { d.versions.replaceChildren(el("p", {}, t("edit.error.ended"), " ", signInAgain(true))); return; }
  if (r.status !== 200 || !Array.isArray(r.body.versions)) { d.versions.replaceChildren(el("p", { textContent: withReference(t("edit.history.failed"), r) })); return; }
  const seen = new Set([mine.entry.current]);
  const list = r.body.versions.filter((v) => !seen.has(v.value) && seen.add(v.value));
  if (!list.length) { d.versions.replaceChildren(el("p", { className: "edit-by", textContent: t("edit.history.none") })); return; }
  d.versions.replaceChildren(el("ol", { className: "edit-versions" }, ...list.map((v, i) => {
    const words = el("p", { id: `edit-v-${i}`, className: "edit-version-words", textContent: v.value });
    const by = el("p", { className: "edit-by", textContent: t("edit.history.by", { name: v.by, when: when(v.at) }) });
    const restore = el("button", { type: "button", className: "btn edit-restore", textContent: t("edit.restore") });
    restore.setAttribute("aria-describedby", words.id);
    restore.addEventListener("click", () => save(v.value));
    return el("li", {}, words, el("div", { className: "edit-version-foot" }, by, restore));
  })));
}

/* The box can be closed, and other words opened in it, while a save is still going. Its answer then
   changes the words on the page and says how it went on the bar, but leaves the box to the words
   now in it: it neither closes it nor writes into it. */
async function save(value) {
  const mine = opened;
  const { entry } = mine;
  const d = ui.dialog;
  /* A sentence bound to its template on the page keeps the template's
     {{placeholders}} (src/shared/edits.mjs): the page fills them in where the
     sentence shows, so a save that dropped one would strand the value it
     stands for. The typed words stay in the box and the status names the
     placeholder to put back. A revert names the original, which holds them
     all, so it passes. */
  if (templateBound.has(entry.target)) {
    const missing = [...String(entry.original || "").matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])
      .find((name) => !String(value).includes(`{{${name}}}`));
    if (missing) { d.status.textContent = t("edit.templateGuard", { name: `{{${missing}}}` }); return; }
  }
  /* The words control is disabled while the save is in flight: words typed against a
     request already carrying the earlier value would be discarded when the box closes
     on its answer. A switched entry replaces the control (showEntry), so the disable
     never carries into another opening. */
  d.save.disabled = d.revert.disabled = true;
  d.value.disabled = true;
  d.status.textContent = t("edit.saving");
  const r = await call("/api/staff/edit/save", { target: entry.target, expected: entry.current, value }).catch(() => ({ status: 0, body: {} }));
  const here = opened === mine && d.box.open;
  if (here) d.save.disabled = d.revert.disabled = false;
  if (here) d.value.disabled = false;
  if (r.status === 200 && r.body.ok) {
    const next = r.body.entry || { ...entry, current: value.trim() };
    entries.set(entry.target, next);
    /* A template-bound sentence shows the template with its values filled in,
       never the template itself, so its element is not redrawn here; the
       reload line below covers it. */
    if (!templateBound.has(entry.target)) for (const n of marks.get(entry.target) || []) show(n, next.current);
    me.waiting = r.body.waiting;
    if (here) { d.okClose = true; d.box.close(); }
    drawBar();
    /* A save whose publish failed says so, in the staff page's words, and names the remedy in
       the bar (WF89-21) — not the plain waiting line a slow cache gets. A save of a kind the
       page cannot redraw in place (a photo, a section on or off, an icon or a link) says the
       page here needs a reload, so the message and the page in front of the editor agree
       (WF89-89). */
    if (r.body.publishError) say(t("edit.savedFailed"));
    else if (r.body.purgeError) say(t("edit.savedStale"));
    else if (r.body.searchIndexError) say(t("edit.savedSearch"));
    else if (next.waiting) say(t("edit.savedWaiting"));
    else if (["media", "boolean", "icon", "link", "video"].includes(entry.kind) || templateBound.has(entry.target)) say(t("edit.savedReload"));
    else say(t("edit.saved"));
    return;
  }
  if (r.status === 409 && typeof r.body.current === "string") entries.set(entry.target, { ...entry, current: r.body.current });
  if (!here) {
    if (r.status === 401) say(t("edit.error.ended"), " ", signInAgain(false));
    else say(withReference(t("edit.error.failed"), r));
    return;
  }
  if (r.status === 409 && typeof r.body.current === "string") {
    /* The editor's own words stay in the box (WF89-22); the words now on the site are shown
       under it, the way the box shows the original, so the two can be compared before saving
       again. Saving again names the new current words as what it started from. */
    opened.entry = entries.get(entry.target);
    opened.initial = r.body.current;
    d.currentLine.textContent = t("edit.currentNow", { words: r.body.current });
    d.currentLine.hidden = false;
    d.status.textContent = withReference(t("edit.conflict"), r);
    versions();
    return;
  }
  if (r.status === 401) { d.status.replaceChildren(t("edit.error.signedOut"), " ", signInAgain(true)); return; }
  const why = String(r.body.error || "").split(".")[1] || "";
  d.status.textContent = withReference((why && t(`edit.error.${why}`)) || t("edit.error.failed"), r);
}

/* ---------- more words ---------- */

/* The panel's rows are built once per set of entries and kept in the list:
   the filter runs on every keystroke, and rebuilding every row — naming each
   kind entry from the page as it goes, then re-attaching the matched rows —
   made typing in the box stall on a site-sized list. A keystroke now only
   works out which rows show and hides the rest. A save replaces an entry's
   object, which is what retires its row's words and button; a fresh load
   replaces the entries whole, which is what rebuilds the panel. */
let moreDom = null;   // { entriesRef, rows: Map<target, {entry, text, li}>, here: {h, ul}, site: {h, ul}, none }
function moreText(e) {
  return `${e.current} ${e.kind ? nameOf(e) : e.where || ""} ${e.target}`.toLowerCase();
}
function moreBuild() {
  const group = (id, title) => ({ h: el("h3", { id, textContent: title }), ul: el("ul", {}) });
  const here = group("edit-more-here", t("edit.more.here"));
  const site = group("edit-more-site", t("edit.more.site"));
  const none = el("p", { textContent: t("edit.more.none") });
  const rows = new Map();
  for (const e of entries.values()) {
    const li = el("li", {}, pickButton(e));
    rows.set(e.target, { entry: e, text: moreText(e), li });
    (kindOf(e.target) === "page" ? here.ul : site.ul).append(li);
  }
  ui.moreList.replaceChildren(here.h, here.ul, site.h, site.ul, none);
  moreDom = { entriesRef: entries, rows, here, site, none };
}

function moreList() {
  if (!moreDom || moreDom.entriesRef !== entries || moreDom.rows.size !== entries.size) moreBuild();
  const filter = norm(ui.find.value).toLowerCase();
  let hereN = 0, siteN = 0;
  for (const e of entries.values()) {
    const row = moreDom.rows.get(e.target);
    if (row.entry !== e) { row.entry = e; row.text = moreText(e); row.li.replaceChildren(pickButton(e)); }
    const show = !(kindOf(e.target) !== "text" && marks.has(e.target)) && (!filter || row.text.includes(filter));
    /* A row's hidden state is written only when it changes: on a long list the
       writes themselves, keystroke after keystroke, were the remaining stall. */
    if (row.shown !== show) { row.shown = show; row.li.hidden = !show; }
    if (show) { if (kindOf(e.target) === "page") hereN++; else siteN++; }
  }
  moreDom.here.h.hidden = moreDom.here.ul.hidden = !hereN;
  moreDom.site.h.hidden = moreDom.site.ul.hidden = !siteN;
  moreDom.none.hidden = !!(hereN || siteN);
}

/* The pencil the render side draws (src/render/icons.mjs), built here as nodes: the edit
   button is a circle carrying this alone, as Connect's is. */
function pencil() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("data-i", "pencil");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const d of ["M15.5 4.5l4 4L9 19l-5 1 1-5z", "M13.5 6.5l4 4"]) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

/* The copy icon the render side draws (src/render/icons.mjs), built here as nodes, the way
   pencil() above is: two overlapping pages. */
function copyIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("data-i", "copy");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const rect = document.createElementNS(NS, "rect");
  for (const [k, v] of Object.entries({ x: "9", y: "9", width: "11.5", height: "11.5", rx: "1.5" })) rect.setAttribute(k, v);
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", "M15.5 9V5.5a1 1 0 0 0-1-1h-10a1 1 0 0 0 1 1v10a1 1 0 0 0 1 1H9");
  svg.append(rect, p);
  return svg;
}

/* The swap arrows on Replace photo in the photo box (Q-1432), built here as nodes the way
   pencil() above is: two arrows passing each other, for trading the photo in place for
   another from the library. */
function swapIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("data-i", "swap");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const d of ["M4 7h12.5", "M13.5 3.8L16.7 7L13.5 10.2", "M20 17H7.5", "M10.5 13.8L7.3 17L10.5 20.2"]) {
    const pa = document.createElementNS(NS, "path");
    pa.setAttribute("d", d);
    svg.append(pa);
  }
  return svg;
}

/* The cross in the minimal boxes' round close (Q-1432/Q-1433), built here as nodes the way
   pencil() above is. */
function xIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("data-i", "x");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", "M6 6l12 12M18 6L6 18");
  svg.append(p);
  return svg;
}

/* ---------- notes mode ---------- */

/* Notes mode is a mode of this edit tool, nothing more: while it is on, a click anywhere pins a
 * note to what was clicked, and the notes live server-side (netlify/lib/notes.mjs) where every
 * editor sees them. They are never part of a page: the pin layer is this tool's own, drawn only
 * for someone who may edit, and leaving edit mode turns the mode off. A note carries a
 * fingerprint of what it was pinned to. A note is cleared only when an editor marks it
 * cleared in its box: a change to what it was pinned to never clears it, because a change
 * is not proof the note was acted on. The one exception is a note whose pinned item is not
 * on its page any more: the item it was about is gone, so the note closes itself when its
 * page is checked, and stands in the cleared list like any other cleared note, counted here
 * until the list is opened or the notes are copied. A cleared note is not deleted: it stays
 * in the document as the record that it was there. */

let notesOn = false;
let notesDoc = null;          // { version, notes } as the server last answered, or null
let notesCopied = {};         // this editor's copied marker, as the server last answered: { noteId: hash of the note's words }
let clearedUnseen = 0;        // notes this visit's checks have cleared, not yet seen in the list or a copy
let noteOpened = null;        // { note } for a saved note, { draft, pin } for one not yet saved
let pinLayer = null;

const here = () => location.pathname;
/* The staff page, by its exact route segment: the one page whose DOM is staff-only. */
const onStaffPage = () => here() === "/staff" || here().startsWith("/staff/");
const openNotes = () => (notesDoc ? notesDoc.notes.filter((n) => n.state === "open") : []);

/* A short hash of a note's words. A note carries no updated-at, and an edit to its words
   keeps its createdAt, so the copied marker compares the words themselves. FNV-1a: small,
   and the same answer on every load. */
function textHash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/* New to this editor: an open note by someone else that the last copy did not carry in
   these words — its id is absent from the marker, or its words have changed since. An
   editor's own notes never count, and neither do cleared ones. */
/* Whose note it is is judged by the stable identity when the note carries
   one (Q-3306); a note stored before authorId existed falls back to the
   display name, as before. */
const isMine = (note) => (note.authorId ? note.authorId === (me?.sub || "") : note.author === (me?.name || ""));
const isNewNote = (note) => note.state === "open" && !isMine(note) && notesCopied[note.id] !== textHash(note.text);
const newNotes = () => openNotes().filter(isNewNote);

/* A note's number: open notes grouped by page, pages in the order they were first noted, notes
   in the order they were made, numbered through — the order Copy notes prints, so a pin's
   number is its number in the copied list. */
function noteNumbers(list = openNotes()) {
  const pages = [];
  for (const n of list) if (!pages.includes(n.page.route)) pages.push(n.page.route);
  const map = new Map();
  let i = 0;
  for (const route of pages) for (const n of list.filter((x) => x.page.route === route)) map.set(n.id, ++i);
  return map;
}

/* The elements a note could be pinned to on this page: its edit target's marked elements first,
   then whatever its selector finds. Resolution is scoped to the note's own page and never runs
   on the staff page (DS-32): a selector resolved against staff-only DOM - or against the
   editor's own UI - would let checkNotes persist a shared cleared state that reports back
   whether privileged elements exist and what they hold, to every editor who can read the
   notes document. A note the server already holds for the staff page therefore finds no
   candidates anywhere, and is never cleared by a check. */
function candidatesOf(note) {
  const out = [];
  if (note.page.route !== here() || onStaffPage()) return out;
  if (note.anchor.kind === "edit-target" && marks.has(note.anchor.id)) out.push(...marks.get(note.anchor.id).filter((n) => n.isConnected));
  if (note.selector) {
    try { const n = document.querySelector(note.selector); if (n && !n.closest("[data-edit-ui]") && !out.includes(n)) out.push(n); } catch { /* a selector the page no longer matches is no candidate */ }
  }
  return out;
}

const resolveAnchor = (note) => candidatesOf(note)[0] || null;

/* Open notes that belong to this page but are not on it any more. */
const missingHere = () => openNotes().filter((n) => n.page.route === here() && !candidatesOf(n).length);

/* The way back to an element: a path of tags and classes from the nearest ancestor with an id,
   with a position among its same-tag siblings where the tag alone is not enough. */
function selectorOf(elm) {
  /* The body itself is named, not left selector-less: an empty selector is
     one the server accepts but no lookup can resolve, so the note would be
     marked cleared at the next check as though its item had vanished. */
  if (elm === document.body) return "body";
  const parts = [];
  let n = elm;
  while (n && n !== document.body && parts.length < 8) {
    if (n.id) { parts.unshift(`#${CSS.escape(n.id)}`); break; }
    let seg = n.tagName.toLowerCase();
    const cls = [...n.classList].filter((c) => !c.startsWith("note-")).slice(0, 2);
    if (cls.length) seg += `.${cls.map((c) => CSS.escape(c)).join(".")}`;
    const parent = n.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === n.tagName);
      if (same.length > 1) seg += `:nth-of-type(${same.indexOf(n) + 1})`;
    }
    parts.unshift(seg);
    n = parent;
  }
  return parts.join(" > ");
}

/* What a note is pinned to, in words: its text; every link destination in it, in order; every
   photo's source and alt text, in order; and its own styling — its class and inline style, and
   the computed style a stylesheet change would move. A fix that changes only the styling, a
 * link's destination or a photo therefore changes the fingerprint, as one that changes the
   words does. Without a digest to take (no crypto.subtle), the fingerprint is empty. The
   fingerprint is kept as the note's record of what it was pinned to; clearing a note is an
   editor's act, never a fingerprint's. */
/* The computed styles a fingerprint reads. Padding and margins are not among
   them (Q-1411): they move with the viewport, so a resize would change the
   fingerprint of a note whose element never changed, and the check would mark
   the note cleared for nothing but a narrower window. The styles the site's
   own accessibility settings move are not among them either (Q-2543): the
   text-size, spacing and theme settings restyle every element on the page,
   so a reader's own setting would otherwise clear notes pinned to elements
   nobody changed. */
const FP_STYLES = ["font-family", "font-weight", "font-style", "text-decoration-line", "text-align", "display", "visibility", "opacity",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style"];
/* The fingerprint format's version (Q-3110): every fingerprint a note is
   pinned with carries it as an "fp<n>:" marker, so the format a stored
   fingerprint was written under is known from the fingerprint itself. Any
   change to what a fingerprint reads — FP_STYLES above, or the parts
   fingerprintOf joins — bumps this version in the same change. A stored
   fingerprint whose marker names an older version (or a bare hash written
   before the marker existed, which reads as version 0) was computed under
   different inputs, so it can never be compared against a fingerprint
   computed now: such a note is not checkable by fingerprint and stays open
   until it can be checked safely — an FP_STYLES change alone therefore
   never clears a note pinned to an element that did not change. */
const FP_VERSION = 1;
const versionedFingerprint = (hash) => (hash ? `fp${FP_VERSION}:${hash}` : "");
const fingerprintVersion = (fp) => { const m = /^fp(\d+):/.exec(typeof fp === "string" ? fp : ""); return m ? Number(m[1]) : 0; };
const fingerprintCheckable = (fp) => fingerprintVersion(fp) === FP_VERSION;
async function fingerprintOf(elm) {
  if (!crypto?.subtle) return "";
  const links = [...(elm.matches?.("a[href]") ? [elm] : []), ...elm.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") || "");
  const imgs = [...(elm.matches?.("img") ? [elm] : []), ...elm.querySelectorAll("img")].map((i) => `${i.getAttribute("src") || ""}|${i.getAttribute("alt") || ""}`);
  const cs = getComputedStyle(elm);
  const parts = [
    `text:${norm(elm.textContent || "")}`,
    `href:${links.join("\n")}`,
    `img:${imgs.join("\n")}`,
    `class:${elm.getAttribute("class") || ""}`,
    `style:${elm.getAttribute("style") || ""}`,
    `computed:${FP_STYLES.map((p) => cs.getPropertyValue(p)).join("|")}`,
  ].join("\n");
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts));
  return versionedFingerprint([...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16));
}

async function loadNotes() {
  const r = await call("/api/staff/notes").catch(() => ({ status: 0, body: {} }));
  if (r.status === 401) { say(t("edit.error.ended"), " ", signInAgain(false)); return false; }
  if (r.status !== 200 || !r.body.ok) { say(withReference(t("edit.error.failed"), r)); return false; }
  notesDoc = { version: r.body.version, notes: r.body.notes };
  notesCopied = r.body.copied && typeof r.body.copied === "object" ? r.body.copied : {};
  return true;
}

/* A write the server refused as stale is retried once against the document as it now stands;
   the second refusal is the editor's to see. Returns the call's answer. A save to an existing
   note is never retried that way: the server checks only the whole-document version, so
   rebasing the edit onto the reloaded document would silently overwrite a concurrent change
   to that same note. A removal and a clear-all are never retried either: each acts on the
   document as the editor saw it — one note's current words, or every note there is — so
   resubmitting either against a reloaded document could remove words the editor never saw.
   Their 409 stands as a conflict for the editor to see; the local document is still
   refreshed, so the pins and list show the document as it now stands. */
async function notesWrite(url, body) {
  let r = await call(url, { ...body, version: notesDoc.version }).catch(() => ({ status: 0, body: {} }));
  const existingNoteSave = url === "/api/staff/notes/save" && body.id != null;
  const noRetry = existingNoteSave || url === "/api/staff/notes/remove" || url === "/api/staff/notes/clear";
  if (r.status === 409 && noRetry) { await loadNotes(); return r; }
  if (r.status === 409 && await loadNotes()) r = await call(url, { ...body, version: notesDoc.version }).catch(() => ({ status: 0, body: {} }));
  if (r.status === 200 && r.body.ok) notesDoc = { version: r.body.version, notes: r.body.notes };
  return r;
}

/* On entering the mode: every open note on this page is checked for the item it was pinned
   to. One whose item is not on the page any more — the item was deleted — is marked cleared
   on the server: it closes itself, and stands in the cleared list as the record that it was
   there. Every other note is left exactly as it stands, however much its item has changed:
   only an editor marking it cleared in its box clears it. The staff page is never checked:
   its notes' candidates are unresolvable by design (DS-32), so a check there would close
   every one of them on no evidence. */
async function checkNotes() {
  if (onStaffPage()) return;
  const ids = openNotes().filter((n) => n.page.route === here()).map((n) => n.id);
  for (const id of ids) {
    const note = notesDoc.notes.find((n) => n.id === id && n.state === "open");
    if (!note) continue;
    if (candidatesOf(note).length) continue;
    const r = await notesWrite("/api/staff/notes/save", { id: note.id, state: "cleared" });
    if (r.status === 200) clearedUnseen++;
  }
}

async function toggleNotes() {
  if (notesOn) { notesOff(); drawBar(); return; }
  if (!await loadNotes()) return;
  /* Editing may have ended while the notes loaded (Q-1412): the activation
     does not land on a session that is over. */
  if (!editing) return;
  notesOn = true;
  drawPins();
  drawBar();
  await checkNotes();
  if (!editing) return;
  drawPins();
  drawBar();
}

function notesOff() {
  notesOn = false;
  if (pinLayer) pinLayer.replaceChildren();
  if (ui) { ui.noteList.hidden = true; if (ui.noteDialog.box.open) ui.noteDialog.box.close(); }
}

/* ---------- pins ---------- */

function placePin(pin, elm, pos) {
  const r = elm.getBoundingClientRect();
  pin.style.left = `${window.scrollX + r.left + pos.dx * r.width}px`;
  pin.style.top = `${window.scrollY + r.top + pos.dy * r.height}px`;
}

/* Two pins pinned near each other land on top of one another: a pin is a 28px disc seated where
   its click fell, and nothing in the stored position keeps two discs apart. After every
   placement this walks the page's pins in reading order and moves any pin that would touch an
   earlier one straight down, a step at a time, until it is clear — or up, when the foot of the
   window is in the way. Only the drawing moves: the stored position still names the same point
   of the same element, the number still matches the list, and the pin still opens its own note.
   The same pass SPILL's editor runs (its 26px disc steps 30; this 28px disc steps 32). */
const PIN_STEP = 32;   // a disc's 28px plus a 4px gap
function separatePins() {
  if (!pinLayer) return;
  const pins = [...pinLayer.querySelectorAll(".note-pin")];
  pins.sort((a, b) => (parseFloat(a.style.top) - parseFloat(b.style.top)) || (parseFloat(a.style.left) - parseFloat(b.style.left)));
  const placed = [];
  for (const pin of pins) {
    const x = parseFloat(pin.style.left);
    let y = parseFloat(pin.style.top);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const touches = (cy) => placed.some((p) => Math.abs(p.x - x) < PIN_STEP && Math.abs(p.y - cy) < PIN_STEP);
    if (touches(y)) {
      let moved = y;
      for (let i = 0; i < 8 && touches(moved); i++) moved += PIN_STEP;
      if (touches(moved) || moved + 14 > window.scrollY + window.innerHeight) {
        moved = y;
        for (let i = 0; i < 8 && touches(moved); i++) moved -= PIN_STEP;
        moved = Math.max(window.scrollY + 14, moved);
      }
      pin.style.top = `${moved}px`;
      y = moved;
    }
    placed.push({ x, y });
  }
}

function drawPins() {
  if (!pinLayer) return;
  pinLayer.replaceChildren();
  if (!notesOn || !notesDoc) return;
  const numbers = noteNumbers();
  for (const note of openNotes().filter((n) => n.page.route === here())) {
    const elm = resolveAnchor(note);
    if (!elm) continue;
    const pin = el("button", { type: "button", className: "note-pin", textContent: String(numbers.get(note.id) || "") });
    pin.setAttribute("aria-label", t("edit.notes.title", { n: numbers.get(note.id) || "" }));
    pin.dataset.noteId = note.id;
    pin.style.zIndex = String(numbers.get(note.id) || "");
    pin.addEventListener("click", (e) => { e.stopPropagation(); openNote({ note }, pin); });
    pinLayer.append(pin);
    placePin(pin, elm, note.pos);
  }
  separatePins();
}

/* Pins sit on their elements, so they are placed again whenever the page moves under them. */
/* Pins are placed again at most once a frame, however many scroll or resize
   events land inside it: the placement reads every pin's element afresh, and
   an unthrottled pass per event made scrolling with notes on stutter. The end
   state is the same — every pin seated on its element, then separated. */
let pinsQueued = false;
function placePins() {
  if (pinsQueued) return;
  pinsQueued = true;
  requestAnimationFrame(() => { pinsQueued = false; placePinsNow(); });
}

function placePinsNow() {
  if (!notesOn || !notesDoc || !pinLayer) return;
  for (const pin of [...pinLayer.children]) {
    if (!pin.dataset.noteId) continue;
    const note = notesDoc.notes.find((n) => n.id === pin.dataset.noteId);
    const elm = note && resolveAnchor(note);
    if (elm) placePin(pin, elm, note.pos);
  }
  separatePins();
}

/* A click while the mode is on pins a note where it fell, before the page or the word editor can
   take it. The Safety Exit is never taken: it leaves the page, notes or not. */
async function noteClick(e) {
  if (!notesOn || !editing || e.target.closest?.("[data-edit-ui]") || e.target.closest?.("[data-safety-exit]")) return;
  e.preventDefault();
  e.stopPropagation();
  const marked = e.target.closest?.("[data-edit-target]");
  const elm = marked || e.target;
  if (!(elm instanceof Element)) return;
  const r = elm.getBoundingClientRect();
  const pos = { dx: r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0, dy: r.height ? Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) : 0 };
  const draft = {
    page: { name: pageName(), route: here() },
    anchor: { kind: marked ? "edit-target" : "selector", id: marked ? marked.getAttribute("data-edit-target") : "", text: shortAnchor(norm(elm.textContent || "")) },
    selector: selectorOf(elm),
    pos,
    fingerprint: await fingerprintOf(elm),
  };
  /* The mode is rechecked after the wait: if Notes were turned off or edit
     mode left while the fingerprint was worked out, notesOff() has already
     cleared the pins and the dialog, and this click must not add either back. */
  if (!notesOn || !editing) return;
  const pin = el("button", { type: "button", className: "note-pin", textContent: String(prospectiveNumber(draft)) });
  pin.style.zIndex = String(prospectiveNumber(draft));
  pinLayer.append(pin);
  placePin(pin, elm, pos);
  separatePins();
  openNote({ draft, pin }, pin);
}

/* The page's name for a note and the copied list: its title, without the site's name after it. */
function pageName() {
  const title = document.title.split("—")[0].trim();
  return title || here();
}

/* The number a note being made will carry, from the list as it will stand with it in. */
function prospectiveNumber(draft) {
  const ghost = { id: "draft", page: draft.page, state: "open" };
  return noteNumbers([...openNotes(), ghost]).get("draft") || "";
}

/* ---------- the note box ---------- */

function openNote(opening, from) {
  noteOpened = { ...opening, from, initial: opening.note ? opening.note.text : "" };
  const d = ui.noteDialog;
  const note = opening.note;
  const numbers = noteNumbers();
  const n = note ? numbers.get(note.id) : prospectiveNumber(opening.draft);
  d.heading.textContent = t("edit.notes.title", { n: n || "" }).trim();
  d.value.setAttribute("aria-label", d.heading.textContent);
  d.where.textContent = `${t("edit.notes.on")} ${note ? note.anchor.text : opening.draft.anchor.text}`;
  d.value.value = note ? note.text : "";
  d.status.textContent = "";
  d.save.disabled = false;
  d.value.disabled = false;
  d.remove.hidden = !note;
  d.resolve.hidden = !note || note.state !== "open";
  d.resolve.disabled = false;
  if (!d.box.open) d.box.showModal();
  d.value.focus();
}

async function saveNote() {
  const mine = noteOpened;
  if (!mine) return;
  const d = ui.noteDialog;
  const text = d.value.value.trim();
  if (!text) { d.status.textContent = t("edit.error.empty"); return; }
  /* The note's words are disabled while the save is in flight, as the words dialog's
     are: text typed against a request already carrying the earlier words would be
     discarded when the box closes on its answer. */
  d.save.disabled = true;
  d.value.disabled = true;
  d.status.textContent = t("edit.saving");
  const body = mine.draft
    ? { page: mine.draft.page, anchor: mine.draft.anchor, selector: mine.draft.selector, pos: mine.draft.pos, fingerprint: mine.draft.fingerprint, text }
    : { id: mine.note.id, text };
  const r = await notesWrite("/api/staff/notes/save", body);
  /* A late answer acts only on the opening that asked for it (Q-1411): the
     dialog may have been closed and reopened for another note meanwhile, and
     this answer must neither close it nor write into it — the guard save()
     and versions() already keep for the words dialog. */
  if (noteOpened !== mine) {
    /* The write still landed (Q-2549): notesWrite has already replaced
       notesDoc, so the pins and the bar are redrawn from it even though
       this answer no longer owns the dialog. */
    if (r.status === 200 && r.body.ok) { drawPins(); drawBar(); }
    return;
  }
  if (r.status === 200 && r.body.ok) {
    if (mine.pin) mine.pin.remove();
    noteOpened = null;
    d.okClose = true;
    d.box.close();
    drawPins();
    drawBar();
    return;
  }
  d.save.disabled = false;
  d.value.disabled = false;
  if (r.status === 409 && mine.note) {
    /* The save was refused as stale, and notesWrite has already reloaded the
       document: the box is refilled with the note as it now stands and the
       opening is rebased onto it. A second Save press then sends the words
       on screen — it can never carry the stale draft over a change the
       editor has not seen, which the bare version advance would have let
       it do. */
    const now = (notesDoc.notes || []).find((n) => n.id === mine.note.id);
    if (now) {
      mine.note = now;
      mine.initial = now.text;
      d.value.value = now.text;
      d.status.textContent = t("edit.notes.conflict");
      return;
    }
  }
  if (r.status === 401) { d.status.replaceChildren(t("edit.error.signedOut"), " ", signInAgain(true)); return; }
  d.status.textContent = r.body?.ref ? `${t("edit.error.failed")} ${t("edit.error.reference", { ref: r.body.ref })}` : t("edit.error.failed");}

async function removeNote() {
  const mine = noteOpened;
  if (!mine?.note) return;
  const d = ui.noteDialog;
  d.save.disabled = true;
  const r = await notesWrite("/api/staff/notes/remove", { id: mine.note.id });
  if (noteOpened !== mine) {
    /* The remove still landed (Q-2549): notesWrite has already replaced
       notesDoc, so the pins and the bar are redrawn from it even though
       this answer no longer owns the dialog. */
    if (r.status === 200 && r.body.ok) { drawPins(); drawBar(); }
    return;
  }
  if (r.status === 200 && r.body.ok) {
    noteOpened = null;
    d.okClose = true;
    d.box.close();
    drawPins();
    drawBar();
    return;
  }
  d.save.disabled = false;
  d.status.textContent = r.status === 401 ? t("edit.error.ended") : withReference(t("edit.error.failed"), r);
}

/* The deliberate resolution: an editor who has made the fix a note asked for marks the
   note cleared. This is the only way a note whose item still stands is cleared — no
   check clears it, however much the item has changed. The note stays in the document
   as a cleared note: the record that it was there and was acted on. */
async function resolveNote() {
  const mine = noteOpened;
  if (!mine?.note) return;
  const d = ui.noteDialog;
  d.resolve.disabled = true;
  const r = await notesWrite("/api/staff/notes/save", { id: mine.note.id, state: "cleared" });
  if (noteOpened !== mine) {
    /* The resolve still landed (Q-2549): notesWrite has already replaced
       notesDoc, so the pins and the bar are redrawn from it even though
       this answer no longer owns the dialog. */
    if (r.status === 200 && r.body.ok) { drawPins(); drawBar(); }
    return;
  }
  if (r.status === 200 && r.body.ok) {
    noteOpened = null;
    d.okClose = true;
    d.box.close();
    drawPins();
    drawBar();
    return;
  }
  d.resolve.disabled = false;
  d.status.textContent = r.status === 401 ? t("edit.error.ended") : t("edit.error.failed");
}

/* ---------- the notes list and Copy notes ---------- */

function noteItem(note, n) {
  const label = n ? t("edit.notes.title", { n }) : short(note.anchor.text);
  const kids = [el("span", { textContent: label })];
  if (isNewNote(note)) kids.push(el("span", { className: "edit-note-new", textContent: t("edit.notes.new") }));
  kids.push(el("span", { className: "edit-pick-where", textContent: short(note.text) }));
  const b = el("button", { type: "button", className: "edit-pick" }, ...kids);
  b.addEventListener("click", () => {
    ui.noteList.hidden = true;
    drawBar();
    const elm = note.page.route === here() ? resolveAnchor(note) : null;
    if (elm) elm.scrollIntoView({ block: "center" });
    openNote({ note }, b);
  });
  return b;
}

function notesList() {
  const numbers = noteNumbers();
  const missing = missingHere();
  const groups = [];
  const pages = [];
  for (const n of openNotes()) if (!pages.includes(n.page.route)) pages.push(n.page.route);
  for (const route of pages) {
    const list = openNotes().filter((n) => n.page.route === route && !missing.includes(n));
    if (list.length) groups.push([list[0].page.name, list.map((n) => noteItem(n, numbers.get(n.id)))]);
  }
  const cleared = notesDoc.notes.filter((n) => n.state === "cleared");
  if (cleared.length) groups.push([t("edit.notes.cleared", { n: cleared.length }), cleared.map((n) => noteItem(n, null))]);
  if (missing.length) groups.push([t("edit.notes.notOnPage"), missing.map((n) => noteItem(n, numbers.get(n.id)))]);
  ui.noteListGroups.replaceChildren(...groups.flatMap(([title, items]) => [el("h3", { textContent: title }), el("ul", { className: "edit-more-list" }, ...items.map((b) => el("li", {}, b)))]));
  ui.clearAll.textContent = t("edit.notes.clearAll");
  delete ui.clearAll.dataset.armed;
}

async function clearAllNotes() {
  const b = ui.clearAll;
  if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = t("edit.notes.clearAll.armed"); return; }
  const r = await notesWrite("/api/staff/notes/clear", { scope: "all" });
  if (r.status === 200 && r.body.ok) { clearedUnseen = 0; notesList(); drawPins(); drawBar(); }
  /* A conflict is not retried (notesWrite): the list is redrawn from the refreshed
     document, so the editor sees the notes as they now stand and can choose again. */
  else if (r.status === 409) { notesList(); drawPins(); drawBar(); }
}

/* What was pinned, in words an agent can act on without seeing the page. Off this page, or with
   the element gone, the words are the text itself. */
function positionOf(note) {
  const elm = note.page.route === here() ? resolveAnchor(note) : null;
  let what = "text";
  if (elm) {
    const tag = elm.tagName.toLowerCase();
    if (tag === "h1") what = "pageHeading";
    else if (/^h[2-6]$/.test(tag)) what = "heading";
    else if (tag === "a") what = "link";
    else if (tag === "button" || elm.getAttribute("role") === "button") what = "button";
    else if (tag === "img" || tag === "picture") what = "photo";
    else if (tag === "ul" || tag === "ol") what = "list";
    else if (tag === "p") what = "paragraph";
  }
  const v = note.pos.dy < 1 / 3 ? t("edit.notes.pos.upper") : note.pos.dy > 2 / 3 ? t("edit.notes.pos.lower") : "";
  const h = note.pos.dx < 1 / 3 ? t("edit.notes.pos.left") : note.pos.dx > 2 / 3 ? t("edit.notes.pos.right") : "";
  const where = [v, h].filter(Boolean).join(" ") || t("edit.notes.pos.centre");
  const WHAT = { pageHeading: () => t("edit.notes.what.pageHeading"), heading: () => t("edit.notes.what.heading"), link: () => t("edit.notes.what.link"), button: () => t("edit.notes.what.button"), photo: () => t("edit.notes.what.photo"), list: () => t("edit.notes.what.list"), paragraph: () => t("edit.notes.what.paragraph"), text: () => t("edit.notes.what.text") };
  return t("edit.notes.position", { what: WHAT[what](), where });
}

function copyText() {
  const numbers = noteNumbers();
  const open = openNotes();
  const lines = [
    t("edit.notes.copyHead", { n: open.length }),
    t("edit.notes.copiedBy", { when: when(new Date().toISOString()), name: me.name || "" }),
    t("edit.notes.copyIntro"),
    "",
  ];
  const pages = [];
  for (const n of open) if (!pages.includes(n.page.route)) pages.push(n.page.route);
  let first = true;
  for (const route of pages) {
    for (const note of open.filter((x) => x.page.route === route)) {
      if (!first) lines.push("");
      first = false;
      lines.push(t("edit.notes.pageLine", { n: numbers.get(note.id), name: note.page.name, url: `${location.origin}${note.page.route}` }));
      const missing = note.page.route === here() && !candidatesOf(note).length;
      if (missing) lines.push(t("edit.notes.notFound"));
      else if (note.anchor.kind === "edit-target") lines.push(t("edit.notes.whereLine", { snippet: `"${note.anchor.text}"`, kind: note.anchor.kind, id: note.anchor.id }));
      else lines.push(t("edit.notes.whereSelector", { snippet: `"${note.anchor.text}"`, selector: note.selector }));
      if (!missing) lines.push(t("edit.notes.positionLine", { position: positionOf(note) }));
      lines.push(t("edit.notes.noteLine", { text: note.text }));
    }
  }
  return lines.join("\n");
}

async function copyNotes() {
  const text = copyText();
  /* The confirmation (17 November 2026, Connect's words and pattern): a copy that worked
     answers through the bar's status line, with the count of open notes, on either path that
     can succeed; a copy that did not work says that instead. The words copied do not change
     by a character. */
  /* The versions that reached the clipboard are the notes as the copied words
     read them, snapshotted before any await (Q-1412): the marker is written
     from this list, never from the notes as they stand when the write lands. */
  const snapshot = openNotes().map((n) => [n.id, textHash(n.text)]);
  const count = snapshot.length;
  const said = () => say(t(count === 1 ? "edit.notes.copiedOne" : "edit.notes.copiedMany", { n: count }));
  let reached = false;
  try { await navigator.clipboard.writeText(text); reached = true; said(); }
  catch {
    const area = el("textarea", { value: text });
    document.body.append(area);
    area.select();
    let okCopy = false;
    try { okCopy = document.execCommand("copy"); } catch { okCopy = false; }
    area.remove();
    if (okCopy) { reached = true; said(); } else say(t("edit.notes.copyFailed"));
  }
  /* Only a copy that worked acknowledges the notes (Q-1412): a failed write
     leaves them reading new, and the cleared count standing. */
  if (reached) { await markCopied(snapshot); clearedUnseen = 0; }
  drawBar();
}

/* After a copy, the marker is written: the copied notes' ids with a hash of each one's words
   as copied, kept on the server per editor, so another editor's note — or a note whose words changed —
   reads as new on the next load, on any device. A failed write leaves the notes reading
   new; it never blocks the copy. Copying from the open list clears its marks at once. */
async function markCopied(snapshot) {
  const copied = Object.fromEntries(snapshot);
  const r = await call("/api/staff/notes/copied", { copied }).catch(() => ({ status: 0, body: {} }));
  if (r.status === 200 && r.body.ok) {
    notesCopied = r.body.copied && typeof r.body.copied === "object" ? r.body.copied : copied;
    if (ui && !ui.noteList.hidden) notesList();
  }
}

/* ---------- the bar ---------- */

let liveLine;
function say(...words) {
  liveLine.textContent = "";
  requestAnimationFrame(() => { liveLine.replaceChildren(...words); });
}

/* Sign in again, coming back to this page (held to netlify/lib/staff.mjs, returnPath). From the box
   it opens a new tab, so the words typed there are still there to save. */
function signInAgain(newTab) {
  const path = /^\/(?!\/)[A-Za-z0-9\-._~/]*$/.test(location.pathname) && location.pathname.length <= 200 ? location.pathname : "/staff/";
  return el("a", { className: "btn", href: `/api/auth/start?return=${encodeURIComponent(path)}`, textContent: t("edit.signInAgain"), ...(newTab ? { target: "_blank", rel: "noopener" } : {}) });
}

function drawBar() {
  /* The button's face is the pencil alone: its words ride as its label and
     its tooltip instead, the same words in the same states as when they were printed on it. */
  const label = editing ? t("edit.done") : me.waiting ? t("edit.buttonWaiting", { n: me.waiting }) : t("edit.button");
  ui.toggle.title = label;
  ui.toggle.setAttribute("aria-label", label);
  ui.toggle.setAttribute("aria-pressed", String(editing));
  ui.moreButton.hidden = !editing;
  ui.moreButton.setAttribute("aria-expanded", String(!ui.more.hidden));
  const open = notesDoc ? notesDoc.notes.filter((n) => n.state === "open").length : 0;
  ui.notesPill.hidden = !editing;
  const fresh = notesDoc ? newNotes().length : 0;
  ui.notesPill.textContent = fresh ? t("edit.notes.withNew", { n: open, m: fresh }) : t("edit.notes", { n: open });
  ui.notesPill.setAttribute("aria-pressed", String(notesOn));
  ui.notesCopy.hidden = !(editing && notesOn);
  ui.notesListButton.hidden = !(editing && notesOn);
  ui.notesListButton.textContent = clearedUnseen > 0 ? t("edit.notes.cleared", { n: clearedUnseen }) : missingHere().length ? t("edit.notes.notOnPage") : t("edit.notes.list");
  ui.notesListButton.setAttribute("aria-expanded", String(!ui.noteList.hidden));
  ui.refresh.hidden = !(me.waiting > 0);
}

function build() {
  liveLine = el("p", { className: "edit-live" });
  liveLine.setAttribute("role", "status");
  const toggle = el("button", { type: "button", className: "edit-toggle" }, pencil());
  toggle.addEventListener("click", () => (editing ? leave() : enter()));
  const more = el("div", { className: "edit-more", id: "edit-more", hidden: true });
  const moreButton = el("button", { type: "button", className: "btn btn--quiet edit-more-button", textContent: t("edit.more"), hidden: true });
  moreButton.setAttribute("aria-controls", "edit-more");
  const find = el("input", { type: "search", id: "edit-find", className: "edit-find" });
  const moreList_ = el("div", { className: "edit-more-list" });
  const close = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.close") });
  more.append(el("h2", { textContent: t("edit.more.title") }), el("label", { htmlFor: "edit-find", textContent: t("edit.more.find") }), find, moreList_, close);
  moreButton.addEventListener("click", () => {
    more.hidden = !more.hidden;
    if (!more.hidden) { moreList(); find.focus(); }
    drawBar();
  });
  close.addEventListener("click", () => { more.hidden = true; drawBar(); moreButton.focus(); });
  find.addEventListener("input", moreList);

  /* Notes mode's seats in the bar: the pill beside the pencil, and while the mode is on, Copy
     notes and the button that opens the list. The list is the More words panel's shape; the note
     box is the word box's. The pins live on the page itself, in a layer of this tool's own. */
  const notesPill = el("button", { type: "button", className: "btn btn--quiet edit-notes-pill", hidden: true });
  notesPill.addEventListener("click", toggleNotes);
  /* Copy notes is the icon alone wherever it sits: its words ride as its
     label and its tooltip, the way the edit button's do. In the bar it shares the pill's line;
     in the list it shares the heading's. */
  const copyButton = (props = {}) => {
    const b = el("button", { type: "button", className: "btn btn--quiet edit-copy-notes", title: t("edit.notes.copy"), ...props }, copyIcon());
    b.setAttribute("aria-label", t("edit.notes.copy"));
    b.addEventListener("click", copyNotes);
    return b;
  };
  const notesCopy = copyButton({ hidden: true });
  const notesListButton = el("button", { type: "button", className: "btn btn--quiet", hidden: true });
  notesListButton.setAttribute("aria-controls", "edit-notes-list");
  const noteListGroups = el("div", {});
  const listCopy = copyButton();
  const clearAll = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.notes.clearAll") });
  clearAll.addEventListener("click", clearAllNotes);
  const listClose = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.close") });
  const noteList = el("div", { className: "edit-more edit-notes-list", id: "edit-notes-list", hidden: true },
    el("div", { className: "edit-notes-head" }, el("h2", { textContent: t("edit.notes.list") }), listCopy),
    noteListGroups, clearAll, listClose);
  notesListButton.addEventListener("click", async () => {
    noteList.hidden = !noteList.hidden;
    if (!noteList.hidden) {
      /* The notes are read again as the list opens, so one another editor added while this
         page sat open is in the list, marked new against this editor's marker. */
      await loadNotes();
      notesList();
      clearedUnseen = 0;
      drawPins();
    }
    drawBar();
  });
  listClose.addEventListener("click", () => { noteList.hidden = true; drawBar(); notesListButton.focus(); });

  const noteBox = el("dialog", { className: "edit-dialog edit-dialog--note" });
  noteBox.setAttribute("aria-labelledby", "note-d-h");
  const noteHeading = el("h2", { id: "note-d-h" });
  const noteWhere = el("p", { className: "edit-where" });
  const noteValue = el("textarea", { id: "note-d-v", rows: 4, maxLength: 2000 });
  const noteStatus = el("p", { className: "edit-status" });
  noteStatus.setAttribute("role", "status");
  const noteSave = el("button", { type: "submit", className: "btn", textContent: t("edit.save") });
  const noteRemove = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.notes.remove") });
  const noteResolve = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.notes.resolve") });
  const noteDone = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.notes.done") });
  const noteForm = el("form", { className: "edit-form" },
    noteHeading, noteWhere, noteValue, noteStatus,
    el("div", { className: "edit-actions" }, noteRemove, noteResolve, noteDone, noteSave));
  noteForm.addEventListener("submit", (e) => { e.preventDefault(); saveNote(); });
  noteRemove.addEventListener("click", removeNote);
  noteResolve.addEventListener("click", resolveNote);
  /* Closing with typed words that were never saved asks once — keep editing or discard
     (WF89-23). Escape asks the same way, through the dialog's cancel event. A save or a
     remove closes freely: it sets okClose first. No draft is stored; this is only a guard. */
  const noteDirty = () => !!noteOpened && noteValue.value !== noteOpened.initial;
  const askNoteDiscard = () => {
    const keep = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.keep") });
    const drop = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.yes") });
    keep.addEventListener("click", () => { noteStatus.textContent = ""; noteValue.focus(); });
    drop.addEventListener("click", () => { ui.noteDialog.okClose = true; noteBox.close(); });
    noteStatus.replaceChildren(t("edit.discard.ask"), " ", keep, " ", drop);
    keep.focus();
  };
  const requestNoteClose = () => (noteDirty() ? askNoteDiscard() : noteBox.close());
  noteDone.addEventListener("click", requestNoteClose);
  noteBox.addEventListener("cancel", (e) => { if (noteDirty() && !ui.noteDialog.okClose) { e.preventDefault(); askNoteDiscard(); } });
  noteBox.addEventListener("close", () => {
    if (ui) ui.noteDialog.okClose = false;
    if (noteOpened?.pin) noteOpened.pin.remove();
    if (noteOpened?.from?.isConnected) noteOpened.from.focus();
    noteOpened = null;
  });
  noteBox.append(noteForm);

  pinLayer = el("div", { className: "note-pins" });
  pinLayer.setAttribute("data-edit-ui", "");
  document.body.append(pinLayer);
  window.addEventListener("scroll", placePins, { capture: true, passive: true });
  window.addEventListener("resize", placePins);

  /* Refresh Now, in the bar while saved changes wait: the save's own next step, instead of a
     trip to the staff page's Words view to find the same button. The server checks the scope
     again (netlify/lib/router.mjs, refresh). */
  const refresh = el("button", { type: "button", className: "btn btn--quiet edit-refresh", textContent: t("edit.refresh"), hidden: true });
  refresh.addEventListener("click", async () => {
    if (refresh.getAttribute("aria-busy") === "true") return;
    refresh.setAttribute("aria-busy", "true");
    const label = refresh.textContent;
    refresh.textContent = t("edit.refreshing");
    const r = await call("/api/staff/refresh", {}).catch(() => ({ status: 0, body: {} }));
    refresh.removeAttribute("aria-busy");
    refresh.textContent = label;
    if (r.status === 200) {
      /* A 200 can carry a partial failure inside it (Q-1412, Q-3289): the refresh
         route names each part that failed — publish, purge, search index, shared
         content, the refresh note — and every one of them is checked here and
         named in the message, so no partial failure is reported as success and
         the waiting count stands. */
      const failedParts = [
        ["publishError", "edit.refreshPart.publish"],
        ["purgeError", "edit.refreshPart.purge"],
        ["searchIndexError", "edit.refreshPart.searchIndex"],
        ["sharedError", "edit.refreshPart.shared"],
        ["noteError", "edit.refreshPart.note"],
      ].filter(([field]) => r.body[field]).map(([, key]) => t(key));
      if (failedParts.length) { say(t("edit.refreshPartial", { parts: failedParts.join(", ") })); return; }
      me.waiting = 0; drawBar(); say(t("edit.refreshed")); return;
    }
    if (r.status === 429) {
      /* Worded from the answer: the per-person cap names itself; a site refusal carries no
         timestamp (Q-3332) — another editor's refresh time must not be presented as covering
         this editor's saves. */
      if (r.body.scope === "person") { say(withReference(t("edit.refreshPerson"), r)); return; }
      say(withReference(t("edit.refreshSoon"), r)); return;    }
    if (r.status === 401) { say(t("edit.error.ended"), " ", signInAgain(false)); return; }
    say(withReference(t("edit.error.failed"), r));
  });

  const bar = el("div", { className: "edit-bar" }, liveLine, moreButton, notesPill, notesCopy, notesListButton, refresh, toggle);
  /* The Safety Exit keeps the corner: the bar takes the pill in as its last seat, so the edit
     button rests at its left with their bottoms on one line and neither covers the other. The pill's own words, link and destination are untouched, and the
     press site.js bound to the element itself moves with it. */
  const exit = document.querySelector("[data-safety-exit]");
  if (exit) bar.append(exit);
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", t("edit.region"));

  const box = el("dialog", { className: "edit-dialog" });
  box.setAttribute("aria-labelledby", "edit-d-h");
  const where = el("p", { className: "edit-where" });
  const strip = el("p", { className: "edit-strip", hidden: true });
  const key = el("p", { className: "edit-key" });
  const value = control({});
  const original = el("p", { className: "edit-original" });
  const currentLine = el("p", { className: "edit-original", hidden: true });
  const by = el("p", { className: "edit-by" });
  const status = el("p", { className: "edit-status" });
  status.setAttribute("role", "status");
  const saveB = el("button", { type: "submit", className: "btn", textContent: t("edit.save") });
  const revert = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.revert") });
  const cancel = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.cancel") });
  const versionList = el("div", { className: "edit-versions-list" });
  /* The earlier versions view (Q-1435): in place of the fold, a row under the box's
     actions swaps the box to the history view — a Now line, the versions list
     versions() fills, and one Done. For a minimal kind the row is shelved under
     More options with the rest; it stands only for words entries (no kind). */
  const historyBtn = el("button", { type: "button", className: "edit-history-open", hidden: true },
    el("span", { textContent: t("edit.history.title") }),
    el("span", { className: "edit-set-chev", textContent: "›", "aria-hidden": "true" }));
  const nowWords = el("span", { className: "edit-now-words" });
  const nowLine = el("p", { className: "edit-now" }, el("strong", { textContent: t("edit.now") }), " ", nowWords);
  const versionsDone = el("button", { type: "button", className: "btn", textContent: t("edit.dialog.done") });
  const versionsView = el("div", { className: "edit-versions-view", hidden: true },
    nowLine, versionList, el("div", { className: "edit-actions edit-versions-actions" }, versionsDone));
  const link = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.link"), hidden: true });
  link.addEventListener("click", () => open(ui.dialog.linkTo, opened.from));
  const heading = el("h2", { id: "edit-d-h", textContent: t("edit.dialog.title") });
  const label = el("label", { htmlFor: "edit-d-v", textContent: t("edit.dialog.label") });
  const actions = el("div", { className: "edit-actions" }, cancel, revert, saveB, link);
  /* The minimal boxes (Q-1432 photo, Q-1433 words): a round close in the top corner
     instead of Cancel, and one More options fold holding what the box used to spread
     out. Both are built with the box and shown only for a minimal kind; open()
     shelves and un-shelves the pieces on every open. The fold carries the edit-fold
     class for both kinds (the photo styles are scoped under .edit-dialog--photo). */
  const closeX = el("button", { type: "button", className: "edit-x", hidden: true }, xIcon());
  closeX.setAttribute("aria-label", t("edit.close"));
  const moreFold = el("details", { className: "edit-fold", hidden: true }, el("summary", { textContent: t("edit.dialog.more") }));
  /* The section settings view (Q-1434): in place of the folded list, a button opens
     the section's values as their own view of quiet rows, with one Done. For a
     minimal kind the button is shelved under More options with the rest; the view
     itself swaps the whole field, whichever kind opened it. */
  const sectionBtn = el("button", { type: "button", className: "edit-section-open", hidden: true },
    el("span", { textContent: t("edit.dialog.section") }),
    el("span", { className: "edit-set-chev", textContent: "›", "aria-hidden": "true" }));
  const settingsRows = el("div", { className: "edit-settings-rows" });
  const settingsDone = el("button", { type: "button", className: "btn", textContent: t("edit.dialog.done") });
  const settingsView = el("div", { className: "edit-settings", hidden: true },
    settingsRows, el("div", { className: "edit-actions edit-settings-actions" }, settingsDone));
  const form = el("form", { className: "edit-form" },
    heading, where, strip, key,
    label, value, original, currentLine, by, status,
    actions, sectionBtn, historyBtn, settingsView, versionsView, moreFold);
  form.addEventListener("submit", (e) => { e.preventDefault(); save(ui.dialog.value.value); });
  revert.addEventListener("click", () => save(opened.entry.original));
  /* Cancel and Escape ask once when the box holds words that were never saved (WF89-23):
     keep editing, or discard. A save closes freely — save() sets okClose first. */
  const editDirty = () => !!opened && ui.dialog.value.value !== opened.initial;
  const askEditDiscard = () => {
    /* The prompt stands in the field view, as in open()'s switch guard: from a
       secondary view the status line is hidden with every other field part. */
    showField();
    const keep = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.keep") });
    const drop = el("button", { type: "button", className: "btn btn--quiet", textContent: t("edit.discard.yes") });
    keep.addEventListener("click", () => { status.textContent = ""; ui.dialog.value.focus(); });
    drop.addEventListener("click", () => { ui.dialog.okClose = true; box.close(); });
    status.replaceChildren(t("edit.discard.ask"), " ", keep, " ", drop);
    keep.focus();
  };
  cancel.addEventListener("click", () => (editDirty() ? askEditDiscard() : box.close()));
  closeX.addEventListener("click", () => (editDirty() ? askEditDiscard() : box.close()));
  settingsDone.addEventListener("click", () => (editDirty() ? askEditDiscard() : box.close()));
  sectionBtn.addEventListener("click", () => showSettings());
  historyBtn.addEventListener("click", () => showVersions());
  versionsDone.addEventListener("click", () => (editDirty() ? askEditDiscard() : box.close()));
  box.addEventListener("cancel", (e) => { if (editDirty() && !ui.dialog.okClose) { e.preventDefault(); askEditDiscard(); } });
  box.addEventListener("close", () => { ui.dialog.okClose = false; if (opened?.from?.isConnected) opened.from.focus(); });
  box.append(closeX, form);

  const root = el("div", { className: "edit-ui" }, more, noteList, bar, box, noteBox);
  root.setAttribute("data-edit-ui", "");
  document.body.append(root);
  ui = { toggle, more, moreButton, moreList: moreList_, find, refresh, notesPill, notesCopy, notesListButton, noteList, noteListGroups, clearAll, noteDialog: { box: noteBox, heading: noteHeading, where: noteWhere, value: noteValue, status: noteStatus, save: noteSave, remove: noteRemove, resolve: noteResolve, okClose: false }, dialog: { box, form, heading, label, actions, cancel, closeX, more: moreFold, where, strip, key, value, original, currentLine, by, status, save: saveB, revert, historyBtn, versionsView, nowWords, versionsDone, versionsOpen: false, versions: versionList, link, linkTo: null, sectionBtn, settingsView, settingsRows, settingsDone, fieldParts: [], fieldHidden: new Map(), okClose: false } };
  drawBar();
}

async function start() {
  const r = await call("/api/staff/me").catch(() => ({ status: 0, body: {} }));
  // A session that ended elsewhere: drop the hint so the next page does not ask again.
  if (r.status === 401) document.cookie = `bss_staff_hint=; Path=/; Max-Age=0; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  if (r.status !== 200 || !r.body.canEdit) return;
  if (document.querySelector("[data-edit-ui]")) return;
  me = r.body;
  table = me.text || {};
  build();
  document.addEventListener("click", pick, true);
  document.addEventListener("keydown", pick, true);
  document.addEventListener("click", noteClick, true);
}

/* Remount after a kept page is restored (P18-37): staff-signin's pagehide took
   the layer off, and this module otherwise runs only at load. A layer still
   standing needs nothing. */
export async function remount() {
  if (!document.querySelector("[data-edit-ui]")) await start();
}

start();
