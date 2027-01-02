/* The block library.
 *
 * A block is a module that exports one object:
 *
 *   export default {
 *     type: "schedule",                 // what a page's JSON names in `blocks[].type`
 *     label: "Event timetable",         // what an editor in Connect sees
 *     fields: { title: "text!", ... },  // the editor's form; "!" = required. Checked at build.
 *     data: ["events"],                 // named data sources the block reads (ctx.data.*); reading
 *                                       //  any other stops the build (renderBlock below)
 *     client: "schedule.js",            // optional browser module, loaded only on pages using it
 *     styles: "schedule.css",           // optional: its rules in src/styles/blocks/, else in blocks.css
 *     analytics: "none" | "page",       // "none": the block emits nothing; "page": it may emit
 *                                       //  events from docs/ANALYTICS.md's dictionary, nothing else
 *     loading: "eager" | "lazy",        // whether its media may load before it is near the screen
 *     refresh: true | (block) => bool,  // optional: shown again from Connect's current events
 *                                       //  between publishes (netlify/lib/live-events.mjs). Its
 *                                       //  section keeps data-block; a part marked data-live is
 *                                       //  swapped alone when the rest is unchanged
 *     render(block, ctx) { return html`…` },
 *   };
 *
 * Adding a block is: write the module, add it to BLOCKS below, add its fields to the Connect
 * editor contract (docs/CONNECT-EDITOR-CONTRACT.md is generated from these declarations). No other
 * file changes. docs/EXTENDING.md walks through one.
 */

import { raw } from "./html.mjs";
import { chicagoInstant } from "../shared/chicago-time.mjs";
import announcement from "./blocks/announcement.mjs";
import popup from "./blocks/popup.mjs";
import hero from "./blocks/hero.mjs";
import schedule from "./blocks/schedule.mjs";
import program from "./blocks/program.mjs";
import wall from "./blocks/wall.mjs";
import involve from "./blocks/involve.mjs";
import mood from "./blocks/mood.mjs";
import form from "./blocks/form.mjs";
import resourceform from "./blocks/resourceform.mjs";
import text from "./blocks/text.mjs";
import chapter from "./blocks/chapter.mjs";
import directions from "./blocks/directions.mjs";
import places from "./blocks/places.mjs";
import questions from "./blocks/questions.mjs";
import workshops from "./blocks/workshops.mjs";
import embed from "./blocks/embed.mjs";
import events from "./blocks/events.mjs";
import eventhero from "./blocks/eventhero.mjs";
import expect from "./blocks/expect.mjs";
import cta from "./blocks/cta.mjs";
import team from "./blocks/team.mjs";
import staff from "./blocks/staff.mjs";
import person from "./blocks/person.mjs";
import pagehead from "./blocks/pagehead.mjs";
import eventhead from "./blocks/eventhead.mjs";
import featuring from "./blocks/featuring.mjs";
import gallery from "./blocks/gallery.mjs";
import cards from "./blocks/cards.mjs";
import words from "./blocks/words.mjs";
import ribbons from "./blocks/ribbons.mjs";
import spill from "./blocks/spill.mjs";
import spillshare from "./blocks/spillshare.mjs";
import resources from "./blocks/resources.mjs";
import courses from "./blocks/courses.mjs";
import sitesearch from "./blocks/sitesearch.mjs";
import exploreevents from "./blocks/exploreevents.mjs";
import busroutes from "./blocks/busroutes.mjs";
import directory from "./blocks/directory.mjs";
import alumni from "./blocks/alumni.mjs";
import legal from "./blocks/legal.mjs";
import statement from "./blocks/statement.mjs";
import guide from "./blocks/guide.mjs";
import gihero from "./blocks/gihero.mjs";
import gilife from "./blocks/gilife.mjs";
import giways from "./blocks/giways.mjs";
import giextras from "./blocks/giextras.mjs";
import applyform from "./blocks/applyform.mjs";

export const BLOCKS = Object.fromEntries([announcement, popup, hero, schedule, program, wall, involve, mood, form, resourceform, text, chapter, directions, places, questions, workshops, embed, events, eventhero, expect, cta, team, person, pagehead, cards, words, ribbons, spill, spillshare, staff, resources, courses, sitesearch, exploreevents, busroutes, directory, alumni, legal, statement, eventhead, featuring, gallery, guide, gihero, gilife, giways, giextras, applyform].map((b) => [b.type, b]));

/* What every block may carry besides its declared fields. */
export const COMMON_FIELDS = ["id", "type", "enabled", "anchor", "startsOn", "endsOn", "frame"];

/* The container treatments a section can sit in (everything in a
   container, nothing flat on the page ground). A block names one in its `frame` field;
   renderBlock puts `frame frame--<name>` on the section it renders, and blocks.css
   gives each treatment its shape. Four survive, tiered by the section's job (third
   pass, 29 Nov 2026, on the recorded research in PUBLIC-HOME-CONTAINERS-HANDOFF):
   block (the section's own colour on the panel: the hero and the closing call to
   action), panel (the main look: a white panel with a strong outline a reader can
   see at a glance, for feature sections and every page head), quiet (a white panel
   with the same 2px edge in the rule colour and no lift, for reading sections and
   for sections whose content already carries its own bordered pieces), dotted (a
   white panel ringed with a dotted line, the route motif, for getting-somewhere
   content). Retired 29 Nov 2026: card, outline, wash, deep and band, which read as
   a hairline or a change of background colour, and a background colour alone is
   not a container. */
export const FRAMES = ["panel", "block", "dotted", "quiet"];

const isDate = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/* A date and time written YYYY-MM-DDTHH:MM, read as Chicago wall time (a notice's start and
   end: src/render/blocks/popup.mjs). The day must be a real day and the time a real time. */
const isDateTime = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) && isDate(v.slice(0, 10));

/* The instant a written date-time falls at in Chicago, as milliseconds, or null when the wall
   time never happens (the spring-forward gap): such a bound is judged by its day instead. */
const atInstant = (v) => {
  const iso = chicagoInstant(v.slice(0, 10), v.slice(11, 16));
  return iso ? Date.parse(iso) : null;
};

/* Every problem a page's blocks have against the declarations. The build refuses a page with any. */
export function blockProblems(page) {
  const problems = [];
  const ids = new Set();
  for (const b of page.blocks || []) {
    const at = `${page.id}.${b.id || "?"}`;
    if (!/^b-[a-z0-9-]{2,60}$/.test(String(b.id || ""))) problems.push(`${at}: block id must look like b-something`);
    if (ids.has(b.id)) problems.push(`${at}: duplicate block id`);
    ids.add(b.id);
    const def = BLOCKS[b.type];
    if (!def) { problems.push(`${at}: unknown block type "${b.type}"`); continue; }
    for (const [name, spec] of Object.entries(def.fields || {})) {
      if (spec.endsWith("!") && (b[name] == null || b[name] === "")) problems.push(`${at}: ${b.type} needs "${name}"`);
    }
    for (const key of Object.keys(b)) {
      if (!COMMON_FIELDS.includes(key) && !(key in (def.fields || {}))) problems.push(`${at}: ${b.type} has no field "${key}"`);
    }
    for (const key of ["startsOn", "endsOn"]) if (b[key] != null && !isDate(b[key])) problems.push(`${at}: ${key} must be a date written YYYY-MM-DD`);
    if (isDate(b.startsOn) && isDate(b.endsOn) && b.startsOn > b.endsOn) problems.push(`${at}: startsOn is after endsOn, so the block would never show`);
    for (const key of ["startsAt", "endsAt"]) if (b[key] != null && "startsAt" in (def.fields || {}) && !isDateTime(b[key])) problems.push(`${at}: ${key} must be a date and time written YYYY-MM-DDTHH:MM`);
    if (isDateTime(b.startsAt) && isDateTime(b.endsAt) && b.startsAt >= b.endsAt) problems.push(`${at}: startsAt is not before endsAt, so the block would never show`);
    if (b.frame != null && !FRAMES.includes(b.frame)) problems.push(`${at}: frame must be one of ${FRAMES.join(", ")}`);
  }
  /* One notice of each kind to a page: a second strip or pop-up is a second answer to the same
     question, so the page is refused until one is taken off (the Sections panel refuses first). */
  for (const [type, words] of [["announcement", "announcement strip"], ["popup", "pop-up"]]) {
    if ((page.blocks || []).filter((b) => b.type === type).length > 1) problems.push(`${page.id}: more than one ${words} on one page`);
  }
  return problems;
}

/* The page's blocks that are switched on and inside their dates (both included, Chicago time). A date takes
   effect when the site is built: a block that ends on the 10th still shows until the next publish after it.
   A block may instead carry a start and end date and time (startsAt / endsAt, Chicago wall time): it shows
   from the start, and through the end's own minute. `now` is the render's instant where the renderer has
   one (a page drawn for a visitor); without one — a build, the search index — the window is judged by the
   days it touches, the same coarseness the dates have always had. */
/* Whether this block on a page is one the events refresh renders again. */
export function refreshes(b) {
  const r = BLOCKS[b.type]?.refresh;
  return typeof r === "function" ? !!r(b) : !!r;
}

export function liveBlocks(page, today, now = null) {
  return (page.blocks || []).filter((b) => {
    if (b.enabled === false) return false;
    if (b.startsOn && b.startsOn > today) return false;
    if (b.endsOn && today > b.endsOn) return false;
    if (b.startsAt || b.endsAt) {
      if (now == null) {
        if (b.startsAt && b.startsAt.slice(0, 10) > today) return false;
        if (b.endsAt && b.endsAt.slice(0, 10) < today) return false;
      } else {
        const from = b.startsAt ? atInstant(b.startsAt) : null;
        const until = b.endsAt ? atInstant(b.endsAt) : null;
        if (b.startsAt && (from == null ? b.startsAt.slice(0, 10) > today : now < from)) return false;
        if (b.endsAt && (until == null ? b.endsAt.slice(0, 10) < today : now >= until + 60000)) return false;
      }
    }
    return true;
  });
}

/* One block's markup. The block sees only the data sources it declares: reading another stops the build, so
   `data` is the whole of what a block depends on. ctx stays the same object (team.mjs keys a WeakSet on it);
   only ctx.data is swapped, for the length of the render, which is synchronous. */
export function renderBlock(b, ctx) {
  const def = BLOCKS[b.type];
  const all = ctx.data;
  const check = (key) => {
    if (typeof key === "string" && !def.data.includes(key)) throw new Error(`block ${b.id} (${b.type}) reads ctx.data.${key}, which ${b.type} does not declare: add "${key}" to its data list`);
  };
  ctx.data = new Proxy(all, {
    get(t, key) { check(key); return t[key]; },
    has(t, key) { check(key); return key in t; },
  });
  try { const out = def.render(b, ctx); return b.frame ? framed(out, b.frame) : out; } finally { ctx.data = all; }
}

/* Put the frame classes on the section a block rendered: appended to its class when it has
   one, added when it has none. The classes go on the first <section> in what the block
   rendered, not the first tag of any kind: a chapter block renders its jump nav ahead of
   its section, and the nav is not the container. A block that rendered nothing, or no
   section, keeps nothing. */
function framed(out, frame) {
  // Only a named frame may reach the class attribute: a value from an edits file or a
  // hand-edited page that is not in FRAMES draws no frame at all, so it can never break
  // out of the attribute (the build's blockProblems says the same of a shipped page).
  if (!FRAMES.includes(frame)) return out;
  const s = String(out);
  const start = s.search(/<section\b/);
  if (start < 0) return out;
  const end = s.indexOf(">", start);
  if (end < 0) return out;
  const tag = s.slice(start, end);
  const add = ` frame frame--${frame}`;
  if (/ class="[^"]*"/.test(tag)) return raw(s.slice(0, start) + tag.replace(/ class="([^"]*)"/, (m, c) => ` class="${c}${add}"`) + s.slice(end));
  const name = tag.match(/^<([a-zA-Z][a-zA-Z0-9-]*)/);
  if (!name) return out;
  return raw(s.slice(0, start) + `<${name[1]} class="frame frame--${frame}"` + tag.slice(name[0].length) + s.slice(end));
}
