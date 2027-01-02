import { isDirect } from "./direct.mjs";
/* The build: content in, a static site out.
 *
 *   node ops/build.mjs                       # the prototype: fixtures allowed, noindex everywhere
 *   node ops/build.mjs --today=2026-10-20    # pin "today" (screenshots, tests)
 *   node ops/build.mjs --production          # the published site: events and resources from
 *                                            # Connect (no build without it), no sample notes or
 *                                            # people, and nothing still left on the live site
 *                                            # (cutoverProblems)
 *   node ops/build.mjs --launch              # the prototype with each form checked as a published
 *                                            # build checks it (--production does this too)
 *   node ops/build.mjs --text-edits=FILE     # apply published text edits ({ key: text }) over
 *                                            # content/text.json, as Connect's publish will
 *   node ops/build.mjs --edits=FILE          # lay words changed with the edit button over the
 *                                            # content (src/shared/edits.mjs); without the flag the
 *                                            # build reads content/edits.json when there is one
 *                                            # A build also refuses to start while
 *                                            # content/records.json stands in the site: its
 *                                            # records belong in the content files first
 *                                            # (ops/write-back.mjs), never laid over them.
 *   node ops/build.mjs --connect             # read the events and resources from Connect, as
 *                                            # --production always does (ops/connect-feed.mjs)
 *   node ops/build.mjs --fetch-media         # download any photo original missing from local/
 *                                            # (sha256-checked) and fetch any linked photo not
 *                                            # yet in local/media-links/, as a Netlify build must
 *
 * It refuses to write anything when a page, room or form definition has a problem: every block
 * is checked against its declaration (src/render/registry.mjs), every room against
 * src/render/places.mjs and every form against the form rules (src/shared/forms.mjs). Every
 * published room in content/places/ becomes a page at /directions/<id>/. Output:
 *
 *   dist/                     the site Netlify would publish
 *   dist/build-info.json      what the build is: version, commit, built date, context
 *                             (ops/build-info.mjs)
 *   dist/assets/css/site.<hash>.css, dist/assets/js/<hash>/…   cached forever
 *   dist/media/               image variants (ops/media.mjs), cached forever
 *   dist/calendar/<event>.ics one calendar file per upcoming dated event (src/render/ics.mjs)
 *   dist/_headers, _redirects, robots.txt
 *   .build/server.json        what the intake API needs to render a page: asset names, site
 *                             content, form definitions, and every editable word as built and as
 *                             shipped (for the edit button). Bundled into the function.
 *   .build/report.json        pages, links still pointing at the live site, image weights
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import url from "node:url";
import { blockProblems, BLOCKS, refreshes } from "../src/render/registry.mjs";
import { workshopProblems } from "../src/render/blocks/workshops.mjs";
import { embedProblems } from "../src/render/blocks/embed.mjs";
import { cardProblems } from "../src/render/blocks/cards.mjs";
import { programProblems } from "../src/render/blocks/program.mjs";
import { wordProblems } from "../src/render/blocks/words.mjs";
import { ribbonProblems } from "../src/render/blocks/ribbons.mjs";
import { resourceProblems, resourceVisible } from "../src/render/blocks/resources.mjs";
import { directoryProblems } from "../src/render/blocks/directory.mjs";
import { pageheadProblems } from "../src/render/blocks/pagehead.mjs";
import { questionProblems } from "../src/render/blocks/questions.mjs";
import { ICONS } from "../src/render/icons.mjs";
import { makeContext, chicagoDate, PROGRAMS } from "../src/render/context.mjs";
import { searchIndex, slimSearchIndex } from "../src/render/search-index.mjs";
import { renderPage, INLINE_JS } from "../src/render/layout.mjs";
import { mediaCss, photoRef, photoProblems, photoSlots } from "../src/render/media.mjs";
import { definitionProblems, withResources } from "../src/shared/forms.mjs";
import { servedForms, windowProblems } from "../src/shared/form-window.mjs";
import { publicHistory, emptyHistory } from "../src/shared/alumni-history.mjs";
import { finish } from "./finish.mjs";
import { textProblems, resolveText, makeT } from "../src/shared/text.mjs";
import { applyEdits, readEditsFile, readEditsFloors, floorOf, pageStrings, siteStrings, textStrings, pageValues, siteValues } from "../src/shared/edits.mjs";
import { placeProblems, placePages, eventPlaces, eventPlaceProblems } from "../src/render/places.mjs";
import { hubEventProblems, hubEventPages, sortHubEvents } from "../src/render/hubevents.mjs";
import { formPreviewPages } from "../src/render/blocks/form.mjs";
import { teamProblems, personPages, publicPeople, teamRedirects, GROUPS, TEAM_PATH } from "../src/render/team.mjs";
import { buildMedia, buildLinks, linkPlaceholders, loadManifest } from "./media.mjs";
import { recordsStandingProblems } from "./write-back.mjs";
import { nextDated, rowsBetween } from "../src/render/events.mjs";
import { eventIcs, icsPath, hasCalendarTimes } from "../src/render/ics.mjs";
import { feedConfig, feedRuleProblems, readConnectFeed, seriesIds } from "./connect-feed.mjs";
import { wallWithDefaults } from "./wall-defaults.mjs";
import { fetchCampusEvents, fixtureCampusEvents, mergeCampusEvents, fromConnectRows } from "./campus-feed.mjs";
import { addDays } from "../src/render/events.mjs";
import { pagePrograms, sectionPrograms, siteSnapshot } from "../src/render/site.mjs";
import { buildInfo } from "./build-info.mjs";

export const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const CSS_ORDER = ["tokens.css", "base.css", "layout.css", "blocks.css", "forms.css", "motion.css"];

/* The block stylesheets, as paths under src/styles/. Each block that declares `styles` names a file in
   src/styles/blocks/, and every file there belongs to a block: a missing or orphaned one stops the build. */
export function blockStyles(dir = path.join(ROOT, "src/styles/blocks"), blocks = BLOCKS) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".css")) : [];
  const named = Object.values(blocks).filter((b) => b.styles).map((b) => [b.type, b.styles]);
  const problems = [
    ...named.filter(([, f]) => !files.includes(f)).map(([t, f]) => `block ${t} names styles ${f}, which is not in src/styles/blocks/`),
    ...files.filter((f) => !named.some(([, n]) => n === f)).map((f) => `src/styles/blocks/${f} belongs to no block: name it in a block's \`styles\`, or move its rules to blocks.css`),
  ];
  if (problems.length) throw new Error(problems.join("\n"));
  return named.map(([, f]) => `blocks/${f}`);
}

const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const readDir = (p) => fs.readdirSync(path.join(ROOT, p)).filter((f) => f.endsWith(".json")).sort();
const hash = (s, n = 10) => crypto.createHash("sha256").update(s).digest("hex").slice(0, n);

/* The parsers that take the notes out of what browsers are sent (X2): clean-css for the stylesheet, terser for
   the scripts. Exact-pinned dev dependencies; a build without them stops and says how to install them. */
export const MINIFIERS = { terser: "5.51.2", "clean-css": "5.3.3", acorn: "8.19.0" };
async function minifiers() {
  const missing = [];
  const load = async (name) => { try { return await import(name); } catch { missing.push(`${name}@${MINIFIERS[name]}`); return null; } };
  const [terser, CleanCSS] = [await load("terser"), await load("clean-css")];
  await load("acorn");
  if (missing.length) throw new Error(`The build takes the notes out of what browsers are sent, and needs ${missing.join(", ")}. Install them: npm install --save-dev --save-exact ${Object.entries(MINIFIERS).map(([n, v]) => `${n}@${v}`).join(" ")}`);
  return {
    // level 1 only: whitespace and comments out, nothing reordered or merged
    css(text) {
      const out = new (CleanCSS.default || CleanCSS)({ level: 1, inline: false, rebase: false }).minify(text);
      if (out.errors.length) throw new Error(`the stylesheet could not be read: ${out.errors.join("; ")}`);
      return out.styles;
    },
    // parsed as a module: comments and spacing out, every name and import kept, nothing rewritten
    async js(text, name) {
      const out = await terser.minify(text, { module: true, compress: false, mangle: false, format: { comments: /^!|@license/ } });
      if (out.code === undefined) throw new Error(`${name} could not be read`);
      return out.code;
    },
  };
}

/* What may ship in dist/, and nothing else (X2). A file outside this list stops the build. */
export const SHIPS = [
  /^(?:[a-z0-9-]+\/)*index\.html$/, /^404\.html$/, /^_headers$/, /^_redirects$/, /^robots\.txt$/, /^sitemap\.xml$/, /^search-index\.json$/, /^search-index-slim\.json$/,
  /* The build's own record of what it is (versioning convention, 28 Nov 2026): version, commit,
     built date, context — ops/build-info.mjs, written by the build below. */
  /^build-info\.json$/,
  /* A catalogue page's held-back data, written beside the page for its script to fetch on first
     use (C-23): courses-data.json and the per-interest files under courses-data/ (Q-1331),
     resources-data.json, events-data.json. */
  /^(?:[a-z0-9-]+\/)*[a-z0-9-]+-data\.json$/,
  /^assets\/css\/[a-z0-9-]+\.[0-9a-f]{10}\.css$/, /^assets\/js\/[a-z0-9-]+\.[0-9a-f]{10}\.(?:js|mjs)$/,
  /* A vendored library the build minified and renamed by content (the bus map's Leaflet):
     a library is not this site's code, so it ships from its own directory, still hash-named. */
  /^assets\/vendor\/[a-z0-9-]+\.[0-9a-f]{10}\.(?:js|css)$/,
  /^assets\/fonts\/[A-Za-z0-9-]+\.woff2$/, /^assets\/fonts\/[A-Za-z0-9-]+\.txt$/,
  /^assets\/brand\/[a-z0-9-]+\.(?:png|jpg|webp|svg)$/, /^assets\/brand\/[A-Z-]+\.txt$/, /^assets\/icons\/[a-z0-9-]+\.svg$/,
  /^media\/[A-Za-z0-9._-]+\.(?:avif|webp|jpg|png)$/, /^calendar\/[A-Za-z0-9_-]+\.ics$/,
];

/* Every note, map or file a browser should not be sent, as sentences. Comments are found by parsing (acorn for
   scripts, a tokenizer that knows strings for the stylesheet), never by deleting text. A licence comment
   (/*! … or @license) is allowed. */
export async function deliveredProblems(out, { serverDir = null } = {}) {
  const { Parser } = await import("acorn");
  const problems = [];
  // a test may write the server's file inside its output; a real build writes it to .build/, outside dist/
  const own = serverDir && serverDir.startsWith(out + path.sep) ? path.relative(out, serverDir).split(path.sep).join("/") + "/" : null;
  const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(out, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/")).filter((f) => !own || !f.startsWith(own));
  for (const f of files) {
    if (!SHIPS.some((re) => re.test(f))) { problems.push(`${f}: not on the list of what ships`); continue; }
    if (!/\.(?:html|css|js|mjs|svg|txt|xml|ics)$|^_headers$|^_redirects$/.test(f)) continue;
    const text = fs.readFileSync(path.join(out, f), "utf8");
    if (/[#@]\s*source(?:Mapping)?URL=/.test(text) || /^SourceMap:/im.test(text)) problems.push(`${f}: names a source map`);
    if (/\.(?:js|mjs)$/.test(f)) {
      try {
        Parser.parse(text, { ecmaVersion: "latest", sourceType: "module", onComment: (block, body) => { if (!/^!|@license/.test(body)) problems.push(`${f}: a comment: ${body.trim().slice(0, 40)}`); } });
      } catch (e) { problems.push(`${f}: cannot be read as a module (${e.message})`); }
    }
    if (f.endsWith(".css")) for (const c of cssComments(text)) if (!c.startsWith("!")) problems.push(`${f}: a comment: ${c.trim().slice(0, 40)}`);
    if (/\.(?:html|svg)$/.test(f) && /<!--|<metadata\b|\b(?:inkscape|sodipodi):/.test(text)) problems.push(`${f}: an HTML or SVG comment or editor's metadata`);
  }
  return problems;
}

function cssComments(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") { for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++; continue; }
    if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); out.push(text.slice(i + 2, end < 0 ? undefined : end)); i = end < 0 ? text.length : end + 1; }
  }
  return out;
}

/* The edits file a build lays over the content when it is given none: content/edits.json, if any. */
export function shippedEdits() {
  const f = path.join(ROOT, "content/edits.json");
  return fs.existsSync(f) ? readEditsFile(JSON.parse(fs.readFileSync(f, "utf8"))) : {};
}

/* The floors the shipped edits file records for its edits, {} when it records none. */
export function shippedEditsFloors() {
  const f = path.join(ROOT, "content/edits.json");
  return fs.existsSync(f) ? readEditsFloors(JSON.parse(fs.readFileSync(f, "utf8"))) : {};
}

/* Everything the build and the API read, loaded and checked. Throws with the full list.
   `feed` is Connect's public lists as ops/connect-feed.mjs maps them ({ events, resources }); without
   it the events and resources are the hand-typed fixtures, which a production build refuses. */
export function loadContent({ production = false, launch = production, textEdits = {}, edits = shippedEdits(), editsFloors = shippedEditsFloors(), feed = null, now = Date.now() } = {}) {
  const site = readJson("content/site.json");
  const textRegistry = readJson("content/text.json");
  const routes = readJson("content/routes.json").routes;
  const media = loadManifest();
  const mediaIds = new Set(media.items.map((m) => m.id));
  // Every photo slot that holds a link instead of a library id, fetched once by the build.
  const links = new Map();
  const photos = (record, where) => {
    for (const s of photoSlots(record)) {
      const bad = photoProblems(s.ref, { media: mediaIds, production });
      for (const p of bad) problems.push(`${where}: ${s.at}: ${p}`);
      const r = photoRef(s.ref);
      if (!bad.length && r.link && !links.has(r.id)) links.set(r.id, r);
    }
  };
  const mood = readJson("content/widgets/mood.json");
  const forms = {};
  const pages = [];
  const problems = [];

  // Resources: Connect's resource records, projected as its projectResource() does.
  const resourcesAt = feed?.resources ? "Connect's public resource list" : "content/fixtures/resources.json";
  const resources = feed?.resources ? structuredClone(feed.resources) : readJson("content/fixtures/resources.json");
  if (!Array.isArray(resources.resources)) problems.push(`${resourcesAt}: resources is a list`);
  else for (const [i, r] of resources.resources.entries()) if (!r?.id || !r?.name) problems.push(`${resourcesAt}: resources[${i}] needs an id and a name`);

  // Courses: UW Course Search offerings pulled by ops/courses.mjs and mapped to interests by
  // content/courses.json (EXPLORE-F-CLASSES). The data file is a cache of a public feed, and
  // it is checked like one: a course the mapping does not claim is not this site's to show,
  // and a course naming no verified term — neither open nor offered — came from a pull that
  // went wrong, so both are refused here rather than drawn.
  const courseMapping = readJson("content/courses.json");
  const coursesFile = readJson("content/fixtures/courses.json");
  const interestIds = new Set();
  if (!Array.isArray(courseMapping.interests) || !courseMapping.interests.length) problems.push("content/courses.json: interests is a list");
  for (const [i, it] of (courseMapping.interests || []).entries()) {
    if (!it?.id || !it?.label || interestIds.has(it.id)) problems.push(`content/courses.json: interests[${i}] needs its own id and a label`);
    interestIds.add(it?.id);
    if (![...(it?.subjects || []), ...(it?.breadths || [])].length) problems.push(`content/courses.json: interest "${it?.id}" names no subjects or breadths`);
  }
  if (!Array.isArray(coursesFile.courses)) problems.push("content/fixtures/courses.json: courses is a list");
  else for (const [i, c] of coursesFile.courses.entries()) {
    if (!c?.id || !c?.title) problems.push(`content/fixtures/courses.json: courses[${i}] needs an id and a title`);
    if (!c?.open && !c?.offered) problems.push(`content/fixtures/courses.json: courses[${i}] (${c?.id}) names no verified term`);
    for (const id of c?.interests || []) if (!interestIds.has(id)) problems.push(`content/fixtures/courses.json: courses[${i}] names interest "${id}", which content/courses.json does not define`);
  }
  const courses = { mapping: courseMapping, file: coursesFile };
  // A form's resource question offers the same resources the resource list shows (withResources).
  for (const f of readDir("content/forms")) {
    const def = withResources(readJson(`content/forms/${f}`), Array.isArray(resources.resources) ? resources.resources : []);
    if (`${def.key}.json` !== f) problems.push(`content/forms/${f}: key "${def.key}" does not match the file name`);
    for (const p of definitionProblems(def)) problems.push(`content/forms/${f}: ${p.code} at ${p.at || "(form)"}`);
    forms[def.key] = def;
  }

  // Words changed with the edit button go over the files before anything is checked, so an edited
  // page is held to the same rules. The files stay the floor: the edit button can put them back.
  const files = readDir("content/pages").map((f) => ({ f, page: readJson(`content/pages/${f}`) }));
  const floorText = Object.fromEntries(Object.entries(textRegistry.text).map(([k, v]) => [k, v.text]));
  const floor = { site: structuredClone(site), pages: files.map((x) => structuredClone(x.page)) };
  // A saved edit stands on the floor it was saved against, and the edits file records it. Where the
  // files have changed the same word since, laying the edit over would lose the file change without
  // a word, so the build refuses and names both words and where the saved edit lives. An edit the
  // files have since come to agree with loses nothing and is let through (applyEdits drops it).
  for (const [target, stood] of Object.entries(editsFloors)) {
    const value = edits[target];
    if (typeof value !== "string") continue;
    const fileWords = floorOf(target, { site: floor.site, pages: floor.pages, text: floorText });
    if (fileWords === undefined || fileWords === stood || value.trim() === fileWords) continue;
    problems.push(`content/edits.json: ${target}: the files now say "${fileWords}", but the edit saved on the site says "${value.trim()}", and it was saved against "${stood}" — laying this file over the content would silently lose the file change. The saved edit is held on the site, in the edit button's saved words, and carried by this file: change the word on the site, or put the files back to "${stood}" and download the edits file again.`);
  }
  const overlay = applyEdits(edits, { site, pages: files.map((x) => x.page), text: floorText }, { media: mediaIds });
  const givenTextEdits = textEdits;
  textEdits = { ...textEdits, ...overlay.textEdits };

  const ids = new Set();
  const paths = new Set();
  const outputFiles = new Map();
  for (const { f, page } of files) {
    const at = `content/pages/${f}`;
    if (page.schema !== "bss.page/1") problems.push(`${at}: schema must be bss.page/1`);
    if (!/^pg-[a-z0-9-]{2,60}$/.test(page.id || "")) problems.push(`${at}: page id must look like pg-something`);
    if (ids.has(page.id)) problems.push(`${at}: duplicate page id ${page.id}`);
    ids.add(page.id);
    if (!page.file && !/^\/([a-z0-9-]+\/)*$/.test(page.path || "")) problems.push(`${at}: path must start and end with "/" and use a–z, 0–9 and hyphens`);
    if (paths.has(page.path)) problems.push(`${at}: duplicate path ${page.path}`);
    paths.add(page.path);
    if (page.file || page.path) {
      const outFile = pageOutputFile(page);
      if (outputFiles.has(outFile)) problems.push(`${at}: duplicate output file ${outFile}: page ${outputFiles.get(outFile)} writes the same file, so one page would silently overwrite the other`);
      else outputFiles.set(outFile, page.id);
    }
    if (!page.title) problems.push(`${at}: needs a title`);
    if (page.program !== undefined && !PROGRAMS.includes(page.program)) problems.push(`${at}: program is one of ${PROGRAMS.join(", ")}, or left out for brand red`);
    for (const p of blockProblems(page)) problems.push(`${at}: ${p}`);
    for (const b of page.blocks || []) {
      if (b.type === "form" && !forms[b.form]) problems.push(`${at}: block ${b.id} names form "${b.form}", which has no definition`);
      if (b.type === "involve") for (const it of b.items || []) if (it.form && !forms[it.form]) problems.push(`${at}: ${b.id}.${it.id} names form "${it.form}", which has no definition`);
      // Every icon an editor names must be one the site draws (src/render/icons.mjs).
      JSON.stringify(b, (k, v) => { if (k === "icon" && !ICONS.includes(v)) problems.push(`${at}: ${b.id} names icon "${v}"; the icons are ${ICONS.join(", ")}`); return v; });
      photos(b, `${at}: ${b.id}`);
    }
    pages.push(page);
  }

  for (const p of textProblems(textRegistry, textEdits)) problems.push(`content/text.json: ${p}`);

  // Rooms: one record each; a published room becomes a page (src/render/places.mjs).
  const places = {};
  for (const f of readDir("content/places")) {
    const place = readJson(`content/places/${f}`);
    if (`${place.id}.json` !== f) problems.push(`content/places/${f}: id "${place.id}" does not match the file name`);
    for (const p of placeProblems(place, { media: mediaIds, production })) problems.push(`content/places/${f}: ${p}`);
    if (place.published) for (const s of photoSlots(place)) { const r = photoRef(s.ref); if (r?.link && !links.has(r.id)) links.set(r.id, r); }
    places[place.id] = place;
  }
  for (const page of pages) for (const b of page.blocks || []) {
    if (b.type === "directions" && !places[b.place]?.published) problems.push(`content/pages: ${page.id}.${b.id} names room "${b.place}", which is not a published room`);
    if (b.type === "questions") for (const p of questionProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "workshops") for (const p of workshopProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "cards") for (const p of cardProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "words") for (const p of wordProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "ribbons") for (const p of ribbonProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "directory") for (const p of directoryProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "pagehead") for (const p of pageheadProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "resources") for (const p of resourceProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "embed") for (const p of embedProblems(b)) problems.push(`content/pages: ${page.id}.${b.id}: ${p}`);
    if (b.type === "program" && b.embed) for (const p of embedProblems(b.embed)) problems.push(`content/pages: ${page.id}.${b.id}: video ${p}`);
    if (b.type === "program") for (const p of programProblems(b)) problems.push(`content/pages: ${page.id}.${p}`);
    if (b.type === "schedule") for (const d of b.dropIn || []) if (!["peer", "craft", "workshops", "other"].includes(d.program) || !d.href) problems.push(`content/pages: ${page.id}.${b.id}: each drop-in page names a program (peer, craft, workshops or other) and an address`);
    if (b.type === "hero") for (const c of b.circles || []) if (!c.media || !c.label || !c.href) problems.push(`content/pages: ${page.id}.${b.id}: each circle needs a photo, a label and an address`);
  }

  // Hub events: the site's own event records (content/hub-events.json), one each; every record shown
  // becomes a page at its address (src/render/hubevents.mjs). The Hub Events part of the staff page
  // saves whole records that lay over these at draw time (src/shared/structure.mjs).
  const hubEventsFile = readJson("content/hub-events.json");
  if (hubEventsFile.schema !== "bss.hubevents/1") problems.push("content/hub-events.json: schema must be bss.hubevents/1");
  const hubEvents = sortHubEvents(hubEventsFile.events || []);
  for (const ev of hubEvents) {
    for (const p of hubEventProblems(ev, { media: mediaIds, places, production })) problems.push(`content/hub-events.json: ${p}`);
    photos(ev, `content/hub-events.json: ${ev.id || "an event"}`);
    photos({ photos: ev.gallery || [] }, `content/hub-events.json: ${ev.id || "an event"} gallery`);
  }

  // Events: Connect's public list when the build read it, else the fixture. A room Connect names in
  // words that match no room here comes with the list as a place of its own, shown unlinked.
  const feedRules = readJson("content/connect-feed.json");
  for (const p of feedRuleProblems(feedRules, places)) problems.push(`content/connect-feed.json: ${p}`);
  const eventsAt = feed?.events ? "Connect's public event list" : "content/fixtures/events.json";
  const events = feed?.events ? structuredClone(feed.events) : readJson("content/fixtures/events.json");
  const rooms = events.rooms || {};
  delete events.rooms;
  for (const p of eventPlaceProblems(events, { ...places, ...rooms })) problems.push(`${eventsAt}: ${p}`);
  const series = seriesIds(feedRules);
  for (const e of events.dated || []) if (e.series && !series.includes(e.series)) problems.push(`${eventsAt}: ${e.id} is in series "${e.series}"; the series are ${series.join(", ")} (content/connect-feed.json)`);
  for (const page of pages) for (const b of page.blocks || []) if (b.series && !series.includes(b.series)) problems.push(`content/pages: ${page.id}.${b.id} names series "${b.series}"; the series are ${series.join(", ")} (content/connect-feed.json)`);
  photos(events, eventsAt);
  events.places = { ...eventPlaces(places), ...rooms };
  // The wall and the team: Connect's exports when the build read them (ops/connect-feed.mjs). Without them a
  // published site shows the team page its words without people; the wall's approved defaults
  // (ops/wall-defaults.mjs) fill the places Connect's list leaves under the display count, so a
  // published wall always stands full.
  const wallRead = feed?.wall ? structuredClone(feed.wall) : production ? { schema: "bss.wall-fixture/1", fixture: false, notes: [] } : readJson("content/fixtures/wall-notes.json");
  const wall = production ? wallWithDefaults(wallRead) : wallRead;
  // The team: Connect's public profiles (src/render/team.mjs). Each published one gets a page.
  const teamAt = feed?.team ? "Connect's public team export" : "content/fixtures/team.json";
  const alumniSource = readJson("content/alumni-history.json");
  if (alumniSource.schema !== "bss.alumni-source/1" || typeof alumniSource.enabled !== "boolean") problems.push("content/alumni-history.json: a typed enabled flag is required");
  const alumni = production ? emptyHistory() : publicHistory(readJson("content/fixtures/alumni-history.json"));
  const alumniState = production ? (alumniSource.enabled ? "unavailable" : "disabled") : "fixture";
  // Current public recognition is runtime-only; no immutable profile can outlive a withdrawal.
  const team = production ? { schema: "bss.team-fixture/1", source: "connect", fixture: false, people: [] } : feed?.team ? structuredClone(feed.team) : readJson("content/fixtures/team.json");
  if (production && feed?.team) for (const p of teamProblems(feed.team, { media: mediaIds, production })) problems.push(`${teamAt}: ${p}`);
  for (const p of teamProblems(team, { media: mediaIds, production })) problems.push(`${teamAt}: ${p}`);
  if (team.source !== "connect") photos({ people: publicPeople(team) }, teamAt);
  const slugs = new Set(publicPeople(team).map((p) => p.slug));
  for (const page of pages) for (const b of page.blocks || []) {
    if (b.type === "team") for (const g of b.groups || []) if (!GROUPS.includes(g.group)) problems.push(`content/pages: ${page.id}.${b.id}: each group is one of ${GROUPS.join(", ")}`);
    if (b.type === "person" && !slugs.has(b.person)) problems.push(`content/pages: ${page.id}.${b.id} names "${b.person}", who has no public profile`);
  }
  if (production) {
    // Fixtures are typed by hand for review. A published site reads Connect, or shows nothing.
    if (events.fixture) problems.push("production: the event timetable would come from a hand-typed fixture; it needs Connect's public event export");
    if (resources.fixture) problems.push("production: the resource list would come from a sample; it needs Connect's approved public resource export");
  }
  // Each form is served in its own state; an open one outside its shipped intake window is served closed (src/shared/form-window.mjs).
  for (const def of Object.values(forms)) for (const p of windowProblems(def)) problems.push(`content/forms/${def.key}.json: ${p.code} at ${p.at}`);
  const served = servedForms(forms, now);
  if (launch) for (const def of Object.values(served)) for (const p of definitionProblems(def)) problems.push(`launch: content/forms/${def.key}.json: ${p.code} at ${p.at || "(form)"}`);
  if (problems.length) throw Object.assign(new Error(`The content has ${problems.length} problem(s):\n  ${problems.join("\n  ")}`), { problems });
  const text = resolveText(textRegistry, textEdits);
  const roomPages = placePages(places, makeT(text));
  for (const p of roomPages) if (paths.has(p.path)) throw new Error(`content/places: ${p.path} is also a page in content/pages`);
  const peoplePages = personPages(team, makeT(text));
  for (const p of peoplePages) if (paths.has(p.path)) throw new Error(`${teamAt}: ${p.path} is also a page in content/pages`);
  // A closed form's review page, on the prototype only (src/render/blocks/form.mjs).
  const previewPages = production ? [] : formPreviewPages(forms, makeT(text));
  for (const p of previewPages) if (paths.has(p.path)) throw new Error(`content/forms: ${p.path} is also a page in content/pages`);
  const eventPages = hubEventPages(hubEvents, makeT(text), site);
  for (const p of eventPages) if (paths.has(p.path) || roomPages.some((r) => r.path === p.path) || peoplePages.some((r) => r.path === p.path)) throw new Error(`content/hub-events.json: ${p.path} is also a page in content/pages or a made page`);
  const allPages = [...pages, ...roomPages, ...peoplePages, ...eventPages, ...previewPages];
  for (const p of duplicateOutputProblems(allPages)) throw new Error(`content: ${p}`);
  return {
    site, routes, media, links: [...links.values()], mood, forms: served, pages: allPages, places, events, hubEvents, wall, team, alumni, alumniState, alumniSource, resources, courses, textRegistry, text,
    editable: editableWords({ site, pages, text }, { ...floor, text: floorText }, textRegistry),
    edits: { applied: overlay.applied, skipped: overlay.problems },
    builtEdits: Object.fromEntries(overlay.applied.map(target => [target, edits[target].trim()])),
    // the files before any saved word, for the page function to lay a published revision over (src/render/site.mjs)
    floor: { ...floor, text: floorText }, givenTextEdits,
  };
}

/* Every word the edit button can change: { target: { shown, floor?, where? } }, floor only where
   an edit moved it, where (from text.json) for lines that are not part of a page's own content.
   Rooms and people pages are made from their own records, and are edited there. */
function editableWords(built, floor, registry) {
  const floorOf = new Map([
    ...floor.pages.flatMap((p) => pageStrings(p).map((s) => [s.target, s.value])),
    ...siteStrings(floor.site).map((s) => [s.target, s.value]),
    ...textStrings(floor.text).map((s) => [s.target, s.value]),
  ]);
  const out = {};
  const shown = [...built.pages.flatMap(pageStrings), ...siteStrings(built.site), ...textStrings(built.text)];
  /* A page word's section, by the heading its block carries (WF89-87): More words shows it as
     the word's `where`, so the same sentence in two sections reads as two different rows. */
  const sectionOf = {};
  for (const p of built.pages) for (const b of p.blocks || []) {
    if (!b?.id) continue;
    const name = typeof b.title === "string" && b.title.trim() ? b.title.trim() : BLOCKS[b.type]?.label || "";
    if (name) sectionOf[`${p.id}:${b.id}`] = name;
  }
  for (const s of shown) {
    const f = floorOf.get(s.target);
    if (f === undefined) continue;
    out[s.target] = f === s.value ? { shown: s.value } : { shown: s.value, floor: f };
    if (s.target.startsWith("text:")) out[s.target].where = registry.text[s.target.slice(5)].where;
    else if (s.block) { const sec = sectionOf[s.target.split(":")[1] + ":" + s.block]; if (sec) out[s.target].where = sec; }
  }
  // values that are not words, each with its kind (src/shared/edits.mjs, kindAt)
  const floorValues = new Map([...floor.pages.flatMap(pageValues), ...siteValues(floor.site)].map((v) => [v.target, v.value]));
  for (const v of [...built.pages.flatMap(pageValues), ...siteValues(built.site)]) {
    const f = floorValues.get(v.target);
    if (f === undefined) continue;
    out[v.target] = { shown: v.value, ...(f === v.value ? {} : { floor: f }), kind: v.kind, ...(v.options ? { options: v.options } : {}) };
  }
  return out;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

function moodCss(mood) {
  return mood.moods.map((m) => `.mood-${m.id}{--mood:${m.color}}`).join("\n") + "\n";
}

/* The bus page's route colours are Metro's own, from the timetable data the same
 * build reads (content/transit/transit-data.json): a badge wears its route's
 * published colour, and the stop strip's spine and dots match. Generated like the
 * mood colours — the only colour literals a build may add, and they come from the
 * feed, never from a hand. */
/* A badge's words must read on the route's colour: Metro's published text
 * colour stands where it contrasts enough (4.5:1, the accessibility check's
 * line for text this size); where it does not, the badge takes whichever of
 * black or white reads better. The background is always Metro's own. */
const relLum = (hex) => {
  const c = [0, 2, 4].map((i) => parseInt(String(hex).substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
export function routeCss(routes) {
  return (routes || []).map((r) => {
    const cls = String(r.name).replace(/[^A-Za-z0-9-]/g, "-");
    let text = r.textColor;
    /* A route with no published text colour has no contrast to measure — relLum of a
       missing colour is NaN and NaN < 4.5 is false, so the fallback below would never
       run and the badge would ship color:#undefined. A missing colour takes the
       fallback directly. */
    if (!text || contrast(r.color, text) < 4.5) text = contrast(r.color, "000000") >= contrast(r.color, "FFFFFF") ? "000000" : "FFFFFF";
    return `.bus-badge--r${cls}{background:#${r.color};color:#${text}}\n.bus-strip--r${cls}::before{background:#${r.color}}\n.bus-strip--r${cls} li::before{border-color:#${r.color}}`;
  }).join("\n") + "\n";
}

/* Queue item 22: the Google Analytics configuration a build carries, or null. Configuration is
   environment only, as for the forms and the Connect feed: GA_MEASUREMENT_ID names the property.
   The id is carried only when it has a measurement id's shape, so an unverified or mistyped value
   measures nothing rather than sending this site's visits to the wrong property. The closed lists
   travel with it: the forwarder (src/client/analytics.js) sends no form or place outside them. */
export function analyticsConfig(env = process.env, { forms = {}, places = {} } = {}) {
  const id = (env.GA_MEASUREMENT_ID || "").trim();
  if (!/^G-[A-Z0-9]{4,}$/.test(id)) return null;
  // loadContent keys both by the value the forwarder checks: a form's key, a place's id.
  const keys = (v) => (Array.isArray(v) ? v.map((x) => x.key || x.id) : Object.keys(v || {}));
  return { id, forms: keys(forms).filter(Boolean), places: keys(places).filter(Boolean) };
}

export function cspHeader(ga = false) {
  const inline = crypto.createHash("sha256").update(INLINE_JS).digest("base64");
  // The Google hosts are Google's own list for the GA4 tag (its CSP guide), present only when the
  // build carries a measurement id: an unconfigured build allows no third-party script at all.
  return [
    "default-src 'self'",
    `script-src 'self' 'sha256-${inline}'${ga ? " https://*.googletagmanager.com" : ""}`,
    "style-src 'self'",
    /* The bus map's tiles come from CARTO's basemap service (OpenStreetMap data), named here
       whether or not analytics is configured: they are the one outside image the site loads. */
    `img-src 'self' data: https://server.arcgisonline.com${ga ? " https://*.google-analytics.com https://*.googletagmanager.com" : ""}`,
    "font-src 'self'",
    `connect-src 'self'${ga ? " https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com" : ""}`,
    // An Instagram reel shows in Instagram's own frame (blocks/embed.mjs); the staff page's preview
    // frames this site's own /api/staff/preview/ (staff.js).
    "frame-src 'self' https://www.instagram.com",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

/* The headers every path gets. _headers carries them for the static files; the page function sets the same on
   the pages it draws, because Netlify does not lay _headers over a function's answer. */
export function siteHeaders({ prototype, ga = false }) {
  return [
    `Content-Security-Policy: ${cspHeader(ga)}`,
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy: same-origin",
    ...(prototype ? ["X-Robots-Tag: noindex"] : []),
  ];
}

function headersFile({ prototype, ga = false, dataFiles = [] }) {
  const all = siteHeaders({ prototype, ga });
  return [
    "/*", ...all.map((h) => `  ${h}`), "",
    // File names carry a content hash: a change is a new URL, so the old one may be cached forever.
    "/assets/css/*", "  Cache-Control: public, max-age=31536000, immutable", "",
    "/assets/js/*", "  Cache-Control: public, max-age=31536000, immutable", "",
    "/assets/vendor/*", "  Cache-Control: public, max-age=31536000, immutable", "",
    "/media/*", "  Cache-Control: public, max-age=31536000, immutable", "",
    // Fonts and brand files keep their names, so they are cached for a week, not forever.
    "/assets/fonts/*", "  Cache-Control: public, max-age=604800", "",
    "/assets/brand/*", "  Cache-Control: public, max-age=604800", "",
    // An event can move, so a calendar file is checked again after an hour.
    "/calendar/*", "  Content-Type: text/calendar; charset=utf-8", "  Cache-Control: public, max-age=3600", "",
    // The search index is rebuilt at every publish, like the sitemap; an hour's grace, as a calendar file.
    "/search-index.json", "  Cache-Control: public, max-age=3600", "",
    "/search-index-slim.json", "  Cache-Control: public, max-age=3600", "",
    // A catalogue page's held-back data is rebuilt at every publish too, so it takes the same grace.
    ...dataFiles.flatMap((f) => [f, "  Cache-Control: public, max-age=3600", ""]),
  ].join("\n");
}

/* Live addresses that move get a 301 — but only once the page they move to exists. Until then
   they stay on the live site and are listed in the report as waiting. */
export function redirectsFile(routes, pages, built) {
  const lines = [];
  const waiting = [];
  const topic = { "/resources/basic-needs": "basic-needs", "/resources/health": "health", "/resources/identity-based": "identity-based", "/resources/general": "general" };
  for (const r of routes) {
    if (!r.live || !r.path || r.live.includes("{")) continue;
    const from = encodeURI(r.live);
    if (r.disposition === "redirect" || (r.disposition === "replace" && r.live !== r.path.replace(/\/$/, ""))) {
      const to = topic[r.live] ? `${r.path}?topic=${topic[r.live]}` : r.path;
      if (built.has(r.path)) lines.push(`${from}  ${to}  301`);
      else waiting.push(`${r.live} -> ${to}`);
    }
  }
  for (const p of pages) for (const a of p.aliases || []) if (!lines.some((l) => l.startsWith(`${a} `))) lines.push(`${a}  ${p.path}  301`);
  /* The Academic Support Navigator was removed (23 Nov 2026): its old address lands
   * on the Resources page itself, which still stands. */
  if (built.has("/resources/")) lines.push("/explore/academic-support  /resources/  301");
  /* The two section roots build no page of their own: /join/ and /about/ land on the
   * landing page the navigation itself leads with for each section — Get Involved for
   * Join (also the header action's target) and What We Do for About, each the first
   * child in its nav group. One line each: both matchers (Netlify's and the page
   * function's) take a line's address with or without its final slash. */
  if (built.has("/join/get-involved/")) lines.push("/join  /join/get-involved/  301");
  if (built.has("/about/what-we-do/")) lines.push("/about  /about/what-we-do/  301");
  // Last, so a person's own old address (an alias above) wins over the catch-all for their group.
  if (built.has(TEAM_PATH)) lines.push(...teamRedirects());
  return { text: lines.join("\n") + "\n", waiting };
}

/* A production build replaces the live site at the same address, so nothing may still lean on it: every
   live address in content/routes.json needs a page here or an alias to one, and every link needs a built
   page. The prototype lists these in its report; production refuses them. */
export function cutoverProblems({ routes, pages, builtPaths, pendingLinks }) {
  const built = new Set(builtPaths);
  const aliases = new Set(pages.flatMap((p) => p.aliases || []));
  return [
    ...routes.filter((r) => r.live && !r.live.includes("{") && !aliases.has(r.live) && !built.has(r.path))
      .map((r) => `production: the live address ${r.live} (${r.disposition}) has no page here to answer it`),
    ...pendingLinks.map((p) => `production: a link goes to ${p}, which this site does not build`),
  ];
}


/* The search index builder lives with the renderers (src/render/search-index.mjs): the build
   writes its result to dist/search-index.json, and the published site rebuilds the same index
   at every publish from the site as composed then (netlify/lib/search-index.mjs; PF-3). It is
   re-exported here, where it used to live, for the callers and tests that import it from the
   build. */
export { searchIndex };

/* What the events refresh (netlify/lib/live-events.mjs) needs to render a page's event blocks again
   from Connect's current list: those blocks as the build had them, the rules that map Connect's list,
   the rooms, and the list the build used, which it answers with when Connect cannot be read. A page
   built from the fixture answers with the fixture, so a prototype never calls Connect. */
export function eventsForServer(content, { connect }) {
  const pages = {};
  for (const page of content.pages) {
    const blocks = (page.blocks || []).filter(refreshes);
    if (blocks.length) pages[page.id] = { path: page.path, blocks, sections: sectionPrograms(page) };
  }
  return {
    source: connect ? "connect" : "fixture",
    rules: connect ? readJson("content/connect-feed.json") : null,
    built: content.events,
    placeNames: eventPlaces(content.places),
    places: content.places,
    programs: [...pagePrograms(content.pages)],
    pages,
  };
}

/* `connect` reads Connect's public events and resources (ops/connect-feed.mjs) in place of the
   fixtures; production always does, and refuses to build when Connect cannot be read, so the site
   already published stays up. `connectConfig` is for tests: Connect's address, key and a fetch.
   `feedRules` is for tests too: content/connect-feed.json with its `exports` turned on or off. */
/* One line per event type Connect uses that content/connect-feed.json does not name: how many events, the program each
   was shown as, and their ids. The command line prints these on every production build, not only with --verbose. */
export function unnamedLines(unnamed = []) {
  return unnamed.map(({ type, shown }) => {
    const n = shown.reduce((sum, s) => sum + s.events.length, 0);
    return `event type ${JSON.stringify(type)} is not named in content/connect-feed.json: ${n} event${n === 1 ? "" : "s"} shown as ${shown.map((s) => `${s.program} (${s.events.join(", ")})`).join(", ")}`;
  });
}

/* The file a page is written to, relative to the output folder: its own `file` when it
   names one, otherwise its path's index.html. Two pages resolving to one file would
   silently overwrite each other in the write loop, so the resolved name — not only
   the path — is what duplicate checks compare. */
export function pageOutputFile(page) {
  const rel = page.file ? page.file : `${String(page.path || "").replace(/^\//, "")}index.html`;
  return path.posix.normalize(rel);
}

export function duplicateOutputProblems(pages) {
  const seen = new Map();
  const problems = [];
  for (const page of pages || []) {
    if (!page.file && !page.path) continue;
    const file = pageOutputFile(page);
    const first = seen.get(file);
    if (first) problems.push(`pages ${first.id} and ${page.id} both write the output file ${file}`);
    else seen.set(file, page);
  }
  return problems;
}

export async function build({ production = false, launch = production, today = null, out = path.join(ROOT, "dist"), serverDir = path.join(ROOT, ".build"), media = true, fetchMedia = false, textEdits = {}, edits = undefined, editsFloors = undefined, connect = production, connectConfig = undefined, feedRules = null, log = () => {} } = {}) {
  /* A records file still standing in content/ means a publish was assembled without its
   * write-back (ops/write-back.mjs): the build would ship files that do not hold the records
   * the staff page saved, and say nothing about it. Refuse, naming them, before anything is
   * built — a file silently stale is the one outcome the write-back exists to prevent. */
  const standing = recordsStandingProblems(ROOT);
  if (standing.length) throw Object.assign(new Error(standing.join("\n")), { problems: standing });
  const prototype = !production;
  let feed = null;
  if (connect) {
    feed = await readConnectFeed(connectConfig === undefined ? feedConfig() : connectConfig, feedRules || JSON.parse(fs.readFileSync(path.join(ROOT, "content/connect-feed.json"), "utf8")));
    if (feed.problem) throw Object.assign(new Error(`Connect: ${feed.problem}. Nothing was built.`), { problems: [feed.problem] });
    for (const d of feed.dropped) log(`connect: left out ${d}`);
    for (const line of unnamedLines(feed.unnamed)) log(`connect: ${line}`);
  }
  const day = today || chicagoDate();
  const content = loadContent({ production, launch, textEdits, edits, editsFloors, feed, now: today ? Date.parse(`${today}T12:00:00-06:00`) : Date.now() });
  /* The Campus Events Explorer's read (item 41): the two public feeds, read here for the page's
   * first rendering and merged with Connect's dated programs. A production build whose feeds
   * cannot be read still builds — Connect was already read above, and /api/campus-events reads
   * the feeds again at run time — but it says so, and its page starts from Connect's list alone. */
  const campusWindow = { from: day, to: addDays(day, 62) };
  const badgerCampus = fromConnectRows(nextDated(content.events, day, Infinity));
  const byStart = (a, b) => Date.parse(a.start) - Date.parse(b.start) || a.title.localeCompare(b.title);
  let campusData;
  if (production) {
    try {
      const got = await fetchCampusEvents({ today: day, fetchImpl: connectConfig?.fetch || fetch });
      const events = [...got.events, ...mergeCampusEvents({ badger: badgerCampus }, campusWindow).events].sort(byStart);
      campusData = { events, updated: got.updated, stale: false, partial: got.partial === true, report: { ...got.report, shown: events.length } };
    } catch (e) {
      const events = mergeCampusEvents({ badger: badgerCampus }, campusWindow).events;
      campusData = { events, updated: null, stale: true, partial: false, report: { read: { uw: 0, union: 0, unionTitles: 0 }, shown: events.length, dropped: [`the campus feeds could not be read at build (${e.message})`] } };
    }
  } else {
    campusData = { events: [...fixtureCampusEvents(day), ...badgerCampus].sort(byStart), updated: null, stale: false, partial: false, report: null };
  }
  for (const d of campusData.report?.dropped || []) log(`campus: left out ${d}`);

  const ga = analyticsConfig(process.env, content);

  /* What this build is (versioning convention, 28 Nov 2026): package.json's version, the commit
     it was built from, the day and the context. Stamped into the output as build-info.json,
     carried in server.json for the pages the API renders, and drawn in every page's footer, so
     the site can say what it is (ops/build-info.mjs). */
  const info = buildInfo({ production, today: day });

  if (!out.startsWith(ROOT + path.sep)) throw new Error(`refusing to write outside the project: ${out}`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const d of ["fonts", "brand", "icons"]) copyDir(path.join(ROOT, "assets", d), path.join(out, "assets", d));

  // Photos: the library's variants, then every linked photo (fetched once into local/media-links/).
  // Without photos (tests, --no-media) a linked photo renders from its cached record or a placeholder.
  const mediaResult = media ? await buildMedia(path.join(out, "media"), { fetchMissing: fetchMedia, log }) : { files: [], encoded: 0 };
  const linkResult = media ? await buildLinks(content.links, path.join(out, "media"), { fetchMissing: fetchMedia, production, log }) : { items: linkPlaceholders(content.links), files: [], encoded: 0, fetched: 0 };
  const allMedia = { ...content.media, items: [...content.media.items, ...linkResult.items] };

  const min = await minifiers();
  /* Styles, split the way the scripts are split: a shared core (tokens, base, layout and
     the shared blocks.css), one file per block stylesheet, and a tail (forms, motion and
     the generated rules). The layout links a page's files in the old concatenation
     order — core, the page's blocks in the library's order, tail — so the cascade a
     page sees is the order it always was, while a page downloads only its own blocks'
     files instead of every block's. Every file is named by its own content and cached
     immutably, as the one file was. */
  const readStyle = (f) => fs.readFileSync(path.join(ROOT, "src/styles", f), "utf8");
  const generatedCss = "\n/* generated: photo focal points */\n" + mediaCss(allMedia.items)
    + "/* generated: mood colours (content/widgets/mood.json) */\n" + moodCss(content.mood)
    + routeCss(readJson("content/transit/transit-data.json").routes);
  fs.mkdirSync(path.join(out, "assets/css"), { recursive: true });
  const emitCss = (stem, source) => {
    const text = min.css(source);
    const name = `${stem}.${hash(text)}.css`;
    fs.writeFileSync(path.join(out, "assets/css", name), text);
    return { name, href: `/assets/css/${name}`, bytes: Buffer.byteLength(text) };
  };
  const cssCore = emitCss("core", CSS_ORDER.filter((f) => f !== "forms.css" && f !== "motion.css").map(readStyle).join("\n"));
  const cssBlocks = {};
  for (const f of blockStyles()) {
    const key = f.split("/").pop();
    cssBlocks[key] = emitCss(key.replace(/\.css$/, ""), readStyle(f));
  }
  const cssTail = emitCss("tail", ["forms.css", "motion.css"].map(readStyle).join("\n") + generatedCss);
  const cssFiles = { core: cssCore, ...cssBlocks, tail: cssTail };

  /* Scripts: every browser module plus the shared form rules, each file named by its
     own content, so one file's change renames that file alone and a returning visitor
     re-downloads only it. Relative imports between the modules are rewritten to the
     hashed names as each file is written. The staff console's modules are the
     exception (source-exposure audit, F-1, 15 November 2026): the sign-in shell
     (staff-signin.js) ships with the pages, but the console behind it — staff.js
     and the edit button — is written beside server.json instead, where the
     functions carry it (netlify.toml, included_files) and the API serves it only to a signed-in
     staff session (netlify/lib/router.mjs, staffClient). text.js, which both halves import, is
     written to both places, under its plain name there, so the gated pair's own
     relative imports keep working unchanged. */
  const jsFiles = fs.readdirSync(path.join(ROOT, "src/client")).filter((f) => f.endsWith(".js")).sort()
    .map((f) => ({ name: f, text: fs.readFileSync(path.join(ROOT, "src/client", f), "utf8") }));
  jsFiles.push({ name: "forms.mjs", text: fs.readFileSync(path.join(ROOT, "src/shared/forms.mjs"), "utf8") });
  jsFiles.push({ name: "event-state.mjs", text: fs.readFileSync(path.join(ROOT, "src/shared/event-state.mjs"), "utf8") });
  for (const f of jsFiles) f.text = await min.js(f.text, f.name);
  fs.mkdirSync(path.join(out, "assets/js"), { recursive: true });
  const GATED = new Set(["staff.js", "edit.js"]);
  const gatedDir = path.join(serverDir, "staff-client");
  fs.mkdirSync(gatedDir, { recursive: true });
  const js = {};
  const nameWith = (name, h) => name.replace(/\.(js|mjs)$/, `.${h}.$1`);
  /* Every relative import in the shipped set names a file in the same set; rewrite
     each to that file's hashed name. A name outside the set is left alone — the
     build's own check below stops on a block naming a client that does not exist,
     and deliveredProblems stops on a shipped file that cannot be read. */
  const rewriteImports = (text, hashes) => text.replace(/(from\s*["']|import\s*\(\s*["']|import\s*["'])\.\/([a-z0-9-]+\.(?:js|mjs))(["'])/g,
    (m, pre, name, post) => (hashes.has(name) ? `${pre}./${nameWith(name, hashes.get(name))}${post}` : m));
  /* A file's name must hash its SHIPPED bytes — the text after its imports are
     rewritten — or a change to a shared module (text.js, fetch-timeout.js) would
     rename that module alone while every importer's shipped bytes changed under
     an unchanged name, and a returning visitor's cached importer would reach for
     a file the new deploy no longer holds. So the hashes settle to a fixed
     point: rewrite with the current names, re-hash, repeat until no name moves.
     The module graph is acyclic in practice; the bound turns a cycle into a
     build failure instead of a wrong name. */
  const originals = new Map(jsFiles.filter((f) => !GATED.has(f.name)).map((f) => [f.name, f.text]));
  const shipped = new Map(originals);
  let hashes = new Map([...originals].map(([name, text]) => [name, hash(text)]));
  for (let round = 0; round < 12; round++) {
    let moved = false;
    for (const [name, text] of originals) {
      const out = rewriteImports(text, hashes);
      shipped.set(name, out);
      const h = hash(out);
      if (h !== hashes.get(name)) { hashes.set(name, h); moved = true; }
    }
    if (!moved) break;
    if (round === 11) throw new Error("client script hashes did not settle — an import cycle among src/client modules?");
  }
  for (const f of jsFiles) {
    if (GATED.has(f.name)) { fs.writeFileSync(path.join(gatedDir, f.name), f.text); continue; }
    const outName = nameWith(f.name, hashes.get(f.name));
    fs.writeFileSync(path.join(out, "assets/js", outName), shipped.get(f.name));
    js[f.name] = `/assets/js/${outName}`;
    if (f.name === "text.js") fs.writeFileSync(path.join(gatedDir, f.name), f.text);
  }
  for (const b of Object.values(BLOCKS)) for (const c of [].concat(b.client || [])) if (!js[c]) throw new Error(`block ${b.type} names client ${c}, which is not in src/client/`);

  /* Vendored libraries (assets/vendor/, named in a block's `vendor` list): minified like the
     site's own files and renamed by content, so a library upgrade is a new address. A block
     that asks for a library the folder does not hold stops the build here, not at the page. */
  const vendor = {};
  const vendorDir = path.join(ROOT, "assets", "vendor");
  const vendorWanted = new Set(Object.values(BLOCKS).flatMap((b) => [].concat(b.vendor || [])));
  for (const name of vendorWanted) {
    const jsPath = path.join(vendorDir, `${name}.js`);
    const cssPath = path.join(vendorDir, `${name}.css`);
    if (!fs.existsSync(jsPath)) throw new Error(`a block asks for the ${name} library, which is not in assets/vendor/`);
    const vJs = await min.js(fs.readFileSync(jsPath, "utf8"), `${name}.js`);
    const vJsName = `${name}.${hash(vJs)}.js`;
    fs.mkdirSync(path.join(out, "assets/vendor"), { recursive: true });
    fs.writeFileSync(path.join(out, "assets/vendor", vJsName), vJs);
    vendor[name] = { js: `/assets/vendor/${vJsName}` };
    if (fs.existsSync(cssPath)) {
      const vCss = min.css(fs.readFileSync(cssPath, "utf8"));
      const vCssName = `${name}.${hash(vCss)}.css`;
      fs.writeFileSync(path.join(out, "assets/vendor", vCssName), vCss);
      vendor[name].css = `/assets/vendor/${vCssName}`;
    }
  }

  const assets = { css: cssCore.href, cssTail: cssTail.href, cssBlocks: Object.fromEntries(Object.entries(cssBlocks).map(([k, v]) => [k, v.href])), js, vendor, ...(ga ? { ga } : {}) };

  const data = {
    alumni: content.alumni, alumniState: content.alumniState, legal: {},
    events: content.events, eventsState: null,
    wallNotes: content.wall.notes,
    wallSample: content.wall.fixture ? content.wall.label : null,
    team: content.team, teamState: null, resourcesState: null,
    teamSample: content.team.fixture ? content.team.label : null,
    mood: content.mood,
    forms: content.forms,
    places: content.places,
    resources: content.resources.resources,
    resourcesSample: content.resources.fixture ? content.resources.label : null,
    resourcesUpdated: content.resources.sourceUpdatedAt,
    courses: content.courses.file.courses,
    courseInterests: content.courses.mapping.interests,
    coursesSample: content.courses.file.fixture ? content.courses.file.label : null,
    coursesUpdated: content.courses.file.sourceUpdatedAt,
    searchIndex: searchIndex(content, { today: day }),
    campusEvents: campusData,
    campusInterests: readJson("content/explore/interests.json"),
    transitData: readJson("content/transit/transit-data.json"),
    transitPanels: readJson("content/transit/panels.json"),
  };
  const builtPaths = content.pages.filter((p) => !p.file).map((p) => p.path);
  const programs = pagePrograms(content.pages);
  const pending = new Map();
  const pageReport = [];
  const dataFiles = [];
  const dupOut = duplicateOutputProblems(content.pages);
  if (dupOut.length) throw Object.assign(new Error(`The build would write one page over another:\n  ${dupOut.join("\n  ")}`), { problems: dupOut });
  for (const page of content.pages) {
    const ctx = makeContext({ site: content.site, media: allMedia, builtPaths, programs: new Map([...programs, ...sectionPrograms(page)]), routes: content.routes, data, text: content.text, today: day, prototype, assets, liveEvents: !!feed, path: page.path || null, buildInfo: info });
    const html = String(renderPage(ctx, page));
    const file = path.join(out, pageOutputFile(page));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    /* What a block on this page held back for its script to fetch on first use (ctx.defer):
       written beside the page, under the address the page names for it. */
    for (const d of ctx.deferred) {
      if (!page.path) throw new Error(`page ${page.id}: a block held data back (${d.file}) on a page with no address to keep it beside`);
      const deferredFile = path.join(out, page.path, d.file);
      fs.mkdirSync(path.dirname(deferredFile), { recursive: true });
      fs.writeFileSync(deferredFile, d.body);
      dataFiles.push(`${page.path}${d.file}`);
    }
    for (const p of ctx.pendingLinks) pending.set(p, [...(pending.get(p) || []), page.path || page.file]);
    pageReport.push({ id: page.id, path: page.path || `/${page.file}`, bytes: Buffer.byteLength(html) });
  }

  // One calendar file per upcoming dated event: the round calendar button on its card opens it.
  // An event id is a file name here, from Connect or the fixture: the joined path must stay inside
  // the calendar folder, or the build refuses rather than write outside the output tree.
  const calendarDir = path.join(out, "calendar");
  const calendarFile = (eventId) => {
    const file = path.join(out, icsPath(eventId));
    if (!file.startsWith(calendarDir + path.sep)) throw new Error(`event ${eventId}: its calendar file would be written outside the calendar folder`);
    return file;
  };
  const stamp = `${day.replace(/-/g, "")}T000000Z`;
  const calendar = nextDated(content.events, day, Infinity).filter(hasCalendarTimes);
  for (const r of calendar) {
    const file = calendarFile(r.event);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, eventIcs(r, { place: content.places[r.placeId] || (r.place ? { name: r.place.name } : null), origin: content.site.origin, stamp }));
  }

  const weeklyFiles = new Map();
  for (const r of rowsBetween(content.events, day, 7)) if (r.recurring && hasCalendarTimes(r) && !weeklyFiles.has(r.event) && !calendar.some((c) => c.event === r.event)) weeklyFiles.set(r.event, r);
  for (const r of weeklyFiles.values()) {
    const file = calendarFile(r.event);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, eventIcs(r, { place: content.places[r.placeId] || (r.place ? { name: r.place.name } : null), origin: content.site.origin, stamp }));
  }

  // The search page's index: the public pages and their words, for the visitor's browser.
  fs.writeFileSync(path.join(out, "search-index.json"), JSON.stringify({ schema: "bss.search-index/1", pages: data.searchIndex }) + "\n");
  fs.writeFileSync(path.join(out, "search-index-slim.json"), JSON.stringify({ schema: "bss.search-index-slim/1", pages: slimSearchIndex(data.searchIndex) }) + "\n");

  // The build's own record of what it is, at /build-info.json (versioning convention, 28 Nov 2026).
  fs.writeFileSync(path.join(out, "build-info.json"), JSON.stringify(info, null, 2) + "\n");

  if (production) {
    const left = cutoverProblems({ routes: content.routes, pages: content.pages, builtPaths, pendingLinks: [...pending.keys()] });
    if (left.length) throw Object.assign(new Error(`The site still leans on the live one in ${left.length} place(s):\n  ${left.join("\n  ")}`), { problems: left });
  }

  fs.writeFileSync(path.join(out, "_headers"), headersFile({ prototype, ga: !!ga, dataFiles }));
  const redirects = redirectsFile(content.routes, content.pages, new Set(builtPaths));
  const teamCatchalls = new Set(teamRedirects());
  const staticRedirects = production && feed?.team ? redirects.text.split("\n").filter(line => !teamCatchalls.has(line)).join("\n") : redirects.text;
  fs.writeFileSync(path.join(out, "_redirects"), staticRedirects);
  fs.writeFileSync(path.join(out, "robots.txt"), prototype
    ? "# Prototype: not for search engines.\nUser-agent: *\nDisallow: /\n"
    : `# Crawlers: please send a working email address in the HTTP From header (${content.site.origin}/crawlers/).\nUser-agent: *\nDisallow: /api/\nSitemap: ${content.site.origin}/sitemap.xml\n\n# AI training crawlers (exposure fixes, 30 November 2026): the named training crawlers are\n# refused everywhere. Search engines and the agents a person sends stay welcome, as does\n# every other crawler under the group above. The staff sign-in address is not named here\n# any more: a Disallow line is a signpost, and the page itself still asks for a sign-in.\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nUser-agent: anthropic-ai\nUser-agent: CCBot\nUser-agent: Google-Extended\nUser-agent: GoogleOther\nUser-agent: Applebot-Extended\nUser-agent: Bytespider\nUser-agent: Amazonbot\nUser-agent: meta-externalagent\nUser-agent: FacebookBot\nUser-agent: cohere-ai\nUser-agent: Diffbot\nUser-agent: ImagesiftBot\nUser-agent: Omgilibot\nUser-agent: YouBot\nUser-agent: Timpibot\nDisallow: /\n`);
  if (!prototype) {
    const urls = content.pages.filter((p) => !p.noindex && !p.file).map((p) => `  <url><loc>${content.site.origin}${p.path}</loc></url>`);
    fs.writeFileSync(path.join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  }

  // Each form's own page: the page the API serves for the form and the switch opens and closes.
  // A content page can also carry a form (the Alumni page carries its updates form, the email
  // list page its request form); the form's own page is written last so it wins either way.
  const formPages = {};
  for (const own of [false, true]) for (const p of content.pages) {
    if (p.generated === "form-preview") continue;
    for (const b of p.blocks || []) {
      if (b.type !== "form" || (p.path === `/forms/${b.form}/`) !== own) continue;
      formPages[b.form] = { id: p.id, path: p.path, title: p.title, blockId: b.id, blockTitle: b.title || null, closedIntro: b.closedIntro || null };
    }
  }

  // What the API needs to render a page, and a page's event blocks, the same way the build did.
  const server = {
    schema: "bss.server/1", prototype, buildInfo: info, assets, site: content.site, routes: content.routes, builtPaths,
    forms: content.forms, mood: content.mood, media: allMedia, text: content.text, editable: content.editable,
    events: eventsForServer(content, { connect: !!feed }),
    campus: { source: production ? "live" : "fixture", built: campusData, interests: data.campusInterests },
    transit: { schedule: readJson("content/transit/schedule.json") },
    headers: siteHeaders({ prototype, ga: !!ga }), redirects: redirects.text,
    // every page as the build rendered it, before the saved words: the page function draws pages from this
    render: siteSnapshot({
      alumniSource: content.alumniSource,
      floor: content.floor, builtEdits: content.builtEdits, textRegistry: content.textRegistry, textEdits: content.givenTextEdits, places: content.places, team: content.team, teamState: null, resourcesState: null,
      forms: content.forms, production, prototype, media: allMedia, routes: content.routes, data, assets, liveEvents: !!feed, builtPaths, hubEvents: content.hubEvents, buildInfo: info,
      shared: feed ? { source: "connect", exports: { team: !!feed.team, wall: !!feed.wall }, builtAt: new Date().toISOString() } : null,
    }),
    formPages,
  };
  fs.mkdirSync(serverDir, { recursive: true });
  fs.writeFileSync(path.join(serverDir, "server.json"), JSON.stringify(server));

  const report = {
    today: day, prototype, launch, buildInfo: info,
    connect: feed ? { events: feed.events.dated.length, weekly: feed.events.recurring.length, resources: feed.resources.resources.length, unnamed: feed.unnamed || [], ...(feed.team ? { team: publicPeople(feed.team).length } : {}), ...(feed.wall ? { wall: feed.wall.notes.length } : {}), dropped: feed.dropped, version: feed.version } : null,
    edits: content.edits,
    pages: pageReport,
    dataFiles,
    search: data.searchIndex.length,
    campus: campusData.report,
    calendar: calendar.map((r) => icsPath(r.event)),
    css: { files: Object.fromEntries(Object.entries(cssFiles).map(([k, v]) => [k, { name: v.name, bytes: v.bytes }])), bytes: Object.values(cssFiles).reduce((n, v) => n + v.bytes, 0) },
    js: Object.fromEntries(jsFiles.map((f) => [f.name, Buffer.byteLength(f.text)])),
    media: {
      variants: mediaResult.files.length + linkResult.files.length,
      encoded: mediaResult.encoded + linkResult.encoded,
      bytes: [...mediaResult.files, ...linkResult.files].reduce((n, f) => n + f.bytes, 0),
      linked: content.links.map((r) => ({ id: r.id, link: r.link })),
      fetched: linkResult.fetched,
    },
    pendingLinks: [...pending.entries()].sort().map(([p, from]) => ({ path: p, from: [...new Set(from)] })),
    redirectsWaiting: redirects.waiting,
  };
  // nothing ships that is not on the list, and nothing carries a note or a map (X2)
  const leaks = await deliveredProblems(out, { serverDir });
  if (leaks.length) throw Object.assign(new Error(`What browsers would be sent is not clean:\n  ${leaks.join("\n  ")}`), { problems: leaks });
  fs.writeFileSync(path.join(serverDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (isDirect(import.meta.url)) {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  try {
    const r = await build({
      production: process.argv.includes("--production"),
      launch: process.argv.includes("--production") || process.argv.includes("--launch"),
      today: arg("today") || null,
      media: !process.argv.includes("--no-media"),
      fetchMedia: process.argv.includes("--fetch-media"),
      connect: process.argv.includes("--production") || process.argv.includes("--connect"),
      textEdits: arg("text-edits") ? JSON.parse(fs.readFileSync(path.resolve(arg("text-edits")), "utf8")) : {},
      edits: arg("edits") ? readEditsFile(JSON.parse(fs.readFileSync(path.resolve(arg("edits")), "utf8"))) : undefined,
      editsFloors: arg("edits") ? readEditsFloors(JSON.parse(fs.readFileSync(path.resolve(arg("edits")), "utf8"))) : undefined,
      log: process.argv.includes("--verbose") ? console.log : () => {},
    });
    console.log(`built ${r.pages.length} pages for ${r.today}${r.prototype ? " (prototype)" : ""}${r.launch ? ", forms checked as published" : ""}`);
    console.log(r.connect ? `  from Connect: ${r.connect.events} events, ${r.connect.weekly} weekly groups, ${r.connect.resources} resources${r.connect.team != null ? `, ${r.connect.team} team profiles` : ""}${r.connect.wall != null ? `, ${r.connect.wall} Wall notes` : ""}${r.connect.dropped.length ? `; left out ${r.connect.dropped.length} (--verbose names them)` : ""}` : "  events and resources from the hand-typed fixtures");
    console.log(`  css ${r.css.bytes} B · js ${Object.values(r.js).reduce((a, b) => a + b, 0)} B · ${r.media.variants} image variants (${r.media.encoded} newly encoded)`);
    console.log(`  ${r.pendingLinks.length} internal links still point at the live site · ${r.redirectsWaiting.length} redirects wait for their page`);
    for (const line of unnamedLines(r.connect?.unnamed)) console.log(`  warning: ${line}`);
    if (r.campus) console.log(`  campus events: read ${r.campus.read.uw} UW + ${r.campus.read.union} Union (titles feed ${r.campus.read.unionTitles}), shown ${r.campus.shown}${r.campus.dropped.length ? `; left out ${r.campus.dropped.length} (--verbose names them)` : ""}`);
    if (r.edits.applied.length || r.edits.skipped.length) console.log(`  ${r.edits.applied.length} edited words laid over the files${r.edits.skipped.length ? `; skipped ${r.edits.skipped.length}: ${r.edits.skipped.join(", ")}` : ""}`);
  } catch (e) {
    console.error(e.message);
    finish(1);
  }
}
