/* The whole site from one snapshot of the build and a set of saved words, and one page of it rendered as
 * the build renders it. The build writes the snapshot into .build/server.json (`render`); the page
 * function (netlify/lib/pages.mjs) lays the current published revision over it, so a saved word reaches
 * the page with no new deploy. With the edits the build itself used, every page comes out byte for byte
 * as the build wrote it (test/published.test.mjs).
 *
 * Pure: no files, no network, no clock but the `today` it is given.
 */

import { makeContext, PROGRAMS, chicagoDate } from "./context.mjs";
import { renderPage } from "./layout.mjs";
import { placePages, withRoomPlaces } from "./places.mjs";
import { hubEventPages } from "./hubevents.mjs";
import { personPages } from "./team.mjs";
import { formPreviewPages } from "./blocks/form.mjs";
import { RESOURCE_FEEDBACK_KEYS } from "../shared/resource-feedback.mjs";
import { resolveText, makeT } from "../shared/text.mjs";
import { applyEdits } from "../shared/edits.mjs";
import { layStructure, addMadeSections, laySettings, layRooms, layMood, layHubEvents, layRibbons, trimSlash, linkKey } from "../shared/structure.mjs";
import { programForPage } from "../shared/programs.mjs";
import { APPLY_FORMS } from "../shared/apply-track.mjs";

/* The colour each page wears, so a link to it (a circle in the hero, a door) can wear it too ... */
export const pagePrograms = (pages) => new Map(pages.filter((p) => p.program && p.path).map((p) => [p.path, p.program]));
/* ... and the sections of one page, so a circle to "#craft" wears the craft section's colour. */
export const sectionPrograms = (page) => (page.blocks || []).filter((b) => PROGRAMS.includes(b.program)).map((b) => [`#${b.anchor || b.id}`, b.program]);

/* What a snapshot holds: the files before any saved word (floor), and everything else the pages read. */
export function siteSnapshot({ floor, builtEdits = {}, textRegistry, textEdits = {}, places, team, forms, production, prototype, media, routes, data, assets, liveEvents, builtPaths, shared = null, alumniSource = null, hubEvents = [], buildInfo = null }) {
  return { shared, alumniSource, schema: "bss.render/1", floor, builtEdits, textRegistry, textEdits, places, team, forms, production, prototype, media, routes, data, assets, liveEvents, builtPaths, hubEvents, buildInfo };
}

/* Every page with the edits laid over the floor, as loadContent() does, then the page structure (src/shared/structure.mjs):
   pages and sections made on the staff page join the build's before the words are laid, so their words save like any other; drafts
   and retired pages leave the list visitors get; moved and retired addresses are in `moves`. The site's saved
   settings (name, search description, accessibility email) are laid over its own, the build's kept as site.built.
   Rooms' saved words and photos are laid over the room records before anything draws a room: the room pages, the
   blocks that read `places`, and the room names the event lists carry (`places`, `data`, `roomIds`).
   The Hub events saved on the staff page are laid over the build's records the same way, and every
   event that is shown joins the pages as its own page (src/render/hubevents.mjs).
   Without a revision, use the words the build applied. A supplied map is authoritative, including an empty
   map after Restore, so the source floor remains available. */
/* A page holding a legal block shows that document and nothing else of its own: the page head's title and the
   document, whether Connect has published it or the block is drawing the copy it carries (its `fallback`,
   refreshed from Connect's published text by ops/refresh-legal.mjs). Legal text is edited only in Connect, so
   the page's own words are never a second version beside it. A legal block that can draw neither way — nothing
   published, no stored copy — leaves the page as it was authored, and so does one that is not live: switched
   off, or outside its startsOn/endsOn window on `today` (the same rule liveBlocks applies at render), because
   a block that will not draw must not strip the page it sits on. */
/* A spread drops the properties a layer set as non-enumerable (a page's
   section order and retired sections, the site's built record): the copy a
   transform returns must carry them, or the parts that read them downstream
   silently lose them. */
const carryHidden = (from, to) => {
  for (const k of Object.getOwnPropertyNames(from)) {
    if (Object.prototype.propertyIsEnumerable.call(from, k)) continue;
    const d = Object.getOwnPropertyDescriptor(from, k);
    if (d) Object.defineProperty(to, k, d);
  }
  return to;
};

function withLegal(pages, legal, today) {
  const live = (b) => b.enabled !== false && (!today || ((!b.startsOn || b.startsOn <= today) && (!b.endsOn || today <= b.endsOn)));
  const draws = (b) => b.type === "legal" && live(b) && (!!legal?.[b.doc] || (typeof b.fallback === "string" && b.fallback.trim() !== ""));
  return pages.map((p) => {
    const blocks = p.blocks || [];
    if (!blocks.some(draws)) return p;
    // The head keeps its title only: its lead and words belong to a version of the text that no longer stands here.
    const head = (b) => { const { lead, body, ...rest } = b; return rest; };
    return carryHidden(p, { ...p, blocks: blocks.filter((b) => b.type === "pagehead" || draws(b)).map((b) => (b.type === "pagehead" ? head(b) : b)) });
  });
}

export function composeSite(snap, edits = snap.builtEdits || {}, structure = null, shared = null, today = null) {
  const team = shared?.team?.value || snap.team;
  const liveData = { ...snap.data, ...(snap.data?.mood ? { mood: layMood(snap.data.mood, structure?.settings) } : {}), ...(shared?.events ? { events: shared.events.value, eventsState: shared.events } : {}), ...(shared?.team ? { team, teamState: shared.team } : {}), ...(shared?.resources ? { resources: shared.resources.value.resources, resourcesUpdated: shared.resources.value.sourceUpdatedAt, resourcesState: shared.resources } : {}), ...(shared?.wall ? { wallNotes: shared.wall.value.notes, wallState: shared.wall } : {}), ...(shared?.alumni ? { alumni: shared.alumni.value, alumniState: shared.alumni.state } : {}), ...(shared?.legal ? { legal: shared.legal.value || {} } : {}) };
  const site = laySettings(structuredClone(snap.floor.site), structure?.settings);
  const made = Object.values(structure?.pages || {}).filter((r) => r.page).map((r) => structuredClone(r.page));
  const authored = [...structuredClone(snap.floor.pages), ...made];
  if (structure) addMadeSections(structure, authored);
  const overlay = applyEdits(edits, { site, pages: authored, text: snap.floor.text }, { media: new Set((snap.media?.items || []).map((m) => m.id)) });
  /* A saved ribbon set stands over the ribbons page's gallery block, as a saved event stands
     over the build's record: the set replaces the block's items and meanings whole. */
  if (structure?.ribbons) for (const p of authored) for (const b of p.blocks || []) if (b.type === "ribbons") Object.assign(b, layRibbons(b, structure.ribbons));
  const text = resolveText(snap.textRegistry, { ...snap.textEdits, ...overlay.textEdits });
  const t = makeT(text);
  const roomIds = Object.keys(structure?.rooms || {});
  const places = layRooms(snap.places, structure?.rooms, { media: new Set((snap.media?.items || []).map((m) => m.id)) });
  const data = places === snap.places ? liveData : { ...liveData, places, events: withRoomPlaces(liveData.events, places, roomIds) };
  const hubEvents = layHubEvents(snap.hubEvents, structure?.events, { media: new Set((snap.media?.items || []).map((m) => m.id)), places });
  const every = [...authored, ...placePages(places, t), ...personPages(team, t), ...hubEventPages(hubEvents, t, site), ...(snap.production ? [] : formPreviewPages(snap.forms, t))];
  const laid = layStructure(structure, { site, pages: every });
  /* The legal window is judged by the composition date — today when the caller names one, otherwise the current date — never the build date: the same window at render is judged by the render date. */
  const pages = withLegal(laid.pages, liveData.legal, today || chicagoDate());
  const hiddenHubPaths = new Set(hubEvents.filter((ev) => ev.hidden).map((ev) => trimSlash(ev.path || "")));
  const builtPaths = structure || shared?.team ? [...new Set([...(snap.builtPaths || []).filter((p) => !hiddenHubPaths.has(trimSlash(p))).filter(p => !shared?.team || !p.startsWith("/about/our-team/") || p === "/about/our-team/"), ...pages.map((p) => p.path).filter(Boolean)])] : snap.builtPaths;
  return {
    site, pages, drafts: laid.drafts, retired: laid.retired, moves: laid.moves, offMenu: laid.offMenu, all: [...pages, ...laid.drafts, ...laid.retired],
    authored: new Set(snap.floor.pages.map((p) => p.id)), builtPaths,
    text, applied: overlay.applied, skipped: overlay.problems, programs: pagePrograms(pages), places, data, roomIds,
  };
}

/* The forms a page shows the state of: its form blocks and the doors that name a form. A review page's
   preview shows the questions whatever the switch says, so it is not one of them. */
export const formsOn = (page) => [...new Set((page.blocks || []).flatMap((b) => [
  b.type === "form" && !b.preview ? b.form : null,
  ...(b.type === "applyform" ? APPLY_FORMS : []),
  /* The resource feedback block draws whichever of its four pathway forms the address
     names, so the page stands on all four forms' states. */
  ...(b.type === "resourceform" ? RESOURCE_FEEDBACK_KEYS : []),
  ...(b.type === "involve" ? (b.items || []).map((it) => it.form) : []),
  ...(b.type === "gihero" ? [b.volunteerForm, b.staffForm] : []),
]).filter(Boolean))];

/* A composed site with the switched-off programs' own pages taken out of it (shared/programs.mjs names the pages). A hidden page is treated the way a retired page is: it
   leaves the list visitors get, its address answers through `moves` with nowhere to go — which
   the pages function answers with the site's 404 page — it leaves the menu and the built paths,
   so links to it elsewhere on the site render as not yet live, the way links to a retired page
   do. The composed site it is given is the pages function's cached one and is never changed:
   the answer is a new object sharing everything but the parts that differ. */
export function hidePrograms(composed, off) {
  if (!off?.size) return composed;
  const hidden = composed.pages.filter((p) => { const prog = programForPage(p.id); return prog && off.has(prog.key); });
  if (!hidden.length) return composed;
  const gone = new Set(hidden.map((p) => trimSlash(p.path || "")));
  const pages = composed.pages.filter((p) => !gone.has(trimSlash(p.path || "")));
  const moves = new Map(composed.moves);
  for (const p of hidden) moves.set(trimSlash(p.path || ""), { to: null, page: p.id });
  const drop = (items) => (items || []).map((item) => {
    if (item.href && gone.has(linkKey(item.href))) return null;
    if (item.children) {
      const children = drop(item.children).filter(Boolean);
      return children.length || item.href ? { ...item, children } : null;
    }
    return item;
  }).filter(Boolean);
  return {
    ...composed,
    site: carryHidden(composed.site, { ...composed.site, nav: drop(composed.site.nav) }),
    pages,
    all: composed.all.filter((p) => !gone.has(trimSlash(p.path || ""))),
    moves,
    builtPaths: (composed.builtPaths || []).filter((x) => !gone.has(trimSlash(x))),
    programs: pagePrograms(pages),
  };
}

/* One page as HTML. `forms`, when given, replaces those forms' definitions in the snapshot: the forms as
   they stand now, switch included (netlify/lib/pages.mjs). */
export function renderSitePage(snap, composed, page, today, forms = null, { formTopic = null, applyTrack = null, resourceFeedback = null, now = null, googleForms = null } = {}) {
  const base = composed.data || snap.data;
  const data = forms ? { ...base, forms: { ...base.forms, ...forms } } : base;
  const ctx = makeContext({
    site: composed.site, media: snap.media, builtPaths: composed.builtPaths || snap.builtPaths, programs: new Map([...composed.programs, ...sectionPrograms(page)]),
    routes: snap.routes, data, text: composed.text, today, prototype: snap.prototype, assets: snap.assets, liveEvents: snap.liveEvents, path: page.path || null, formTopic, applyTrack, resourceFeedback, now,
    googleForms: googleForms || {}, buildInfo: snap.buildInfo || null, moves: composed.moves || null,
  });
  return String(renderPage(ctx, page));
}
