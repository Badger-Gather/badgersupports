/* The records file: the staff page's saved records — the site's settings, the feeling check-in's
 * set, rooms' words and photos, and whole Hub events (src/shared/structure.mjs) — carried to a
 * publish as one file, the way the edits file carries saved words (netlify/lib/edits.mjs).
 *
 * The staff page is where these records are made and changed; the structure document there is
 * their live home. The shipped files (content/site.json, content/widgets/mood.json,
 * content/places/, content/hub-events.json) are the site's bootstrap and recovery copy, and a
 * publish writes the saved records back into them (ops/write-back.mjs), so the files hold the
 * same records the staff page holds. A record the files cannot take — a room whose file is
 * gone, a step the file's room does not have, an event that no longer passes its check — is a
 * problem named here, never a record quietly left behind: the write-back stops on it, and a
 * build that finds the records file still standing stops too (ops/build.mjs).
 *
 * Pure: no files, no database, no clock. The files are read and written by ops/write-back.mjs;
 * the bundle is made by netlify/lib/structure.mjs (recordsFile).
 */

import { ROOM_LIMITS, SETTINGS_KEYS, SETTING_CHECKS, cleanHubEvent, cleanRibbons, layRibbons, checkRoomValues, hubEventAddressProblem } from "./structure.mjs";

export const RECORDS_SCHEMA = "bss.records/1";

const ROOM_FIELDS = new Set([...Object.keys(ROOM_LIMITS), "steps"]);
const STEP_FIELDS = new Set(["text", "photo"]);
const TOP_FIELDS = new Set(["schema", "version", "settings", "mood", "rooms", "events", "ribbons"]);

/* Two JSON values, equal when they say the same thing: object keys in any order, lists in order. */
export function sameJson(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
}

const isRecord = (x) => !!x && typeof x === "object" && !Array.isArray(x);

/* The bundle's own shape, as problems: a file that is not a records file, or one carrying a
   record kind or field this write-back does not know, is refused whole rather than half-read. */
export function recordsShapeProblems(bundle) {
  if (!isRecord(bundle)) return ["the records file is not a records file (it does not hold an object)"];
  const problems = [];
  if (bundle.schema !== RECORDS_SCHEMA) problems.push(`the records file's schema is ${JSON.stringify(bundle.schema)}, not ${RECORDS_SCHEMA}`);
  for (const k of Object.keys(bundle)) if (!TOP_FIELDS.has(k)) problems.push(`the records file carries "${k}", which is not part of a records file`);
  if (bundle.settings !== undefined) {
    if (!isRecord(bundle.settings)) problems.push("the records file's settings are not an object");
    else for (const k of Object.keys(bundle.settings)) if (k === "moodCheckin" || !SETTINGS_KEYS.includes(k)) problems.push(`the records file's settings carry "${k}", which is not a site setting (the feeling check-in's set travels as the file's mood)`);
  }
  if (bundle.mood !== undefined && (!isRecord(bundle.mood) || !Array.isArray(bundle.mood.moods) || !bundle.mood.moods.length)) problems.push("the records file's mood does not hold its set of feelings");
  if (bundle.rooms !== undefined && !isRecord(bundle.rooms)) problems.push("the records file's rooms are not an object");
  if (bundle.events !== undefined && !isRecord(bundle.events)) problems.push("the records file's events are not an object");
  if (bundle.ribbons !== undefined && !Array.isArray(bundle.ribbons)) problems.push("the records file's ribbons are not a list");
  return problems;
}

/* content/site.json with the saved settings written into it: each at the place the file keeps
   it — the accessibility email in the footer, the rest at the top. Nothing else moves. */
export function siteWithSettings(site, settings) {
  const out = structuredClone(site);
  for (const k of SETTINGS_KEYS) {
    if (k === "moodCheckin" || settings?.[k] === undefined) continue;
    if (k === "accessibilityEmail") out.footer = { ...(out.footer || {}), accessibilityEmail: settings[k] };
    else out[k] = settings[k];
  }
  return out;
}

/* content/widgets/mood.json with the saved set of feelings in it; the rest of the file stands. */
export function moodWithSet(mood, saved) {
  return { ...structuredClone(mood), moods: structuredClone(saved.moods) };
}

/* One room's file record with its saved words and steps' words and photos laid over it: only
   the fields a save may hold (src/shared/structure.mjs) move; the room's id, links, aliases,
   published flag and its steps' number and order stay the file's. A saved step the file's room
   does not have is left out here and named by writeBackProblems. */
export function placeWithRoom(place, saved) {
  const out = structuredClone(place);
  for (const k of Object.keys(ROOM_LIMITS)) if (saved?.[k] !== undefined) out[k] = saved[k];
  if (saved?.steps) for (const s of out.steps || []) {
    const o = saved.steps[s.id];
    if (!o) continue;
    if (o.text !== undefined) s.text = o.text;
    if (o.photo !== undefined) s.photo = o.photo;
  }
  return out;
}

/* A saved event record as it stands in the file: the record whole, in the file record's own key
   order where it has one, with any key the file carries that the record does not left standing. */
function recordForFile(cleaned, old) {
  const out = {};
  if (old) for (const k of Object.keys(old)) if (k in cleaned) out[k] = cleaned[k];
  for (const [k, v] of Object.entries(cleaned)) if (!(k in out)) out[k] = v;
  if (old) for (const k of Object.keys(old)) if (!(k in cleaned)) out[k] = old[k];
  return out;
}

/* content/hub-events.json with the saved events written into it: a saved record replaces the
   file's with its id, and one the file does not hold is added at the end. The file's own words
   about itself and every record the staff page has not saved stand as they were. */
export function hubWithEvents(hub, events) {
  const out = structuredClone(hub);
  const list = [...(out.events || [])];
  const at = new Map(list.map((e, i) => [e.id, i]));
  for (const [id, rec] of Object.entries(events || {})) {
    if (at.has(id)) list[at.get(id)] = recordForFile(rec, list[at.get(id)]);
    else { list.push(recordForFile(rec, null)); at.set(id, list.length - 1); }
  }
  out.events = list;
  return out;
}

/* The ribbons page (content/pages/ribbons.json) with the saved set laid over its gallery
   block: the block's items and meanings rebuilt from the set, in the set's order; every other
   block and word of the page stands as it was. */
export function pageWithRibbons(page, saved) {
  const out = structuredClone(page);
  const block = (out.blocks || []).find((b) => b.type === "ribbons");
  if (block) Object.assign(block, layRibbons(block, saved));
  return out;
}

/* The files as a tree of records: { site, mood, hub, places: { "<room id>": record } }.
   applyRecords returns the same shape with the bundle's records written in. */
export function applyRecords(files, bundle) {
  const out = { site: files.site, mood: files.mood, hub: files.hub, places: { ...files.places }, ribbonPage: files.ribbonPage };
  if (bundle.settings) out.site = siteWithSettings(files.site, bundle.settings);
  if (bundle.mood) out.mood = moodWithSet(files.mood, bundle.mood);
  if (bundle.rooms) for (const [id, saved] of Object.entries(bundle.rooms)) if (out.places[id]) out.places[id] = placeWithRoom(out.places[id], saved);
  if (bundle.events) out.hub = hubWithEvents(files.hub, bundle.events);
  if (bundle.ribbons && files.ribbonPage) out.ribbonPage = pageWithRibbons(files.ribbonPage, bundle.ribbons);
  return out;
}

/* Can every record in the bundle be written into these files? The problems, named one by one:
   a room with no file, a saved step the file's room does not have, a field no save may hold,
   a room value that no longer passes the check a save is held to (checkRoomValues),
   an event that no longer passes the check a save is held to (cleanHubEvent) — and a setting
   or a feeling that no longer passes the check a save is held to (SETTING_CHECKS), so a value
   the staff page would refuse is never written into the files standing as the recovery copy. */
export function writeBackProblems(files, bundle, { media = null, places = null } = {}) {
  const problems = recordsShapeProblems(bundle);
  if (problems.length || !isRecord(bundle)) return problems;
  for (const k of Object.keys(bundle.settings || {})) {
    try { SETTING_CHECKS[k](bundle.settings[k]); }
    catch (e) { problems.push(`the site settings: the saved "${k}" does not pass the check a save would run (${e.code || e.message})`); }
  }
  if (bundle.mood) {
    try { SETTING_CHECKS.moodCheckin(bundle.mood); }
    catch (e) { problems.push(`the feeling check-in's set: the saved set does not pass the check a save would run (${e.code || e.message})`); }
  }
  for (const [id, saved] of Object.entries(bundle.rooms || {})) {
    const place = files.places?.[id];
    if (!place) { problems.push(`room "${id}": there is no content/places/${id}.json, so its saved words have nowhere to be written`); continue; }
    if (!isRecord(saved)) { problems.push(`room "${id}": its saved words are not an object`); continue; }
    for (const k of Object.keys(saved)) if (!ROOM_FIELDS.has(k)) problems.push(`room "${id}": the saved words carry "${k}", which is not one of a room's words`);
    for (const [sid, step] of Object.entries(saved.steps || {})) {
      if (!isRecord(step) || Object.keys(step).some((k) => !STEP_FIELDS.has(k))) { problems.push(`room "${id}": the saved words for step "${sid}" carry more than its text and photo`); continue; }
      if (!(place.steps || []).some((s) => s.id === sid)) problems.push(`room "${id}": the saved words name step "${sid}", which the room in content/places/${id}.json does not have`);
    }
    /* The values themselves, held to the save's own checks (Q-1414): the field
       names and step ids above say nothing about whether a word is within its
       limit or a photo is in the library. */
    try { checkRoomValues(saved, { media }); }
    catch (e) { problems.push(`room "${id}": the saved words do not pass the check a save would run (${e.code || e.message})`); }
  }
  const eventPaths = new Map();
  for (const e of files.hub?.events || []) if (e?.id && e?.path) eventPaths.set(String(e.path).replace(/\/+$/, ""), e.id);
  for (const [id, rec] of Object.entries(bundle.events || {})) {
    if (!isRecord(rec) || rec.id !== id) { problems.push(`event "${id}": the saved record does not carry its own id`); continue; }
    let cleaned = null;
    try { cleaned = cleanHubEvent(rec, { media, places }); }
    catch (e) { problems.push(`event "${id}": the saved record no longer passes its check (${e.code || e.message}), so it cannot be written into content/hub-events.json`); continue; }
    /* The save's own id and address rules, which the field check above does not
       apply: a bundle record is promised to be exactly what a save would have
       written, so an id or address no save could produce is a problem here,
       and so is an address another event already holds. */
    const addressProblem = hubEventAddressProblem(cleaned);
    if (addressProblem) { problems.push(`event "${id}": ${addressProblem}, so it cannot be written into content/hub-events.json`); continue; }
    const holder = eventPaths.get(String(cleaned.path).replace(/\/+$/, ""));
    if (holder !== undefined && holder !== id) { problems.push(`event "${id}": its address is already held by event "${holder}", so it cannot be written into content/hub-events.json`); continue; }
    eventPaths.set(String(cleaned.path).replace(/\/+$/, ""), id);
  }
  if (bundle.ribbons !== undefined) {
    if (!files.ribbonPage || !(files.ribbonPage.blocks || []).some((b) => b.type === "ribbons")) problems.push("the ribbons: there is no ribbons block in content/pages/ribbons.json, so the saved set has nowhere to be written");
    else { try { cleanRibbons(bundle.ribbons); } catch (e) { problems.push(`the ribbons: the saved set no longer passes its check (${e.code || e.message}), so it cannot be written into content/pages/ribbons.json`); } }
  }
  return problems;
}

/* The records the files do not yet hold as the bundle says, each with the file it belongs in:
   after a write-back this list is empty, and a build reads it to refuse a records file that was
   never written back. An event is compared as the site draws it (cleanHubEvent on both sides),
   so a file record that merely spells the same record differently is not stale. */
export function staleRecords(files, bundle, { media = null, places = null } = {}) {
  if (!isRecord(bundle)) return [{ kind: "file", label: "the records file itself, which cannot be read" }];
  const stale = [];
  if (bundle.settings && !sameJson(siteWithSettings(files.site, bundle.settings), files.site)) stale.push({ kind: "settings", label: "the site settings (content/site.json)" });
  if (bundle.mood && !sameJson(files.mood?.moods, bundle.mood.moods)) stale.push({ kind: "mood", label: "the feeling check-in's set (content/widgets/mood.json)" });
  for (const [id, saved] of Object.entries(bundle.rooms || {})) {
    const place = files.places?.[id];
    if (!place || !sameJson(placeWithRoom(place, saved), place)) stale.push({ kind: "room", id, label: `room "${id}" (content/places/${id}.json)` });
  }
  for (const [id, rec] of Object.entries(bundle.events || {})) {
    const held = (files.hub?.events || []).find((e) => e.id === id);
    let same = false;
    if (held) {
      try { same = sameJson(cleanHubEvent(held, { media, places }), cleanHubEvent(rec, { media, places })); }
      catch { same = false; }
    }
    if (!same) stale.push({ kind: "event", id, label: `event "${id}" (content/hub-events.json)` });
  }
  if (bundle.ribbons) {
    if (!files.ribbonPage || !sameJson(pageWithRibbons(files.ribbonPage, bundle.ribbons), files.ribbonPage)) stale.push({ kind: "ribbons", label: "the ribbons (content/pages/ribbons.json)" });
  }
  return stale;
}
