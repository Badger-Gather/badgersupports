/* The page structure's store: every version of the document src/shared/structure.mjs describes, one row each in
 * site_structure (migration 008), newest last. The newest row is the structure now; rows are never changed or
 * deleted, so any version can be brought back. A change names the version it started from and is refused (409)
 * when another landed first, rather than overwrite it unseen. A change is published like a saved word: the router
 * writes the next revision (published.mjs), which carries the structure to the page function.
 *
 * Restoring a published revision writes its words and its structure again as the newest, through the same checks
 * as a save. It never deletes a page: a page made since that revision is retired, so its id is never given again.
 */

import { one, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { editableFor, revisionEdits, original, problemFor } from "./edits.mjs";
import { redirectFor } from "./pages.mjs";
import { emptyStructure, applyChange, isProblem, menuOutline, stateOf, backTo, siteLinks, sectionName, isOpening, copyable, bareTitle, laySettings, layMood, layRooms, roomFields, ROOM_LIMITS, STEP_TEXT_MAX, layHubEvents, hubEventFields, cleanHubEvent, cleanRibbons, ribbonFields, layRibbons, RIBBON_LIMITS, checkedMood, SETTINGS_KEYS, FIXED_PAGES, SECTION_FIXED } from "../../src/shared/structure.mjs";
import { RECORDS_SCHEMA, sameJson } from "../../src/shared/records.mjs";
import { variantName, variantWidths } from "../../src/render/media.mjs";
import { EVENT_LIMITS } from "../../src/render/hubevents.mjs";
import { RIBBON_ORDER } from "../../src/render/blocks/ribbons.mjs";
import { ICONS } from "../../src/render/icons.mjs";
import { composeSite } from "../../src/render/site.mjs";
import { chicagoDate } from "../../src/render/context.mjs";

const parse = (d) => (typeof d === "string" ? JSON.parse(d) : d);

/* { version, doc }: version "0" and an empty document before any change. `q` is a transaction's handle, or the pool. */
export async function structureNow(q = { one }) {
  const row = await q.one("SELECT id, doc FROM site_structure ORDER BY id DESC LIMIT 1");
  return row ? { version: String(row.id), doc: parse(row.doc) } : { version: "0", doc: emptyStructure() };
}

/* The newest saved-word row, the other half of what a restore must find unchanged. */
const stampNow = async (q = { one }) => Number((await q.one("SELECT max(id) AS id FROM content_edit_history"))?.id || 0);
/* What a restore names as the state it started from. */
export const restoreToken = async () => `${(await structureNow()).version}:${await stampNow()}`;

/* The site as saved now, published or not: every saved word and the structure now, drafts included. */
export async function siteAsSaved(doc) {
  const snap = serverContent().render;
  if (!snap) throw new HttpError(503, "pages.unavailable");
  return composeSite(snap, await revisionEdits(doc), doc, null, chicagoDate());
}

/* The site's settings as drawn at structure `doc`: the build's, with that version's saved ones laid over them. */
function settingsAt(doc) {
  const c = serverContent();
  const s = laySettings(structuredClone(c.render?.floor?.site || c.site), doc.settings);
  return { name: s.name, description: s.description, accessibilityEmail: s.footer?.accessibilityEmail ?? null, safetyExitUrl: s.safetyExitUrl ?? null, craftPhotoCount: s.craftPhotoCount ?? null, craftLayout: s.craftLayout ?? null };
}

/* The feeling check-in's set as drawn at structure `doc`: the build's (content/widgets/mood.json), with
   that version's saved feelings laid over them — what the staff page's Feeling Check-In part edits. */
function moodAt(doc) {
  const mood = layMood(serverContent().mood, doc.settings);
  return { moods: (mood?.moods || []).map((m) => ({ id: m.id, emoji: m.emoji, label: m.label, color: m.color, messages: [...(m.messages || [])] })) };
}

/* The photo library's ids, the set a step's photo is checked against. */
const libraryIds = (c = serverContent()) => new Set((c.media?.items || []).map((m) => m.id));

/* The room records as drawn at structure `doc`: the build's, with that version's saved words and photos laid over. */
function roomsAt(doc) {
  const c = serverContent();
  return layRooms(c.render?.places || {}, doc.rooms, { media: libraryIds(c) });
}

/* The rooms part of the staff page: every room's words and its steps' words and photos as drawn now, the version they
   belong to, the library photos a step may show (each with a small picture to know it by), and each word's limit. */
export async function roomsList() {
  const { version, doc } = await structureNow();
  const c = serverContent();
  if (!c.render) throw new HttpError(503, "pages.unavailable");
  const rooms = Object.values(roomsAt(doc)).map(roomFields).sort((a, b) => a.name.localeCompare(b.name));
  const photos = (c.media?.items || []).filter((m) => /^m-/.test(m.id) && m.sha256 && m.width)
    .map((m) => ({ id: m.id, alt: m.alt || "", src: `/media/${variantName(m, variantWidths(m)[0], "jpg")}` }));
  return { version, rooms, photos, limits: { ...ROOM_LIMITS, text: STEP_TEXT_MAX } };
}

/* The library photos a photo value may take (WF89-83): the same list the rooms and events
   parts are given, for the edit box's photo picker. */
export function mediaLibrary(c = serverContent()) {
  return (c.media?.items || []).filter((m) => /^m-/.test(m.id) && m.sha256 && m.width)
    .map((m) => ({ id: m.id, alt: m.alt || "", src: `/media/${variantName(m, variantWidths(m)[0], "jpg")}` }));
}

/* The Hub events as drawn at structure `doc`: the build's records (content/hub-events.json), with
   that version's saved records laid over them. */
function eventsAt(doc) {
  const c = serverContent();
  return layHubEvents(c.render?.hubEvents || [], doc.events, { media: libraryIds(c), places: c.render?.places || {} });
}

/* The Hub Events part of the staff page: every event as drawn now, the version the list belongs to,
   the library photos an event may show (each with a small picture to know it by), the published
   rooms an event's directions may name, the icons a highlight may carry, and each word's limit. */
export async function eventsList() {
  const { version, doc } = await structureNow();
  const c = serverContent();
  if (!c.render) throw new HttpError(503, "pages.unavailable");
  const events = eventsAt(doc).map(hubEventFields);
  const photos = (c.media?.items || []).filter((m) => /^m-/.test(m.id) && m.sha256 && m.width)
    .map((m) => ({ id: m.id, alt: m.alt || "", src: `/media/${variantName(m, variantWidths(m)[0], "jpg")}` }));
  const places = Object.values(c.render.places || {}).filter((p) => p.published).map((p) => ({ id: p.id, name: p.name || p.id }));
  return { version, events, photos, places, icons: ICONS, limits: EVENT_LIMITS };
}

/* The build's ribbons gallery block: the seed every saved set is laid over. */
function ribbonsSeedBlock(c = serverContent()) {
  return (c.render?.floor?.pages || []).find((p) => p.id === "pg-ribbons")?.blocks?.find((b) => b.type === "ribbons") || null;
}

/* The ribbon set as drawn at structure `doc`: the build's (content/pages/ribbons.json), with
   that version's saved set laid over it. */
function ribbonsAt(doc) {
  const block = ribbonsSeedBlock();
  if (!block) return [];
  return ribbonFields(doc.ribbons ? layRibbons(block, doc.ribbons) : block);
}

/* The Ribbons part of the staff page: every ribbon as drawn now, the version the list belongs
   to, the tones the artwork can be drawn in, and each word's limit. */
export async function ribbonsList() {
  const { version, doc } = await structureNow();
  const c = serverContent();
  if (!c.render) throw new HttpError(503, "pages.unavailable");
  return { version, ribbons: ribbonsAt(doc), tones: RIBBON_ORDER, limits: RIBBON_LIMITS };
}

/* A page's title as the staff page lists it: without the site's name, the build's or the current one. */
const listedTitle = (p, site) => bareTitle(p.title, [site.built?.name, site.name], { first: p.id === "pg-home" });

/* The editor's list: every page the build's files or the staff page made, with its state, the menu, the entries
   taken off it that can be put back, and the site's settings: as drawn now (`site`) and as saved (`settings`, only
   the keys a publisher saved). */
export async function pagesList() {
  const { version, doc } = await structureNow();
  const site = await siteAsSaved(doc);
  const shortTitle = (t, id) => listedTitle({ title: t, id }, site.site);
  const pages = site.all
    .filter((p) => site.authored.has(p.id) || doc.pages[p.id]?.page)
    .map((p) => ({ id: p.id, path: p.file ? `/${p.file}` : p.path, title: shortTitle(p.title, p.id), description: p.description || "",
      state: stateOf(doc, p.id), made: !!doc.pages[p.id]?.page, fixed: FIXED_PAGES.has(p.id), sections: !SECTION_FIXED.has(p.id),
      ...(stateOf(doc, p.id) === "retired" ? { back: backTo(doc.pages[p.id]) } : {}) }));
  return { version, menu: menuOutline(site.site.nav), offMenu: site.offMenu, pages, site: settingsAt(doc), settings: doc.settings || {}, moodCheckin: moodAt(doc) };
}

/* One page's sections for the editor: those on the page in order, and the retired ones, each with its id, kind, first
   words, whether it is the page's opening and whether it may be copied. */
export async function sectionsList(pageId) {
  const { version, doc } = await structureNow();
  const site = await siteAsSaved(doc);
  const p = site.all.find((x) => x.id === pageId);
  if (!p || !(site.authored.has(p.id) || doc.pages[p.id]?.page)) throw new HttpError(404, "page.unknown");
  const one = (b) => ({ id: b.id, type: b.type, name: sectionName(b), head: isOpening(b), copy: copyable(b.type, b) });
  return {
    version, fixed: SECTION_FIXED.has(p.id),
    page: { id: p.id, title: listedTitle(p, site.site), path: p.path, state: stateOf(doc, p.id) },
    sections: (p.blocks || []).map(one), retired: (p.retiredSections || []).map(one),
  };
}

/* The scope a change needs, from the state of the page it names: words and drafts are an editor's (site.edit); what
   visitors can reach, the menu, a live page's address and bringing back a version are a publisher's (site.publish).
   A page's sections are words too, but taking one off a live page is a publisher's, as retiring the page is. Putting a
   page back follows where it goes back to: on the site, a publisher's; as a draft, an editor's. The site's
   settings are a publisher's, draft or not: every page's title and footer change with them; so are a room's words
   and photos, which show on its page, the list of rooms and every event held there. */
export function scopeFor(change, doc) {
  const draft = change.page && doc.pages[change.page]?.state === "draft";
  switch (change.action) {
    case "add": case "copy": return "site.edit";
    case "sectionAdd": case "sectionCopy": case "sectionOrder": case "sectionBack": return "site.edit";
    case "sectionRetire": return draft ? "site.edit" : "site.publish";
    case "details": return change.path !== undefined && !draft ? "site.publish" : "site.edit";
    case "retire": return draft ? "site.edit" : "site.publish";
    case "putBack": return backTo(doc.pages[change.page]) === "draft" ? "site.edit" : "site.publish";
    case "settings": return "site.publish";
    case "room": return "site.publish";
    case "event": return "site.publish";
    case "ribbons": return "site.publish";
    default: return "site.publish";
  }
}

/* Apply one change for `who`, after `allow(scope, who)` has said they may. The scope is classified
   from the same snapshot the change is applied from, and `allow` is awaited: it may run a further
   gate for that scope (the router runs the publish gate for a publish-level change) and return the
   person the change is written for, narrowed by the gate. Binding the gate to this snapshot is
   what keeps a change that turns publish-level between an earlier read and this one from slipping
   past the gate on scope possession alone (Q-1469). Returns { version, page?, section? }. A stale
   change is refused 409 with the version now; a stale settings change also carries the settings as saved at that
   version, and a stale room change that room as saved at it, so the staff page can show them before a second save
   replaces them knowingly. */
export async function changeStructure(who, change, allow) {
  const before = await structureNow();
  who = (await allow(scopeFor(change, before.doc), who)) || who;
  const roomNow = (doc) => { const p = change.action === "room" && typeof change.room === "string" ? roomsAt(doc)[change.room] : null; return p ? { room: roomFields(p) } : {}; };
  const eventsNow = (doc) => (change.action === "event" ? { events: eventsAt(doc).map(hubEventFields) } : {});
  const ribbonsNow = (doc) => (change.action === "ribbons" ? { ribbons: ribbonsAt(doc) } : {});
  const stale = (now) => new HttpError(409, "pages.conflict", { current: now.version, ...(change.action === "settings" ? { site: settingsAt(now.doc) } : {}), ...roomNow(now.doc), ...eventsNow(now.doc), ...ribbonsNow(now.doc) });
  if (String(change.expected) !== before.version) throw stale(before);
  const c = serverContent();
  const site = await siteAsSaved(before.doc);
  let out;
  try {
    out = applyChange(before.doc, change, {
      pages: site.all, authored: site.authored, menu: menuOutline(site.site.nav), offMenu: site.offMenu,
      site: { name: site.site.name, description: site.site.description, built: site.site.built?.name }, redirected: (p) => !!redirectFor(c, p),
      links: siteLinks(site.site, site.pages.concat(site.drafts)), places: c.render?.places || {}, media: libraryIds(c),
      hubEvents: c.render?.hubEvents || [],
    });
  } catch (e) {
    if (isProblem(e)) throw new HttpError(e.status, e.code);
    throw e;
  }
  const version = await tx(async (t) => {
    await t.query("LOCK TABLE site_structure IN EXCLUSIVE MODE");
    const now = await structureNow(t);
    if (now.version !== before.version) throw stale(now);
    const row = await t.one(
      "INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, $2, $3, $4, $5) RETURNING id",
      [JSON.stringify(out.doc), change.action, out.page || null, who.sub, who.name]);
    return String(row.id);
  });
  return { version, page: out.page, section: out.section, event: out.event };
}

/* The structure a restore writes: the revision's, with every page and section made since it retired rather than
   dropped, so no id is given twice. */
function restoredDoc(theirs, ours) {
  const doc = structuredClone(theirs || emptyStructure());
  for (const [id, r] of Object.entries(ours.pages)) {
    if (r.page && !doc.pages[id]) doc.pages[id] = { state: "retired", page: r.page, ...(r.path ? { path: r.path } : {}), ...(r.oldPaths ? { oldPaths: r.oldPaths } : {}) };
    for (const [bid, b] of Object.entries(r.sections?.made || {})) {
      const sec = ((doc.pages[id] ||= { state: "live" }).sections ||= { made: {}, order: null, retired: [] });
      sec.made ||= {};
      sec.retired ||= [];
      if (sec.made[bid]) continue;
      sec.made[bid] = b;
      sec.retired.push(bid);
    }
  }
  return doc;
}

/* Bring back published revision `revision` as the newest: each place whose words differ is saved again (with its
   history row, as a save is), and the structure is written again, all in one transaction. A value the build no longer
   accepts stays as it is and is counted. `expected` is restoreToken() as the editor read it. */
export async function restoreRevision(who, revision, expected) {
  /* Everything is read and decided inside the transaction, after both tables are locked (T14-M17):
     the change list used to be computed from reads taken before the transaction, while the token check
     inside locked only site_structure — an edit save committing after that check (a save locks only its
     own row) was overwritten by the restore's precomputed writes, with the wrong previous value recorded.
     Locking content_edits EXCLUSIVE makes a save wait (its row lock and its inserts conflict), and
     recomputing from the locked state means the token, the words compared and the previous values
     recorded are all the state the restore actually replaces. */
  const version = await tx(async (t) => {
    await t.query("LOCK TABLE site_structure IN EXCLUSIVE MODE");
    await t.query("LOCK TABLE content_edits IN EXCLUSIVE MODE");
    const s = await structureNow(t);
    const token = `${s.version}:${await stampNow(t)}`;
    if (token !== String(expected)) throw new HttpError(409, "versions.conflict", { current: token });
    const doc = restoredDoc(revision.structure, s.doc);
    const map = editableFor(doc);
    /* Places that did not exist at the restored revision are not the restore's to rewrite (T14-M18):
       restoredDoc keeps a page or section made since then retired, but its targets were never part of
       that revision, so falling back to their original words would write those words over edits saved
       since. They are skipped whole — the restore leaves their saved words exactly as they stand. */
    const thenMap = editableFor(revision.structure || emptyStructure());
    const rows = new Map((await t.many("SELECT target, value FROM content_edits")).map((r) => [r.target, r.value]));
    const changes = [];
    let skipped = 0;
    for (const [target, e] of Object.entries(map)) {
      if (!Object.hasOwn(thenMap, target)) continue;
      const want = revision.edits?.[target] ?? original(e);
      const have = rows.has(target) ? rows.get(target) : e.shown;
      if (want === have) continue;
      if (problemFor(target, e, want)) { skipped++; continue; }
      changes.push([target, want, have]);
    }
    for (const [target, value, previous] of changes) {
      await t.query(
        `INSERT INTO content_edits (target, value, previous, edited_by, edited_name) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (target) DO UPDATE SET value = EXCLUDED.value, previous = content_edits.value,
           edited_by = EXCLUDED.edited_by, edited_name = EXCLUDED.edited_name, edited_at = now()`,
        [target, value, previous, who.sub, who.name]);
      await t.query("INSERT INTO content_edit_history (target, value, previous, edited_by, edited_name) VALUES ($1, $2, $3, $4, $5)",
        [target, value, previous, who.sub, who.name]);
    }
    const row = await t.one(
      "INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, $2, NULL, $3, $4) RETURNING id",
      [JSON.stringify(doc), `restore:${revision.n}`, who.sub, who.name]);
    return { version: String(row.id), words: changes.length, skipped };
  });
  return version;
}

/* ---------- the records file: what a publish writes back into the content files ---------- */

/* The records a publish writes back into the content files (src/shared/records.mjs): the settings,
   rooms and events the staff page has saved and the feeling check-in's set, as the structure now
   holds them, in the shape ops/write-back.mjs writes into the files — the settings at their file
   places, the check-in's set as the mood, each room's saved words, each event's whole record,
   checked as it is drawn here. A saved record that no longer passes its check refuses the file
   whole (422) and names it: a publish is never handed a record that would be left out silently,
   and the files are never quietly left holding an older record than the staff page's. */
export async function recordsFile() {
  const { version, doc } = await structureNow();
  const c = serverContent();
  if (!c.render) throw new HttpError(503, "pages.unavailable");
  const settings = {};
  let mood = null;
  if (doc.settings) {
    const laid = laySettings(structuredClone(c.render.floor?.site || c.site), doc.settings);
    for (const k of SETTINGS_KEYS) {
      if (k === "moodCheckin" || doc.settings[k] === undefined) continue;
      const drawn = k === "accessibilityEmail" ? laid.footer?.accessibilityEmail : laid[k];
      if (!sameJson(drawn, doc.settings[k])) throw new HttpError(422, "records.settings", { key: k });
      settings[k] = doc.settings[k];
    }
    if (doc.settings.moodCheckin !== undefined) {
      try { mood = checkedMood(doc.settings); }
      catch { throw new HttpError(422, "records.mood"); }
    }
  }
  const out = { schema: RECORDS_SCHEMA, version };
  if (Object.keys(settings).length) out.settings = settings;
  if (mood) out.mood = mood;
  if (doc.rooms && Object.keys(doc.rooms).length) {
    const places = c.render.places || {};
    const laid = layRooms(places, doc.rooms, { media: libraryIds(c) });
    const rooms = {};
    for (const [id, saved] of Object.entries(doc.rooms)) {
      if (!places[id] || !laid[id]) throw new HttpError(422, "records.room", { room: id });
      const fields = roomFields(laid[id]);
      for (const k of Object.keys(ROOM_LIMITS)) if (saved[k] !== undefined && fields[k] !== saved[k]) throw new HttpError(422, "records.room", { room: id, field: k });
      for (const [sid, step] of Object.entries(saved.steps || {})) {
        const got = fields.steps.find((s) => s.id === sid);
        if (!got || (step.text !== undefined && got.text !== step.text) || (step.photo !== undefined && got.photo !== step.photo)) throw new HttpError(422, "records.room", { room: id, field: sid });
      }
      /* The room travels as it is drawn here, field for field — never the saved record
         verbatim, so nothing rides along that the drawing itself would not show. */
      const rec = {};
      for (const k of Object.keys(ROOM_LIMITS)) if (saved[k] !== undefined) rec[k] = fields[k];
      if (saved.steps) {
        rec.steps = {};
        for (const [sid, step] of Object.entries(saved.steps)) {
          const got = fields.steps.find((s) => s.id === sid);
          const one = {};
          if (step.text !== undefined) one.text = got.text;
          if (step.photo !== undefined) one.photo = got.photo;
          rec.steps[sid] = one;
        }
      }
      rooms[id] = rec;
    }
    out.rooms = rooms;
  }
  if (doc.events && Object.keys(doc.events).length) {
    const events = {};
    for (const [id, rec] of Object.entries(doc.events)) {
      try { events[id] = cleanHubEvent(rec, { media: libraryIds(c), places: c.render.places || {} }); }
      catch { throw new HttpError(422, "records.event", { event: id }); }
    }
    out.events = events;
  }
  if (doc.ribbons) {
    /* The set travels as it is drawn here, field for field — never the saved list verbatim. */
    let drawn;
    try { drawn = cleanRibbons(ribbonsAt(doc)); } catch { throw new HttpError(422, "records.ribbons"); }
    out.ribbons = drawn;
  }
  return out;
}

/* How many saved records the build's files do not yet hold as the staff page holds them: the
   site's settings count once, the feeling check-in's set once, and each room and event once.
   A record counts while the files still hold anything else for it; a publish's write-back
   (ops/write-back.mjs) is what brings the count down, at the next build. */
export async function recordsWaiting() {
  const { doc } = await structureNow();
  const c = serverContent();
  if (!c.render) return 0;
  let n = 0;
  if (doc.settings) {
    const floor = c.render.floor?.site || c.site;
    const laid = laySettings(structuredClone(floor), doc.settings);
    if (SETTINGS_KEYS.some((k) => k !== "moodCheckin" && doc.settings[k] !== undefined
      && !sameJson(k === "accessibilityEmail" ? laid.footer?.accessibilityEmail : laid[k], k === "accessibilityEmail" ? floor.footer?.accessibilityEmail : floor[k]))) n++;
    if (doc.settings.moodCheckin !== undefined && !sameJson(layMood(c.mood, doc.settings)?.moods, c.mood?.moods)) n++;
  }
  if (doc.rooms) {
    const places = c.render.places || {};
    const laid = layRooms(places, doc.rooms, { media: libraryIds(c) });
    /* A saved room whose place the build no longer holds counts too: the records file would
       refuse it by name, and the count must not read as though nothing waits. */
    for (const id of Object.keys(doc.rooms)) if (!places[id] || !laid[id] || !sameJson(roomFields(laid[id]), roomFields(places[id]))) n++;
  }
  if (doc.events) {
    const ctx = { media: libraryIds(c), places: c.render.places || {} };
    for (const id of Object.keys(doc.events)) {
      /* The saved record itself is checked, not only what the drawing makes of it: a record
         that no longer passes is one the records file refuses, so it counts as waiting. */
      let savedClean;
      try { savedClean = cleanHubEvent(doc.events[id], ctx); } catch { n++; continue; }
      const held = (c.render.hubEvents || []).find((e) => e.id === id);
      let same = false;
      if (held) {
        try { same = sameJson(cleanHubEvent(held, ctx), savedClean); } catch { same = false; }
      }
      if (!same) n++;
    }
  }
  if (doc.ribbons) {
    const block = ribbonsSeedBlock(c);
    if (!block || !sameJson(ribbonsAt(doc), ribbonFields(block))) n++;
  }
  return n;
}
