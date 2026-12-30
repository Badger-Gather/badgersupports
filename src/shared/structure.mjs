/* Page structure: the pages staff add, copy, put on the site, move or retire with the staff page, and the menu's
 * order. One document; every change is a new version of it (netlify/lib/structure.mjs keeps each one), the published
 * revision carries the current one, and composeSite (src/render/site.mjs) lays it over the build's pages after the
 * saved words.
 *
 *   { schema: "bss.structure/1",
 *     pages:   { "<pg-id>": { state: "draft" | "live" | "retired", page?: <a whole bss.page/1, for a page made here>,
 *                             path?, title?, description?, oldPaths?: ["/was/"], retiredTo?: "<pg-id>",
 *                             retiredFrom?: "draft" | "live" } },
 *     menu:    null | [ { id, children?: [ids] } ],   the menu by entry id; null keeps the build's
 *     removed: [ entry ids taken off the menu ],
 *     entries: { "<nav-id>": { label, page: "<pg-id>", group?: "<nav-id>" | "" } } }   menu entries made here, with
 *              the group they were put in ("" the top), so one taken off goes back there
 *
 *   A page's record may also hold its sections: sections: { made: { "<b-id>": <a block made or copied here> },
 *     order: null | [every block id, retired ones included], retired: [block ids] }.
 *
 *   The document may also hold the site's settings: settings: { name?, description?, accessibilityEmail?,
 *   safetyExitUrl?, moodCheckin?, craftPhotoCount?, craftLayout? }, only the keys a publisher saved; a key
 *   left out keeps the build's value (content/site.json). laySettings lays the words over the site; layMood
 *   lays the feeling check-in's set over the build's (content/widgets/mood.json).
 *
 *   And rooms' words and photos: rooms: { "<room id>": { name?, short?, building?, where?, address?, note?,
 *   steps?: { "<step id>": { text?, photo?: "<library id>" | null } } } }, only what a publisher saved; layRooms lays
 *   them over the room records (content/places/) before anything draws a room.
 *
 * Rules the operations below hold:
 *   - A page made here is a draft until someone with site.publish puts it on. A build page is live unless retired.
 *   - A page id is never given twice: a retired page keeps its record, and a new id skips every id ever listed.
 *   - A retired page's addresses answer a 301 to the page it names, or the 404 page; never another page under its id.
 *   - Put Back returns a retired page to the state it was retired from, and changes nothing else, so every change made
 *     since stays. A record that does not say (retired before this was kept, or by a restore) returns a build page
 *     live and a page made here as a draft. Its addresses, held while it was retired, and its menu entry come back.
 *   - A moved page's old addresses answer a 301 to its new one, until a page takes that address again.
 *   - A menu entry the build adds later and the menu document does not name keeps its place from the build.
 *   - An entry taken off the menu stays listed as off until it is put back, and goes back to its own group: the one the
 *     build puts it in, or the one it was put on the site in. A group comes back with its entries that are off.
 *   - A section is never deleted: a retired one keeps its record and its place, so Put back returns it there, and a
 *     block id is never given twice on a page. A block the build adds later keeps its place from the build.
 *   - A page's opening (a page head, hero or event hero) keeps its place: it is not moved, copied or retired.
 *   - Only a section drawn from its own words alone (no data source, no script) is copied; a new one is a Text section.
 *   - A section a link on the site lands on (its anchor, or an id inside it) is not retired while that link stands.
 *   - A page's title is stored without the site's name; the name is added when the page is drawn (layout.mjs).
 *   - Only the site's name, search description, accessibility email, Safety Exit destination, the feeling
 *     check-in's set and the Craft Nights gallery's two settings change here; any other setting is refused.
 *   - Of a room, only its words (name, short, building, where, address, note, each step's text) and each step's photo
 *     change here; adding or taking down a room, its id, aliases, links, published flag and its steps' number and order
 *     stay a change in the files. A step's photo is a library photo or none, drawn at its own shape.
 *   - The document may also hold the Hub events a publisher saved: events: { "<event id>": <a whole hub event
 *     record, src/render/hubevents.mjs> }, the record as the Hub Events part sent it, checked whole. An event
 *     saved here wins over the build's record with its id; one the build does not hold stands on its own. An
 *     event's id is never given twice, as a page's is not: a hidden event keeps its record, so its id and its
 *     address stay its own. layHubEvents lays the saved records over the build's.
 *
 * Pure: no files, no database, no clock.
 */

import { BLOCKS } from "../render/registry.mjs";
import { editProblem, valueProblem } from "./edits.mjs";
import { linkProblem } from "./links.mjs";
import { ICONS } from "../render/icons.mjs";
import { EVENT_LIMITS, EVENT_PROGRAMS, HUB_EVENT_SCHEMA, sortHubEvents } from "../render/hubevents.mjs";
import { ribbonItem, isRibbonTone, RIBBON_ORDER, ribbonItemLabel } from "../render/blocks/ribbons.mjs";

export const STRUCTURE_SCHEMA = "bss.structure/1";
export const emptyStructure = () => ({ schema: STRUCTURE_SCHEMA, pages: {}, menu: null, removed: [], entries: {} });

/* Pages that are made from their own records, or that the site cannot do without, never change shape here. */
export const FIXED_PAGES = new Set(["pg-home", "pg-not-found", "pg-staff"]);
const RESERVED = new Set(["api", "assets", "media", "calendar", "staff", "forms", "admin", "netlify", "_server"]);
const PATH_RE = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/){1,4}$/;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 300;
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;
/* What joins a page's title and the site's name. The name may not hold it, so a title splits on it one way only. */
export const TITLE_JOIN = " — ";

export const trimSlash = (p) => (p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p);
/* A link's address as a page address compares: no query, no fragment, no final "/". */
export const linkKey = (href) => trimSlash(String(href || "").replace(/[?#].*$/, "")) || "/";

class Problem extends Error {
  constructor(code, status = 422) { super(code); this.code = code; this.status = status; }
}
export const isProblem = (e) => e instanceof Problem;
const fail = (code, status) => { throw new Problem(code, status); };

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/* A notice's start or end, written YYYY-MM-DDTHH:MM (Chicago wall time, as the registry reads
   it): the day must be a real day and the time a real time. */
const isDateTimeValue = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) return false;
  const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v.slice(0, 10);
};
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
function title(value) {
  const v = clean(value);
  if (!v || v.length > TITLE_MAX || CONTROL.test(String(value ?? "").replace(/[\n\t]/g, ""))) fail("page.title");
  return v;
}
function description(value, code = "page.description") {
  const v = clean(value);
  if (v.length > DESCRIPTION_MAX) fail(code);
  return v;
}

/* ---------- the site's settings ---------- */

export const SETTINGS_KEYS = ["name", "description", "accessibilityEmail", "safetyExitUrl", "moodCheckin", "craftPhotoCount", "craftLayout"];
/* The Safety Exit's destination when no setting stands: Google — the plain, everyday page
   UHS's quick exit uses, and the same default on all three sites. */
export const SAFETY_EXIT_DEFAULT = "https://www.google.com/";
export const URL_MAX = 2000;
const EMAIL_RE = /^[a-z0-9._%+-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;

/* The site's name: checked as a page title is, at most NAME_MAX characters, and without the dash that joins it to a
   title, so a title that carries it can be told apart from it. */
function siteName(value) {
  if (typeof value !== "string") fail("settings.name");
  let v;
  try { v = title(value); } catch { fail("settings.name"); }
  if (v.length > NAME_MAX || v.includes(TITLE_JOIN.trim())) fail("settings.name");
  return v;
}
function siteDescription(value) {
  if (typeof value !== "string") fail("settings.description");
  return description(value, "settings.description");
}
/* One address, lower-cased: a local part, "@" and a domain with a dot; no name, no "mailto:", no second address. */
function siteEmail(value) {
  if (typeof value !== "string") fail("settings.email");
  const v = value.trim().toLowerCase();
  if (!v || v.length > EMAIL_MAX || !EMAIL_RE.test(v)) fail("settings.email");
  return v;
}
/* The Safety Exit's destination: one https address and nothing else — no script, no credentials,
   no whitespace inside it. Anything else is refused at a save and skipped when laid over the
   build (laySettings), so a bad or empty stored value leaves the build's destination standing. */
function siteSafetyExit(value) {
  if (typeof value !== "string") fail("settings.safetyExitUrl");
  const v = value.trim();
  if (!v || v.length > URL_MAX || /\s/.test(v)) fail("settings.safetyExitUrl");
  let u;
  try { u = new URL(v); } catch { fail("settings.safetyExitUrl"); }
  if (u.protocol !== "https:" || !u.hostname || u.username || u.password) fail("settings.safetyExitUrl");
  return v;
}
/* The destination a page's Safety Exit points at: the site's setting when it passes the check,
   the default when it is unset, empty or invalid — the exit never breaks for a bad value. */
export function safetyExitHref(site) {
  try { return siteSafetyExit(site?.safetyExitUrl); } catch { return SAFETY_EXIT_DEFAULT; }
}
/* The feeling check-in's set: the feelings a visitor may tap, in order. Each is an id (the count a tap adds
   to is kept under it, so it never changes its shape), the emoji shown over the word, the word itself, the
   colour the button and the day's counts wear, and the reply lines a tap may answer with — the set the live
   check-in reads from its sheet, kept to the same shape here. At most eight feelings, so the row stays a
   row; every feeling carries at least one reply line, or a tap would answer with nothing. */
export const MOOD_LIMITS = { count: 8, id: 40, emoji: 8, label: 40, messages: 6, message: 200 };
const MOOD_ID_RE = /^[a-z][a-z0-9_]*$/;
const MOOD_COLOR_RE = /^#[0-9a-f]{6}$/;
const MOOD_FIELDS = new Set(["id", "emoji", "label", "color", "messages"]);
function moodCheckin(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("settings.mood");
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "moods") fail("settings.mood");
  const list = value.moods;
  if (!Array.isArray(list) || !list.length || list.length > MOOD_LIMITS.count) fail("settings.mood");
  const ids = new Set();
  const moods = list.map((m) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) fail("settings.mood");
    if (Object.keys(m).some((k) => !MOOD_FIELDS.has(k))) fail("settings.mood");
    if (typeof m.id !== "string" || m.id.length > MOOD_LIMITS.id || !MOOD_ID_RE.test(m.id) || ids.has(m.id)) fail("settings.mood");
    ids.add(m.id);
    if (typeof m.emoji !== "string") fail("settings.mood");
    const emoji = m.emoji.trim();
    if (!emoji || [...emoji].length > MOOD_LIMITS.emoji || CONTROL.test(emoji) || /[<>]/.test(emoji)) fail("settings.mood");
    if (typeof m.label !== "string") fail("settings.mood");
    const label = clean(m.label);
    if (!label || label.length > MOOD_LIMITS.label || CONTROL.test(m.label.replace(/[\n\t]/g, ""))) fail("settings.mood");
    if (typeof m.color !== "string" || !MOOD_COLOR_RE.test(m.color.trim().toLowerCase())) fail("settings.mood");
    if (!Array.isArray(m.messages) || !m.messages.length || m.messages.length > MOOD_LIMITS.messages) fail("settings.mood");
    const messages = m.messages.map((x) => {
      if (typeof x !== "string") fail("settings.mood");
      const v = clean(x);
      if (!v || v.length > MOOD_LIMITS.message) fail("settings.mood");
      return v;
    });
    return { id: m.id, emoji, label, color: m.color.trim().toLowerCase(), messages };
  });
  return { moods };
}
/* The Craft Nights gallery ("Made at Past Craft Nights"): how many of its photos show, and whether they
   stand in one row or in the grid. The defaults are the one-row design's: six photos, in a row. A saved
   value a publisher set is laid over the build by laySettings like the settings above; craftGallery()
   reads them back with the defaults, so a build carrying an older saved settings document still draws. */
export const CRAFT_COUNT_MIN = 1;
export const CRAFT_COUNT_MAX = 12;
export const CRAFT_PHOTO_COUNT_DEFAULT = 6;
export const CRAFT_LAYOUTS = ["row", "grid"];
export const CRAFT_LAYOUT_DEFAULT = "row";
/* A whole count, as a number or as the digits a form sends; anything else, and a count outside the
   range, is refused — never rounded or clamped into a value nobody chose. */
function craftCount(value) {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < CRAFT_COUNT_MIN || n > CRAFT_COUNT_MAX) fail("settings.craftPhotoCount");
  return n;
}
/* The layout is one of the two words; anything else is refused. */
function craftLayout(value) {
  if (typeof value !== "string") fail("settings.craftLayout");
  const v = value.trim().toLowerCase();
  if (!CRAFT_LAYOUTS.includes(v)) fail("settings.craftLayout");
  return v;
}
/* The gallery's settings as they stand on a site: each saved value checked again, a missing or
   no-longer-valid one falling back to its default. */
export function craftGallery(site) {
  let count = CRAFT_PHOTO_COUNT_DEFAULT, layout = CRAFT_LAYOUT_DEFAULT;
  try { count = craftCount(site?.craftPhotoCount); } catch { /* the default stands */ }
  try { layout = craftLayout(site?.craftLayout); } catch { /* the default stands */ }
  return { count, layout };
}
export const SETTING_CHECKS = { name: siteName, description: siteDescription, accessibilityEmail: siteEmail, safetyExitUrl: siteSafetyExit, moodCheckin, craftPhotoCount: craftCount, craftLayout: craftLayout };

/* The settings a change saves, merged over the saved ones. Refuses any key but the seven, and a change naming none. */
function settingsChange(doc, change) {
  const s = change.settings;
  if (!s || typeof s !== "object" || Array.isArray(s)) fail("settings.field");
  const keys = Object.keys(s);
  if (!keys.length || keys.some((k) => !SETTINGS_KEYS.includes(k))) fail("settings.field");
  const out = { ...(doc.settings || {}) };
  for (const k of keys) out[k] = SETTING_CHECKS[k](s[k]);
  doc.settings = out;
  return { doc };
}

/* Lay the saved settings over a site, in place, checking each again: one that no longer passes keeps the build's
   value. The build's own name and address stay readable as site.built (not enumerable, so never saved or sent), so a
   title or footer line written with them still draws the name or address once. */
export function laySettings(site, settings) {
  const built = { name: site.built?.name ?? site.name, accessibilityEmail: site.built?.accessibilityEmail ?? site.footer?.accessibilityEmail ?? null };
  Object.defineProperty(site, "built", { value: built, enumerable: false, configurable: true });
  for (const k of SETTINGS_KEYS) {
    if (settings?.[k] === undefined) continue;
    if (k === "moodCheckin") continue; // the check-in's set is not a word of the site; layMood lays it instead
    let v;
    try { v = SETTING_CHECKS[k](settings[k]); } catch { continue; }
    if (k === "accessibilityEmail") { if (site.footer) site.footer.accessibilityEmail = v; } else site[k] = v;
  }
  return site;
}

/* The feeling check-in's set as saved in the settings, laid over the build's (content/widgets/mood.json): the
   saved feelings replace the build's list whole; the line after a tap and the rest of the file stay the
   build's. A saved set that no longer passes its check keeps the build's set, as a saved word that fails
   keeps the floor. */
export function layMood(mood, settings) {
  if (!mood || settings?.moodCheckin === undefined) return mood;
  let v;
  try { v = SETTING_CHECKS.moodCheckin(settings.moodCheckin); } catch { return mood; }
  return { ...mood, moods: v.moods };
}

/* The feeling check-in's set as saved, checked as a save checks it: { moods }, or null when no
   set is saved. A saved set that no longer passes throws the check's problem, as a save would
   refuse it — the records file (netlify/lib/structure.mjs) reads the set this way, so a set
   that cannot be drawn is never handed to a publish. */
export function checkedMood(settings) {
  if (settings?.moodCheckin === undefined) return null;
  return SETTING_CHECKS.moodCheckin(settings.moodCheckin);
}

/* ---------- rooms: their words and photos ---------- */

/* The longest each word of a room may be. */
export const ROOM_LIMITS = { name: 80, short: 60, building: 80, where: 120, address: 200, note: 600 };
export const STEP_TEXT_MAX = 600;
const ROOM_FIELDS = new Set([...Object.keys(ROOM_LIMITS), "steps"]);
const STEP_FIELDS = new Set(["text", "photo"]);

/* A word of a room, checked as a saved page word is (not empty, no markup, not a link), and at most `max` characters. */
function roomWord(value, code, max) {
  if (typeof value !== "string" || editProblem("page:pg-place-room:b-directions/text", value, "")) fail(code);
  const v = clean(value);
  if (v.length > max) fail(code);
  return v;
}
/* A step's photo: an id in the photo library (the edit button's photo check), or null for none. */
function stepPhoto(value, media) {
  if (value === null) return null;
  if (valueProblem("media", value, { media })) fail("room.photo");
  return value.trim();
}

/* A room's change, merged over what was saved for it. Refuses a room the files do not hold (room.unknown), a step it
   does not have (room.step), and any field but its words and its steps' words and photos (room.field). */
function roomChange(doc, change, ctx) {
  const id = change.room;
  const place = typeof id === "string" && Object.hasOwn(ctx.places || {}, id) ? ctx.places[id] : null;
  if (!place) fail("room.unknown");
  const f = change.fields;
  const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length > 0;
  if (!isObject(f) || Object.keys(f).some((k) => !ROOM_FIELDS.has(k))) fail("room.field");
  if (f.steps !== undefined) {
    if (!isObject(f.steps)) fail("room.field");
    for (const [sid, step] of Object.entries(f.steps)) {
      if (!isObject(step) || Object.keys(step).some((k) => !STEP_FIELDS.has(k))) fail("room.field");
      if (!(place.steps || []).some((x) => x.id === sid)) fail("room.step");
    }
  }
  const out = structuredClone(doc.rooms?.[id] || {});
  for (const k of Object.keys(f)) if (k !== "steps") out[k] = roomWord(f[k], `room.${k}`, ROOM_LIMITS[k]);
  for (const [sid, step] of Object.entries(f.steps || {})) {
    const o = { ...(out.steps?.[sid] || {}) };
    if (step.text !== undefined) o.text = roomWord(step.text, "room.text", STEP_TEXT_MAX);
    if (step.photo !== undefined) o.photo = stepPhoto(step.photo, ctx.media);
    out.steps = { ...(out.steps || {}), [sid]: o };
  }
  doc.rooms = { ...(doc.rooms || {}), [id]: out };
  return { doc, room: id };
}

/* The room records with the saved words and photos laid over them: a new object, the records given untouched. Each
   value is checked again; one that no longer passes keeps the file's. With nothing saved, `places` itself. */
export function layRooms(places, rooms, { media = null } = {}) {
  if (!rooms || !Object.keys(rooms).length) return places;
  const out = { ...places };
  const keep = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  for (const [id, r] of Object.entries(rooms)) {
    if (!places?.[id] || !r || typeof r !== "object") continue;
    const p = structuredClone(places[id]);
    for (const k of Object.keys(ROOM_LIMITS)) if (r[k] !== undefined) p[k] = keep(() => roomWord(r[k], "room", ROOM_LIMITS[k]), p[k]);
    for (const s of p.steps || []) {
      const o = r.steps?.[s.id];
      if (o?.text !== undefined) s.text = keep(() => roomWord(o.text, "room", STEP_TEXT_MAX), s.text);
      if (o?.photo !== undefined) s.photo = keep(() => stepPhoto(o.photo, media), s.photo);
    }
    out[id] = p;
  }
  return out;
}

/* A saved room's values, held to the checks a save runs (Q-1414): every word
   within its limit and word-shaped, every step's words likewise, and every
   step's photo an id in the library or none. Throws the save's own Problem.
   The write-back runs this before a saved room is written into the files
   standing as the recovery copy, as it already runs the settings and event
   checks there. */
export function checkRoomValues(saved, { media = null } = {}) {
  for (const k of Object.keys(ROOM_LIMITS)) if (saved?.[k] !== undefined) roomWord(saved[k], `room.${k}`, ROOM_LIMITS[k]);
  for (const step of Object.values(saved?.steps || {})) {
    if (step?.text !== undefined) roomWord(step.text, "room.text", STEP_TEXT_MAX);
    if (step?.photo !== undefined) stepPhoto(step.photo, media);
  }
}

/* What the staff page shows of a room: its words and its steps' words and photos. */
export const roomFields = (p) => ({ id: p.id, published: !!p.published, name: p.name || "", short: p.short || "", building: p.building || "",
  where: p.where || "", address: p.address || "", note: p.note || "", steps: (p.steps || []).map((s) => ({ id: s.id, text: s.text || "", photo: typeof s.photo === "string" ? s.photo : null })) });

/* ---------- hub events: whole records, made and kept here ---------- */

const EVENT_FIELDS = new Set(["schema", "id", "path", "hidden", "order", "title", "description", "label", "lead", "body", "details",
  "photos", "primary", "links", "peopleTitle", "people", "highlights", "programme", "gallery", "place", "directionsTitle"]);
const EVENT_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/* A word of an event, checked as a saved page word is (not empty, no markup, not a link), and at most
   `max` characters. An optional word may be empty, and cleans to "". */
function eventWord(value, code, max, { optional = false } = {}) {
  if (value === undefined || value === null) { if (optional) return ""; fail(code); }
  if (typeof value !== "string") fail(code);
  const v = clean(value);
  if (!v) { if (optional) return ""; fail(code); }
  if (editProblem("page:pg-hub-event:b-hub-event-head/title", value, "")) fail(code);
  if (v.length > max) fail(code);
  return v;
}
const eventWords = (value, code, max, each) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) fail(code);
  return value.map((v) => eventWord(v, code, each));
};
/* A photo of an event: a library photo's id, as a room step's is, or null for none. */
function eventPhoto(value, media, code = "event.photo") {
  if (value === null || value === undefined || value === "") return null;
  if (valueProblem("media", value, { media })) fail(code);
  return value.trim();
}
const eventPhotos = (value, media, max) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) fail("event.photo");
  return value.map((v) => eventPhoto(v, media));
};
function eventLink(raw, code = "event.link") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(code);
  if (Object.keys(raw).some((k) => !["label", "href", "icon"].includes(k))) fail(code);
  const label = eventWord(raw.label, code, EVENT_LIMITS.linkLabel);
  if (typeof raw.href !== "string" || valueProblem("link", raw.href)) fail(code);
  const out = { label, href: raw.href.trim() };
  if (raw.icon !== undefined && raw.icon !== null && raw.icon !== "") {
    if (valueProblem("icon", raw.icon, { options: ICONS })) fail("event.icon");
    out.icon = raw.icon;
  }
  return out;
}
const eventLinks = (value, max) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) fail("event.link");
  return value.map((l) => eventLink(l));
};

/* One event record, checked whole and returned in its full shape with its defaults filled in. `id`
   and `path` are the record's own as given; eventChange settles a new record's. A section a record
   does not carry (highlights, programme) stays null, and its page is drawn without it. */
export function cleanHubEvent(raw, ctx = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("event.field");
  if (Object.keys(raw).some((k) => !EVENT_FIELDS.has(k))) fail("event.field");
  if (raw.schema !== undefined && raw.schema !== HUB_EVENT_SCHEMA) fail("event.field");
  const media = ctx.media || null;
  const ev = { schema: HUB_EVENT_SCHEMA, id: raw.id, path: raw.path, hidden: raw.hidden === true,
    order: Number.isFinite(Number(raw.order)) ? Math.trunc(Number(raw.order)) : 0,
    title: eventWord(raw.title, "event.title", EVENT_LIMITS.title),
    description: eventWord(raw.description, "event.description", EVENT_LIMITS.description, { optional: true }),
    label: eventWord(raw.label, "event.label", EVENT_LIMITS.label, { optional: true }),
    lead: eventWord(raw.lead, "event.lead", EVENT_LIMITS.lead, { optional: true }),
    body: eventWords(raw.body, "event.body", EVENT_LIMITS.paragraphs, EVENT_LIMITS.paragraph),
    details: eventWords(raw.details, "event.details", EVENT_LIMITS.details, EVENT_LIMITS.detail),
    photos: eventPhotos(raw.photos, media, EVENT_LIMITS.photos),
    primary: raw.primary === undefined || raw.primary === null ? null : eventLink(raw.primary),
    links: eventLinks(raw.links, EVENT_LIMITS.links),
    peopleTitle: eventWord(raw.peopleTitle, "event.peopleTitle", EVENT_LIMITS.sectionTitle, { optional: true }),
    people: [], highlights: null, programme: null,
    gallery: eventPhotos(raw.gallery, media, EVENT_LIMITS.gallery),
    place: null,
    directionsTitle: eventWord(raw.directionsTitle, "event.directionsTitle", EVENT_LIMITS.directionsTitle, { optional: true }) };
  if (raw.people !== undefined && raw.people !== null) {
    if (!Array.isArray(raw.people) || raw.people.length > EVENT_LIMITS.people) fail("event.people");
    ev.people = raw.people.map((p) => {
      if (!p || typeof p !== "object" || Array.isArray(p) || Object.keys(p).some((k) => !["photo", "name", "role", "line"].includes(k))) fail("event.people");
      return { photo: eventPhoto(p.photo, media), name: eventWord(p.name, "event.people", EVENT_LIMITS.personName),
        role: eventWord(p.role, "event.people", EVENT_LIMITS.personRole, { optional: true }),
        line: eventWord(p.line, "event.people", EVENT_LIMITS.personLine, { optional: true }) };
    });
  }
  const sectionIn = (raw2, code) => {
    if (raw2 === undefined || raw2 === null) return null;
    if (typeof raw2 !== "object" || Array.isArray(raw2)) fail(code);
    return raw2;
  };
  const hi = sectionIn(raw.highlights, "event.highlights");
  if (hi) {
    if (Object.keys(hi).some((k) => !["title", "body", "items", "photos"].includes(k))) fail("event.highlights");
    const items = hi.items === undefined || hi.items === null ? [] : hi.items;
    if (!Array.isArray(items) || items.length > EVENT_LIMITS.items) fail("event.highlights");
    ev.highlights = { title: eventWord(hi.title, "event.highlights", EVENT_LIMITS.sectionTitle),
      body: eventWords(hi.body, "event.highlights", 4, EVENT_LIMITS.paragraph),
      items: items.map((it) => {
        if (!it || typeof it !== "object" || Array.isArray(it) || Object.keys(it).some((k) => !["icon", "text"].includes(k))) fail("event.highlights");
        const out = { text: eventWord(it.text, "event.highlights", EVENT_LIMITS.itemText) };
        if (it.icon !== undefined && it.icon !== null && it.icon !== "") {
          if (valueProblem("icon", it.icon, { options: ICONS })) fail("event.icon");
          out.icon = it.icon;
        }
        return out;
      }),
      photos: eventPhotos(hi.photos, media, 2) };
  }
  const pr = sectionIn(raw.programme, "event.programme");
  if (pr) {
    if (Object.keys(pr).some((k) => !["program", "title", "body", "topics", "photos", "links"].includes(k))) fail("event.programme");
    if (pr.program !== undefined && !EVENT_PROGRAMS.includes(pr.program)) fail("event.programme");
    const topics = pr.topics === undefined || pr.topics === null ? [] : pr.topics;
    if (!Array.isArray(topics) || topics.length > EVENT_LIMITS.items) fail("event.programme");
    ev.programme = { program: pr.program || "peer", title: eventWord(pr.title, "event.programme", EVENT_LIMITS.sectionTitle),
      body: eventWords(pr.body, "event.programme", 4, EVENT_LIMITS.paragraph),
      topics: topics.map((tp) => {
        if (!tp || typeof tp !== "object" || Array.isArray(tp) || Object.keys(tp).some((k) => !["term", "text", "href"].includes(k))) fail("event.programme");
        const out = { term: eventWord(tp.term, "event.programme", EVENT_LIMITS.topicTerm),
          text: eventWord(tp.text, "event.programme", EVENT_LIMITS.topicText, { optional: true }) };
        if (tp.href !== undefined && tp.href !== null && tp.href !== "") {
          if (typeof tp.href !== "string" || valueProblem("link", tp.href)) fail("event.link");
          out.href = tp.href.trim();
        }
        return out;
      }),
      photos: eventPhotos(pr.photos, media, 1), links: eventLinks(pr.links, EVENT_LIMITS.links) };
  }
  if (raw.place !== undefined && raw.place !== null && raw.place !== "") {
    if (typeof raw.place !== "string" || (ctx.places && !ctx.places[raw.place]?.published)) fail("event.place");
    ev.place = raw.place;
  }
  return ev;
}

/* The id and address rules a save applies to an event, as a problem sentence
   or null. The records-file check holds a bundle to the same rules, so a
   record the editor could never have saved is named there too. */
export function hubEventAddressProblem(ev) {
  if (typeof ev?.id !== "string" || !EVENT_ID_RE.test(ev.id) || ev.id.length > 40) return "its id is not one a save would accept";
  if (typeof ev?.path !== "string" || !PATH_RE.test(ev.path) || RESERVED.has(ev.path.split("/")[1])) return "its address is not one a save would accept";
  return null;
}

/* A new event's id, from its title: the title's own words, hyphenated, skipping every id the build
   or a saved event already holds, so an id is never given twice. */
function newEventId(title, known) {
  const base = String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "event";
  let id = base;
  /* The cut for the suffix is trimmed again (Q-1410): a cut that ends on a
     hyphen would otherwise give the id a double hyphen. */
  for (let n = 2; known.has(id); n++) id = `${base.slice(0, 36).replace(/-+$/, "")}-${n}`;
  return id;
}

/* Save one or more whole event records (the Hub Events part sends one, or two whose order numbers
   were swapped). A record with no id is a new event: its id comes from its title and its address
   from its id, under /initiatives/, unless it brings its own. An address must be free: no page,
   no other event, and not a reserved word may hold it; the event's own addresses as they stand are
   its own. The whole change is refused if any record in it is refused. */
function eventChange(doc, change, ctx) {
  const list = change.events;
  if (!Array.isArray(list) || !list.length || list.length > 50) fail("event.field");
  const seed = ctx.hubEvents || [];
  /* Two different questions share this set's neighbourhood: whether an explicit
     id names an event that exists (event ids only — a page's suffix is not an
     event, and admitting one would let a save mint an event whose composed
     page id collides with that page), and which ids a new event must avoid
     (event ids and page suffixes alike, since its page is composed pg-<id>). */
  const knownEvents = new Set([...seed.map((e) => e.id), ...Object.keys(doc.events || {})]);
  const known = new Set([...knownEvents,
    /* Ordinary page ids are reserved too (Q-3336): a hub event's page is composed as
       pg-<event id>, so an existing page pg-foo reserves the event id foo. */
    ...(ctx.pages || []).flatMap((pg) => (typeof pg?.id === "string" && pg.id.startsWith("pg-") ? [pg.id.slice(3)] : []))]);
  const taken = new Map();
  for (const p of ctx.pages || []) if (p.path) taken.set(linkKey(p.path), p.id);
  for (const e of [...seed, ...Object.values(doc.events || {})]) if (e?.path) taken.set(linkKey(e.path), `pg-${e.id}`);
  const out = { ...(doc.events || {}) };
  let first = null;
  for (const raw of list) {
    if (raw?.id !== undefined && raw?.id !== null && raw?.id !== "") {
      if (typeof raw.id !== "string" || !EVENT_ID_RE.test(raw.id) || raw.id.length > 40) fail("event.id");
      if (!knownEvents.has(raw.id)) fail("event.unknown");
    }
    const ev = cleanHubEvent(raw, ctx);
    if (!ev.id) { ev.id = newEventId(ev.title, known); known.add(ev.id); knownEvents.add(ev.id); }
    if (!ev.path) ev.path = seed.find((e) => e.id === ev.id)?.path || out[ev.id]?.path || `/initiatives/${ev.id}/`;
    if (typeof ev.path !== "string" || !PATH_RE.test(ev.path) || RESERVED.has(ev.path.split("/")[1])) fail("event.path");
    const holder = taken.get(linkKey(ev.path));
    if (holder && holder !== `pg-${ev.id}`) fail("event.path");
    taken.set(linkKey(ev.path), `pg-${ev.id}`);
    out[ev.id] = ev;
    if (!first) first = ev.id;
  }
  doc.events = out;
  return { doc, event: first };
}

/* The event records with the saved ones laid over the build's: a saved record replaces the
   build's with its id whole, as the Hub Events part saved it whole; one that no longer passes its
   check keeps the build's record, and one the build does not hold that fails is left out. With
   nothing saved, the build's records as they are. In the order they are shown. */
export function layHubEvents(seed, saved, { media = null, places = null } = {}) {
  const base = (seed || []).map((ev) => structuredClone(ev));
  if (!saved || !Object.keys(saved).length) return sortHubEvents(base);
  const byId = new Map(base.map((ev) => [ev.id, ev]));
  for (const [id, rec] of Object.entries(saved)) {
    if (!rec || typeof rec !== "object") continue;
    let cleaned = null;
    try { cleaned = cleanHubEvent(rec, { media, places }); } catch { cleaned = null; }
    if (cleaned) byId.set(id, cleaned);
    else if (!byId.has(id)) byId.delete(id);
    /* A saved record that no longer passes its check keeps the build's record —
       except its hidden state: the saved record is the only place a staff
       hiding lives, so a build record standing in for a failed saved record
       must not publish an event staff hid. The saved record's hidden flag is
       carried onto the build's record whole. */
    else if (rec.hidden === true) byId.set(id, { ...byId.get(id), hidden: true });
  }
  return sortHubEvents([...byId.values()]);
}

/* What the staff page shows of an event: the record itself, as the Hub Events part edits it whole. */
export const hubEventFields = (ev) => structuredClone(ev);


/* ---------- ribbons: the whole set, made and kept here ---------- */

/* The Ribbons part of the staff page saves the ribbon gallery's whole set at once, the way the
   Feeling Check-In part saves its set: an ordered list of records, one per ribbon. A record is
   { tone, title, local, causes, note?, references }: the tone is the artwork the master ribbon
   is recoloured to (src/render/blocks/ribbons.mjs draws the artwork; there is no image file to
   choose), the title is the name on the card, `local` is the Colors of Support meaning the
   ribbon's line carries on this site, causes are the meanings the card lists, and references
   are the sources kept as the meanings' metadata, carried through a save unseen. A record with
   no tone is a plain line of text, drawn as it is written. The set replaces the build's whole
   set: its order is the order the cards are drawn in. */
export const RIBBON_LIMITS = { count: 60, title: 60, local: 300, causes: 40, cause: 500, note: 600, references: 4, referenceLabel: 120 };
const RIBBON_FIELDS = new Set(["tone", "title", "local", "causes", "note", "references"]);

export function cleanRibbon(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("ribbon.field");
  if (Object.keys(raw).some((k) => !RIBBON_FIELDS.has(k))) fail("ribbon.field");
  const tone = raw.tone === undefined || raw.tone === null || raw.tone === "" ? null : raw.tone;
  if (tone !== null && (typeof tone !== "string" || !isRibbonTone(tone))) fail("ribbon.tone");
  const title = eventWord(raw.title, "ribbon.title", RIBBON_LIMITS.title);
  if (tone === null) return { tone: null, title, local: "", causes: [], references: [] };
  const local = eventWord(raw.local, "ribbon.local", RIBBON_LIMITS.local, { optional: true });
  if (!Array.isArray(raw.causes) || !raw.causes.length || raw.causes.length > RIBBON_LIMITS.causes) fail("ribbon.causes");
  const causes = raw.causes.map((c) => eventWord(c, "ribbon.causes", RIBBON_LIMITS.cause));
  const refs = raw.references === undefined || raw.references === null ? [] : raw.references;
  if (!Array.isArray(refs) || !refs.length || refs.length > RIBBON_LIMITS.references) fail("ribbon.references");
  const references = refs.map((r) => {
    if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).some((k) => !["label", "href"].includes(k))) fail("ribbon.references");
    const label = eventWord(r.label, "ribbon.references", RIBBON_LIMITS.referenceLabel);
    if (typeof r.href !== "string" || valueProblem("link", r.href)) fail("ribbon.references");
    return { label, href: r.href.trim() };
  });
  const out = { tone, title, local, causes, references };
  const note = eventWord(raw.note, "ribbon.note", RIBBON_LIMITS.note, { optional: true });
  if (note) out.note = note;
  return out;
}

/* The whole set, checked: at least one ribbon, no tone twice (one card per colour), every
   record passing its own check. */
export function cleanRibbons(list) {
  if (!Array.isArray(list) || !list.length || list.length > RIBBON_LIMITS.count) fail("ribbon.field");
  const out = list.map((r) => cleanRibbon(r));
  const tones = out.filter((r) => r.tone).map((r) => r.tone);
  if (new Set(tones).size !== tones.length) fail("ribbon.tone");
  return out;
}

/* Save the whole ribbon set (the Ribbons part sends it as one change). */
function ribbonsChange(doc, change) {
  doc.ribbons = cleanRibbons(change.ribbons);
  return { doc };
}

/* The ribbon set as the build's files hold it, in the order the cards are drawn: what the
   Ribbons part of the staff page opens with, and what a saved set is laid over. */
export function ribbonFields(block) {
  if (!block) return [];
  const drawn = (block.items || []).map((w) => ribbonItem(w, block.meanings));
  if (!block.ordered) drawn.sort((a, z) => (a.entry ? RIBBON_ORDER.indexOf(a.tone) : 999) - (z.entry ? RIBBON_ORDER.indexOf(z.tone) : 999));
  return drawn.map((d) => (d.entry
    ? { tone: d.tone, title: d.entry.title, local: d.local, causes: [...(d.entry.causes || [])],
        ...(d.entry.note ? { note: d.entry.note } : {}), references: structuredClone(d.entry.references || []) }
    : { tone: null, title: d.text, local: "", causes: [], references: [] }));
}

/* Canonical JSON for a plain-data value: object keys sorted, so two values compare equal
   when they hold the same data in any key order. */
const canonJson = (v) => Array.isArray(v) ? `[${v.map(canonJson).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonJson(v[k])}`).join(",")}}`
  : JSON.stringify(v);

/* A ribbons block with a saved set laid over it: the items and meanings rebuilt from the set,
   in the set's order (the block is marked ordered, so the drawing keeps that order rather than
   the colour order), each item keeping the size the build's item of its colour had. A set that
   no longer passes its check leaves the build's block standing. With nothing saved, the
   build's block as it is. */
export function layRibbons(block, saved) {
  if (!block || !saved) return block;
  let list;
  try { list = cleanRibbons(saved); } catch { return block; }
  /* A set that is the block's own, saved back unchanged, lays nothing over it: the authored
     block stands exactly as written. The drawing numbers each card's artwork by its item's
     place in the file, so a rebuilt block would renumber every card's paint IDs — the gallery
     would no longer be the authored gallery, though nothing was changed. */
  if (canonJson(list) === canonJson(ribbonFields(block))) return block;
  const sizes = new Map();
  for (const w of block.items || []) {
    const d = ribbonItem(w, block.meanings);
    if (d.tone && !sizes.has(d.tone)) sizes.set(d.tone, typeof w === "object" && Number.isFinite(w.size) ? w.size : 2);
  }
  const meanings = {}, items = [];
  for (const r of list) {
    if (!r.tone) { items.push({ text: r.title, size: 2 }); continue; }
    meanings[r.tone.replaceAll("-", "_")] = { title: r.title, causes: r.causes, ...(r.note ? { note: r.note } : {}), references: r.references };
    const label = ribbonItemLabel(r.tone);
    items.push({ text: r.local ? `${label} \u2014 ${r.local}` : label, size: sizes.get(r.tone) ?? 2 });
  }
  return { ...block, items, meanings, ordered: true };
}

/* A title without the site's name: one trailing " — <name>" taken off, or, on the home page (`first`), one leading
   "<name> — ", for each name in `names` (the build's and the current one). A title stored before titles were kept
   without the name draws it once. */
export function bareTitle(value, names, { first = false } = {}) {
  const t = String(value ?? "");
  for (const n of names) {
    if (!n) continue;
    if (first && t.startsWith(n + TITLE_JOIN)) return t.slice(n.length + TITLE_JOIN.length);
    if (!first && t.endsWith(TITLE_JOIN + n)) return t.slice(0, -(n.length + TITLE_JOIN.length));
  }
  return t;
}

/* Every address a page holds or held, and every id ever listed, across the composed pages and this document. */
function inUse(doc, pages, hubEvents = []) {
  const paths = new Set(), ids = new Set();
  for (const p of pages) { ids.add(p.id); if (p.path) paths.add(trimSlash(p.path)); }
  for (const [id, r] of Object.entries(doc.pages)) {
    ids.add(id);
    for (const p of [r.path, r.page?.path, ...(r.oldPaths || [])]) if (p) paths.add(trimSlash(p));
  }
  /* An event's address is reserved too (Q-1410): a hidden event never reaches
     the composed pages, so without this its address could be handed to a page,
     and the two would collide the moment the event is shown again. */
  for (const ev of Object.values(doc.events || {})) if (ev?.path) paths.add(trimSlash(ev.path));
  /* An event's page id is reserved on the same ground (P18-5): a saved event's
     page is composed as `pg-<event id>` (hubEventPages), so that id is in use
     even when the event is hidden and no composed page carries it — a draft
     page given the same id would be laid over the event's page by
     layStructure, which applies a record by id to every page carrying it. */
  for (const id of Object.keys(doc.events || {})) ids.add(`pg-${id}`);
  /* The build's own events reserve the same way: an event the build carries
     that staff have never saved is in neither the composed pages (while
     hidden) nor doc.events, so without this a new page could take its address
     and its pg-<id> page id, and the two would collide the moment the event
     is composed. */
  for (const ev of hubEvents || []) {
    if (ev?.path) paths.add(trimSlash(ev.path));
    if (ev?.id) ids.add(`pg-${ev.id}`);
  }
  return { paths, ids };
}

/* A new page's address: lower-case words joined by "-", one to four folders, a final "/", in no reserved folder,
   and held by no page, old address or redirect line. `redirected(path)` says whether a redirect line takes it. */
function newPath(value, doc, pages, redirected, { except = null, hubEvents = [] } = {}) {
  const p = String(value ?? "").trim();
  if (!PATH_RE.test(p)) fail("page.path");
  if (RESERVED.has(p.split("/")[1])) fail("page.path.reserved");
  if (redirected(p)) fail("page.path.taken");
  const { paths } = inUse(doc, pages.filter((x) => x.id !== except), hubEvents);
  const mine = except ? doc.pages[except] : null;
  const own = new Set([...(mine?.oldPaths || []), mine?.path, mine?.page?.path].filter(Boolean).map(trimSlash));
  /* The page's own old addresses are its own only while no other page holds
     one now: an address another page currently stands on is taken, however it
     came to be in this page's history. */
  const heldNow = new Set();
  for (const x of pages) if (x.id !== except && x.path) heldNow.add(trimSlash(x.path));
  for (const [id, r] of Object.entries(doc.pages)) {
    if (id === except) continue;
    for (const q of [r.path, r.page?.path]) if (q) heldNow.add(trimSlash(q));
  }
  if (heldNow.has(trimSlash(p))) fail("page.path.taken");
  if (paths.has(trimSlash(p)) && !own.has(trimSlash(p))) fail("page.path.taken");
  return p;
}

/* An id from the address's last folder, never one listed before: pg-press, then pg-press-2. */
function newId(path, doc, pages, hubEvents = []) {
  const { ids } = inUse(doc, pages, hubEvents);
  const slug = path.split("/").filter(Boolean).at(-1).slice(0, 40).replace(/-+$/, "");
  let id = `pg-${slug}`;
  for (let n = 2; ids.has(id); n++) id = `pg-${slug}-${n}`;
  return id;
}

/* A copy's blocks: the words and settings as they stand, each block with a new id. A block that had no anchor keeps
   its old id as one, so the page's own "#" links still land. */
function copyBlocks(blocks, id) {
  const stem = id.slice(3, 33).replace(/-+$/, "");
  return blocks.map((b, i) => ({ ...structuredClone(b), id: `b-${stem}-${i + 1}`, ...(b.anchor || !b.id ? {} : { anchor: b.id }) }));
}

/* ---------- sections within a page ---------- */

/* Pages whose sections never change here: the 404 page and the staff page itself. */
export const SECTION_FIXED = new Set(["pg-not-found", "pg-staff"]);
const HEADS = new Set(["pagehead", "hero", "eventhero"]);
/* A page's notices (the announcement strip and the pop-up): one of each kind to a page, so a
   notice is never copied into a second one — it is made below, edited, or taken off. */
const NOTICES = new Set(["announcement", "popup"]);
export const isOpening = (b) => HEADS.has(b?.type);
export const copyable = (type, block = null) => { const d = BLOCKS[type]; return type === "cards" ? block?.source !== "events" : !!d && !HEADS.has(type) && !NOTICES.has(type) && !(d.data || []).length && !d.client; };

/* What a section is called in a list: its first words, cut to 80 characters, or "" when it has none. */
export function sectionName(b) {
  const first = [b.title, b.text, ...(Array.isArray(b.body) ? b.body : [b.body])].find((x) => typeof x === "string" && x.trim());
  const v = clean(first);
  return v.length > 80 ? `${v.slice(0, 79)}…` : v;
}

/* Every block id in `current` (the page's blocks, made ones last), in the saved order; a block the order does not
   name goes after the nearest block before it in `current`. */
export function fullOrder(current, order) {
  if (!order) return [...current];
  const have = new Set(current);
  const out = order.filter((id) => have.has(id));
  const placed = new Set(out);
  current.forEach((id, i) => {
    if (placed.has(id)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) { const j = out.indexOf(current[k]); if (j >= 0) { at = j + 1; break; } }
    out.splice(at, 0, id);
    placed.add(id);
  });
  return out;
}

/* The sections a page's record makes join its blocks, before the words are laid, so their words save like any other. */
export function addMadeSections(doc, pages) {
  for (const p of pages) {
    const made = doc?.pages?.[p.id]?.sections?.made;
    if (made && Object.keys(made).length) p.blocks = [...(p.blocks || []), ...Object.values(made).map((b) => structuredClone(b))];
  }
}

/* Lay the order and take the retired sections off. The page keeps, unlisted, its full order and its retired blocks,
   for the staff page and the next change. */
function laySections(p, sec) {
  const all = p.blocks || [];
  const byId = new Map(all.map((b) => [b.id, b]));
  const full = fullOrder(all.map((b) => b.id), sec.order);
  const retired = new Set(sec.retired || []);
  p.blocks = full.filter((id) => !retired.has(id)).map((id) => byId.get(id));
  Object.defineProperty(p, "sectionOrder", { value: full, enumerable: false, configurable: true });
  Object.defineProperty(p, "retiredSections", { value: full.filter((id) => retired.has(id)).map((id) => byId.get(id)), enumerable: false, configurable: true });
}

/* Every link on the site: [{ from, href }], `from` naming the page and block it is in, or null for the menus and footer. */
export function siteLinks(site, pages) {
  const out = [];
  const walk = (node, from) => {
    if (Array.isArray(node)) { for (const x of node) walk(x, from); return; }
    if (!node || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (k === "href" && typeof v === "string") out.push({ from, href: v });
      else walk(v, from);
    }
  };
  for (const part of ["nav", "headerAction", "supportLine", "footer"]) walk(site?.[part], null);
  for (const p of pages) for (const b of p.blocks || []) walk(b, { page: p.id, path: p.path, block: b.id });
  return out;
}

/* The ids a section draws on the page: its anchor and every id or anchor inside it. */
function idsIn(b) {
  const ids = new Set([b.anchor || b.id]);
  /* Nearly every block renderer gives its heading the id `${b.id}-h` (text.mjs, cards.mjs,
     program.mjs and the rest), so a link to that heading lands on this section too (Q-3352). */
  if (b.id) ids.add(`${b.id}-h`);
  if (b.type === "questions") for (const g of b.groups || []) {
    ids.add(`${b.anchor || b.id}-${g.id}`);
    ids.add(`${b.anchor || b.id}-${g.id}-h`);
  }
  if (b.type === "program" && (b.disclosure || b.variant === "topics")) ids.add(`${b.anchor || b.id}-details`); // the topics list keeps the id open or folded (program.mjs)
  if (b.type === "expect" && b.disclosure && b.preview) ids.add(`${b.anchor || b.id}-preview`);
  const walk = (n) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== "object") return;
    for (const [k, v] of Object.entries(n)) { if ((k === "id" || k === "anchor") && typeof v === "string") ids.add(v); else walk(v); }
  };
  for (const [k, v] of Object.entries(b)) if (k !== "id" && k !== "anchor") walk(v);
  return ids;
}

/* Whether a link on the site lands on section `b` of page `p`: "#x" on the same page, or "<its address>#x". */
function linkedTo(b, p, links) {
  const ids = idsIn(b);
  return links.some(({ from, href }) => {
    const at = href.indexOf("#");
    if (at < 0 || !ids.has(href.slice(at + 1))) return false;
    const base = href.slice(0, at);
    if (from?.block === b.id && from?.page === p.id) return false;
    if (base === "") return from?.page === p.id;
    return base.startsWith("/") && linkKey(base) === linkKey(p.path || "");
  });
}

/* A copy's own ids: the block's and every id inside it, each new on the page, and no anchor carried over. */
function copySection(b, used, nested) {
  const base = b.id.slice(0, 55).replace(/-+$/, "");
  let k = 1;
  while (used.has(`${base}-c${k}`)) k++;
  const copy = structuredClone(b);
  copy.id = `${base}-c${k}`;
  delete copy.anchor;
  const rekey = (n) => {
    if (Array.isArray(n)) { n.forEach(rekey); return; }
    if (!n || typeof n !== "object") return;
    delete n.anchor;
    if (typeof n.id === "string") {
      const stem = n.id.slice(0, 41 - `-c${k}`.length - 3).replace(/-+$/, "");
      let id = `${stem}-c${k}`;
      for (let m = 2; nested.has(id); m++) id = `${stem}-c${k}-${m}`;
      nested.add(id);
      n.id = id;
    }
    for (const [key, v] of Object.entries(n)) if (key !== "id") rekey(v);
  };
  for (const [key, v] of Object.entries(copy)) if (key !== "id") rekey(v);
  if (copy.type === "questions") {
    const questions = new Map(b.items.map((q, i) => [q.id, copy.items[i].id]));
    for (const g of copy.groups || []) g.questionIds = g.questionIds.map(id => questions.get(id) || id);
  }
  return copy;
}

/* The full order with the retired sections put back after the section each followed before. */
function withRetired(visible, before, retired) {
  const out = [...visible];
  before.forEach((id, i) => {
    if (!retired.has(id)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) { const j = out.indexOf(before[k]); if (j >= 0) { at = j + 1; break; } }
    out.splice(at, 0, id);
  });
  return out;
}

function sectionChange(doc, change, ctx, { find, authored }) {
  const p = find(change.page);
  if (SECTION_FIXED.has(p.id) || !authored(p.id)) fail("section.fixed");
  if (stateOf(doc, p.id) === "retired") fail("page.retired");
  const r = (doc.pages[p.id] ||= { state: "live" });
  const sec = (r.sections ||= { made: {}, order: null, retired: [] });
  sec.made ||= {};
  sec.retired ||= [];
  const shown = p.blocks || [];
  const gone = p.retiredSections || [];
  const full = p.sectionOrder ? [...p.sectionOrder] : shown.map((b) => b.id);
  const used = new Set([...full, ...Object.keys(sec.made), ...sec.retired]);
  const nested = new Set([...shown, ...gone].flatMap((b) => [...idsIn(b)]));
  const visible = (id) => shown.find((b) => b.id === id);
  const named = (id) => visible(id) || (gone.some((b) => b.id === id) ? null : fail("section.unknown", 404));
  const after = (list, at, id) => { const i = list.indexOf(at); list.splice(i < 0 ? list.length : i + 1, 0, id); return list; };
  const lastOpening = shown.reduce((n, b, i) => (isOpening(b) ? i : n), -1);

  switch (change.action) {
    case "sectionAdd": {
      const kind = change.kind || "text";
      if (!["text", "banner", "popup"].includes(kind)) fail("section.kind");
      const stem = p.id.slice(3, 50).replace(/-+$/, "");
      let k = 1;
      while (used.has(`b-${stem}-s${k}`)) k++;
      const id = `b-${stem}-s${k}`;
      const at = change.after === undefined || change.after === null || change.after === "" ? shown.at(-1)?.id : change.after;
      const i = shown.findIndex((b) => b.id === at);
      if (at !== undefined && (i < 0 || i < lastOpening)) fail("section.after");
      if (kind !== "text") {
        /* A banner (the announcement strip) or a pop-up for this page only: one of its kind to a
           page, its words checked like any other words, an optional link whose words and address
           are both checked, and an optional start and end date and time (blank: always, until the
           notice is switched off or taken off). Where it sits in the order does not matter — the
           strip draws above the header and the pop-up over the page — it is kept in the order so
           the page's list stays one list. */
        const type = kind === "banner" ? "announcement" : "popup";
        if (shown.some((b) => b.type === type)) fail("section.notice");
        const text = clean(change.text);
        if (!text || editProblem(`page:${p.id}:${id}/text`, text, "")) fail("section.words");
        const label = clean(change.linkLabel);
        const href = String(change.linkHref ?? "").trim();
        let link = null;
        if (label || href) {
          if (!label || !href || editProblem(`page:${p.id}:${id}/link/label`, label, "") || linkProblem(href)) fail("section.link");
          link = { label, href };
        }
        const startsAt = String(change.startsAt ?? "").trim();
        const endsAt = String(change.endsAt ?? "").trim();
        if ((startsAt && !isDateTimeValue(startsAt)) || (endsAt && !isDateTimeValue(endsAt)) || (startsAt && endsAt && startsAt >= endsAt)) fail("section.window");
        sec.made[id] = { id, type, text, ...(link ? { link } : {}), ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}) };
        sec.order = after(full, at, id);
        return { doc, page: p.id, section: id };
      }
      const t = change.title === undefined || change.title === null ? "" : clean(change.title);
      if (t && (t.length > TITLE_MAX || editProblem(`page:${p.id}:${id}/title`, t, ""))) fail("section.title");
      const body = String(change.words ?? "").split(/\n\s*\n/).map(clean).filter(Boolean);
      if (!body.length || body.some((w, n) => editProblem(`page:${p.id}:${id}/body/${n}`, w, ""))) fail("section.words");
      sec.made[id] = { id, type: "text", ...(t ? { title: t } : {}), body };
      sec.order = after(full, at, id);
      return { doc, page: p.id, section: id };
    }
    case "sectionCopy": {
      const b = named(change.section) || fail("section.retired");
      if (isOpening(b)) fail("section.head");
      if (!copyable(b.type, b)) fail("section.kind");
      const copy = copySection(b, used, nested);
      sec.made[copy.id] = copy;
      sec.order = after(full, b.id, copy.id);
      return { doc, page: p.id, section: copy.id };
    }
    case "sectionOrder": {
      const want = change.order;
      const ids = shown.map((b) => b.id);
      if (!Array.isArray(want) || want.length !== ids.length || new Set(want).size !== want.length || want.some((id) => !ids.includes(id))) fail("section.order");
      shown.forEach((b, i) => { if (isOpening(b) && want[i] !== b.id) fail("section.order"); });
      sec.order = withRetired(want, full, new Set(sec.retired));
      return { doc, page: p.id };
    }
    case "sectionRetire": {
      const b = named(change.section) || fail("section.retired");
      if (isOpening(b)) fail("section.head");
      if (linkedTo(b, p, ctx.links || [])) fail("section.linked");
      sec.order = full;
      sec.retired = [...sec.retired, b.id];
      return { doc, page: p.id, section: b.id };
    }
    case "sectionBack": {
      if (visible(change.section)) fail("section.notRetired");
      named(change.section);
      /* The one-notice rule counts a restored notice too (Q-3352): a replacement made while
         the original was retired must not leave two notices of one kind on the page. */
      const back = gone.find((b) => b.id === change.section);
      if (back && NOTICES.has(back.type) && shown.some((b) => b.type === back.type)) fail("section.notice");
      sec.order = full;
      sec.retired = sec.retired.filter((id) => id !== change.section);
      return { doc, page: p.id, section: change.section };
    }
    default:
      return fail("pages.action", 400);
  }
}

export const SECTION_ACTIONS = new Set(["sectionAdd", "sectionCopy", "sectionOrder", "sectionRetire", "sectionBack"]);

/* The state a page is in: a record's, or live for a build page. */
export const stateOf = (doc, id) => doc.pages[id]?.state || "live";

/* Where Put Back returns a retired page's record: the state it was retired from, or, unsaid, live for a build page
   and a draft for a page made here (its record holds the whole page). */
export const backTo = (r) => (r?.retiredFrom === "draft" || r?.retiredFrom === "live" ? r.retiredFrom : r?.page ? "draft" : "live");

/* What the menu holds now, as the editor reorders it: [{ id, label, page?, children? }]. `nav` is the composed
   site's menu (the build's words, saved words and this document laid over it). */
export function menuOutline(nav) {
  return nav.map((top) => ({ id: top.id, label: top.label, ...(top.href ? { href: top.href } : {}),
    ...(top.children ? { children: top.children.map((c) => ({ id: c.id, label: c.label, href: c.href })) } : {}) }));
}

/* Apply one change. `ctx` = { pages: every page as composed now, in any state, with its current address; authored:
   the ids of the build's own page files; menu: the menu as composed now (menuOutline); offMenu: the entries that can
   be put back (layStructure); site: { name, description, built: the build's name }; places: the build's room records;
   media: the photo library's ids;
   redirected(path): whether a redirect line takes it; links: siteLinks() }. Returns { doc, page?, section? }: a new
   document, the old one untouched.
   Throws a Problem (code, status) when the change is not allowed; who may ask for it is the router's to check. */
export function applyChange(current, change, ctx) {
  const doc = structuredClone(current || emptyStructure());
  const { pages, site, redirected } = ctx;
  const find = (id) => pages.find((p) => p.id === id) || fail("page.unknown", 404);
  const authored = (id) => !!doc.pages[id]?.page || ctx.authored.has(id);
  const changeable = (id) => { find(id); if (FIXED_PAGES.has(id) || !authored(id)) fail("page.fixed"); return id; };

  if (SECTION_ACTIONS.has(change.action)) return sectionChange(doc, change, ctx, { find, authored });
  if (change.action === "settings") return settingsChange(doc, change);
  if (change.action === "room") return roomChange(doc, change, ctx);
  if (change.action === "event") return eventChange(doc, change, ctx);
  if (change.action === "ribbons") return ribbonsChange(doc, change);

  switch (change.action) {
    case "add":
    case "copy": {
      const t = title(change.title);
      const from = change.action === "copy" ? find(changeable(change.page)) : null;
      const path = newPath(change.path, doc, pages, redirected, { hubEvents: ctx.hubEvents });
      const id = newId(path, doc, pages, ctx.hubEvents);
      const page = from
        ? { ...structuredClone(from), id, path, title: t, blocks: copyBlocks(from.blocks || [], id) }
        : { schema: "bss.page/1", id, path, title: t, description: description(change.description ?? site.description), analytics: "public",
            blocks: [{ id: `b-${id.slice(3, 33).replace(/-+$/, "")}-1`, type: "pagehead", title: t }] };
      delete page.file;
      doc.pages[id] = { state: "draft", page };
      return { doc, page: id };
    }
    case "details": {
      const id = changeable(change.page);
      const r = (doc.pages[id] ||= { state: "live" });
      if (r.state === "retired") fail("page.retired");
      if (change.title !== undefined) r.title = title(change.title);
      if (change.description !== undefined) r.description = description(change.description);
      if (change.path !== undefined) {
        const was = find(id).path;
        const path = newPath(change.path, doc, pages, redirected, { except: id, hubEvents: ctx.hubEvents });
        if (path !== was) {
          r.oldPaths = [...new Set([...(r.oldPaths || []), was])].filter((p) => trimSlash(p) !== trimSlash(path));
          r.path = path;
        }
      }
      return { doc, page: id };
    }
    case "publish": {
      const id = changeable(change.page);
      const r = doc.pages[id];
      if (!r || r.state !== "draft") fail("page.notDraft");
      r.state = "live";
      if (change.group !== undefined && change.group !== null) {
        const label = title(change.label ?? bareTitle(clean(find(id).title), [site.built, site.name]));
        const entry = `nav-${id.slice(3)}`;
        const outline = change.menu || ctx.menu;
        const tree = outline.map((x) => ({ id: x.id, ...(x.children ? { children: x.children.map((c) => c.id) } : {}) }));
        if (change.group === "") tree.push({ id: entry });
        else {
          const g = tree.find((x) => x.id === change.group && x.children);
          if (!g) fail("menu.group");
          g.children.push(entry);
        }
        doc.entries[entry] = { label, page: id, group: change.group };
        doc.menu = tree;
        doc.removed = (doc.removed || []).filter((x) => x !== entry);
      }
      return { doc, page: id };
    }
    case "retire": {
      const id = changeable(change.page);
      const r = (doc.pages[id] ||= { state: "live" });
      if (r.state === "retired") fail("page.retired");
      if (change.to) {
        const to = find(change.to);
        if (to.id === id || stateOf(doc, to.id) !== "live") fail("page.retireTo");
        r.retiredTo = to.id;
      }
      r.retiredFrom = r.state;
      r.state = "retired";
      return { doc, page: id };
    }
    case "putBack": {
      const id = changeable(change.page);
      const r = doc.pages[id];
      if (r?.state !== "retired") fail("page.notRetired");
      r.state = backTo(r);
      delete r.retiredTo;
      delete r.retiredFrom;
      return { doc, page: id };
    }
    case "menu": {
      const known = new Map([...ctx.menu, ...(ctx.offMenu || [])].flatMap((x) => [[x.id, !!x.children], ...(x.children || []).map((c) => [c.id, false])]));
      const seen = new Set();
      const take = (id, group) => {
        if (typeof id !== "string" || !known.has(id) || seen.has(id) || known.get(id) !== group) fail("menu.entry");
        seen.add(id);
      };
      if (!Array.isArray(change.menu)) fail("menu.entry");
      const tree = change.menu.map((x) => {
        /* Children that are present but not a list are a refused change, not a
           throw (Q-1410). */
        if (x?.children != null && !Array.isArray(x.children)) fail("menu.entry");
        take(x?.id, Array.isArray(x?.children));
        if (!x.children) return { id: x.id };
        for (const c of x.children) take(c, false);
        return { id: x.id, children: [...x.children] };
      });
      /* Entries the editor could not show — a retired page's above all — are
         not this save's to drop (Q-1410): they are in neither the composed
         menu nor the put-back list, so the standing tree's entries outside
         the known set keep their places in the saved tree, at the top and
         inside their groups. */
      if (Array.isArray(doc.menu)) {
        const keepTop = (list, prior) => prior.forEach((p, i) => {
          if (!p || known.has(p.id) || list.some((x) => x.id === p.id)) return;
          list.splice(Math.min(i, list.length), 0, { id: p.id, ...(Array.isArray(p.children) ? { children: [...p.children] } : {}) });
        });
        keepTop(tree, doc.menu);
        for (const g of tree) {
          if (!Array.isArray(g.children)) continue;
          const pg = doc.menu.find((x) => x?.id === g.id);
          if (!Array.isArray(pg?.children)) continue;
          pg.children.forEach((cid, i) => {
            if (known.has(cid) || g.children.includes(cid)) return;
            g.children.splice(Math.min(i, g.children.length), 0, cid);
          });
        }
      }
      doc.menu = tree;
      doc.removed = [...known.keys()].filter((id) => !seen.has(id));
      return { doc };
    }
    default:
      return fail("pages.action", 400);
  }
}

/* Lay the document over the composed pages and menu, in place. Returns { pages: what visitors get, drafts, retired,
   moves: Map(address without its final "/" → { to: address | null, page }), offMenu: the entries taken off the menu
   that can be put back, [{ id, label, href?, group, children? }], `group` the group each goes back to ("" the top) }. */
export function layStructure(doc, { site, pages }) {
  const s = doc || emptyStructure();
  const recs = s.pages || {};
  const live = [], drafts = [], retired = [];
  for (const p of pages) {
    const r = recs[p.id];
    if (r?.sections) laySections(p, r.sections);
    if (r?.path) p.path = r.path;
    if (r?.title) p.title = r.title;
    if (r?.description !== undefined) p.description = r.description;
    const state = r?.state || "live";
    (state === "live" ? live : state === "draft" ? drafts : retired).push(p);
  }
  const at = new Map(live.map((p) => [trimSlash(p.path || ""), p]));
  const moves = new Map();
  const moveTo = (from, to, page) => { const k = trimSlash(from); if (!at.has(k)) moves.set(k, { to, page }); };
  for (const p of live) for (const old of recs[p.id]?.oldPaths || []) moveTo(old, p.path, p.id);
  for (const p of retired) {
    const r = recs[p.id] || {};
    const to = r.retiredTo ? live.find((x) => x.id === r.retiredTo)?.path || null : null;
    for (const old of [p.path, ...(r.oldPaths || [])]) if (old) moveTo(old, to, p.id);
  }
  const menu = layMenu(site.nav || [], s, { live, moves, gone: new Set([...drafts, ...retired].map((p) => trimSlash(p.path || ""))) });
  site.nav = menu.tree;
  return { pages: live, drafts, retired, moves, offMenu: menu.off };
}

function layMenu(nav, s, { live, moves, gone }) {
  const flat = new Map();
  const home = new Map(); // entry → the group the build puts it in ("" for the top)
  /* Children that are present but not a list read as none (Q-1410): a
     malformed saved tree must not throw here. */
  const kids = (x) => (Array.isArray(x?.children) ? x.children : []);
  for (const top of nav) {
    flat.set(top.id, top);
    home.set(top.id, "");
    for (const c of kids(top)) { flat.set(c.id, c); home.set(c.id, top.id); }
  }
  const byId = new Map(live.map((p) => [p.id, p]));
  for (const [id, e] of Object.entries(s.entries || {})) {
    const p = byId.get(e.page);
    if (p) flat.set(id, { id, label: e.label, href: p.path });
  }
  const removed = new Set(s.removed || []);
  let tree;
  if (s.menu) {
    const named = new Set(s.menu.flatMap((x) => [x.id, ...kids(x)]));
    tree = s.menu.filter((x) => flat.has(x.id)).map((x) => ({ ...flat.get(x.id), ...(Array.isArray(x.children) ? { children: x.children.filter((c) => flat.has(c)).map((c) => flat.get(c)) } : {}) }));
    // what a later build added, where the build put it: a new entry takes the
    // place the build gives it among the entries already standing — after the
    // nearest earlier build sibling the tree holds, else before the nearest
    // later one — never simply the end.
    const place = (list, buildList, entry) => {
      const at = buildList.findIndex((x) => x.id === entry.id);
      for (let i = at - 1; i >= 0; i--) { const j = list.findIndex((x) => x.id === buildList[i].id); if (j >= 0) { list.splice(j + 1, 0, entry); return; } }
      for (let i = at + 1; i < buildList.length; i++) { const j = list.findIndex((x) => x.id === buildList[i].id); if (j >= 0) { list.splice(j, 0, entry); return; } }
      list.push(entry);
    };
    for (const top of nav) {
      if (!named.has(top.id) && !removed.has(top.id)) place(tree, nav, { ...top, ...(top.children ? { children: [] } : {}) });
      for (const c of kids(top)) {
        if (named.has(c.id) || removed.has(c.id)) continue;
        const g = tree.find((x) => x.id === top.id && x.children);
        if (g) place(g.children, kids(top), c);
      }
    }
  } else {
    tree = nav.map((top) => ({ ...top, ...(top.children ? { children: [...top.children] } : {}) }));
  }
  const fix = (item) => {
    if (!item.href) return item;
    const k = linkKey(item.href);
    if (gone.has(k)) return null;
    const m = moves.get(k);
    if (m) {
      if (!m.to) return null;
      /* The move replaces the address only (Q-3352): the link's own query and fragment ride along. */
      const suffix = String(item.href).match(/[?#].*$/)?.[0] || "";
      return { ...item, href: suffix && !/[?#]/.test(m.to) ? m.to + suffix : m.to };
    }
    return item;
  };
  const laid = tree
    .map((x) => (x.children ? { ...x, children: x.children.map(fix).filter(Boolean) } : fix(x)))
    .filter((x) => x && (!x.children || x.children.length || x.href));
  return { tree: laid, off: offMenu({ flat, home, removed, entries: s.entries || {}, fix }) };
}

/* The entries taken off the menu that can come back: an entry whose page is a draft, retired or gone is not offered.
   A group that is off carries its entries that are off; each other entry names the group it goes back to. */
function offMenu({ flat, home, removed, entries, fix }) {
  const off = [...flat.keys()].filter((id) => removed.has(id));
  const groupOf = (id) => home.get(id) ?? entries[id]?.group ?? "";
  const link = (id) => { const x = fix(flat.get(id)); return x && x.href ? { id, label: x.label, href: x.href } : null; };
  const groups = new Map();
  for (const id of off) {
    if (!flat.get(id).children) continue;
    const children = off.filter((c) => !flat.get(c).children && groupOf(c) === id).map(link).filter(Boolean);
    if (children.length) groups.set(id, { id, label: flat.get(id).label, group: "", children });
  }
  return off.flatMap((id) => {
    if (flat.get(id).children) return groups.has(id) ? [groups.get(id)] : [];
    if (groups.has(groupOf(id))) return [];
    const x = link(id);
    return x ? [{ ...x, group: groupOf(id) }] : [];
  });
}
