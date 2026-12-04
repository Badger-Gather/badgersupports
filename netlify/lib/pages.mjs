/* Every page, drawn when it is asked for: the build's renderer, the build's snapshot (.build/server.json,
 * `render`) and the published revision of saved words (published.mjs) laid over it. This is how a save
 * reaches visitors with no deploy (owner, 24 Oct 2026; docs/ARCHITECTURE.md, "Publishing a save").
 *
 * Bounded: Netlify's CDN holds a page at most 30 minutes (25, then 5 while it draws it again), the browser
 * not at all. The revision is read from the store at every draw and never held (published.mjs), so a page drawn
 * after a save's clearing carries the save, whichever running copy draws it. The cache key ignores every query string but
 * the three the pages read, and no cookie or header, so nobody can ask past it. A page that shows a form's
 * state is drawn with each such form as it stands (intake.mjs currentForm), so a switch set on the staff
 * page is on the page once the switch clears its tags (formTags). The rows those answers stand on — a
 * form's settings and switch, and the programs' requesting switches (programs.mjs) — are not read from
 * the database at every draw: the draw takes them from the published store's held copy (draw-state.mjs),
 * refreshed at most hourly and emptied by every save that writes them, so an idle site's draws never wake
 * the database (owner, 8 Dec 2026). Nothing else is held between draws. If those forms
 * cannot be read, the page draws them as built and is held a minute, keeping its published words.
 * The application page (/forms/apply/) is drawn for the track its address names (?track=,
 * src/shared/apply-track.mjs), the third query the cache key varies on.
 *
 * If the revision cannot be read or the page cannot be drawn, the answer is the build's own file, held a
 * minute, so a fault is never kept for long. A path the build does not have answers the site's 404 page.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { many } from "./db.mjs";
import { sharedNow, combineShared } from "./live-content.mjs";
import { serverContent } from "./content.mjs";
import { currentRevision } from "./published.mjs";
import { searchIndexAnswer } from "./search-index.mjs";
import { maintenanceNow, maintenanceResponse } from "./maintenance.mjs";
import { sessionFrom } from "./staff.mjs";
import { handleRightsPage } from "./rights-page.mjs";
import { RIGHTS_PATH } from "./rights.mjs";
import { currentForm } from "./intake.mjs";
import { drawStateNow } from "./draw-state.mjs";
import { composeSite, renderSitePage, formsOn, hidePrograms } from "../../src/render/site.mjs";
import { trimSlash as dropSlash } from "../../src/shared/structure.mjs";
import { makeT } from "../../src/shared/text.mjs";
import { errorReference } from "./error-reference.mjs";
import { programsOff } from "./programs.mjs";
import { programForPage, programForTopic, withoutProgramOptions } from "../../src/shared/programs.mjs";
import { chicagoDate } from "../../src/render/context.mjs";
import { formTopicFromAddress as topicFromAddress } from "../../src/shared/program-topic.mjs";
import { applyTrackFromAddress, APPLY_TRACKS } from "../../src/shared/apply-track.mjs";
import { resourceFeedbackFromAddress, resourceFeedbackRedirect, RESOURCE_FEEDBACK_PATH } from "../../src/shared/resource-feedback.mjs";
import { refreshes } from "../../src/render/registry.mjs";
import { eventsNow } from "./live-events.mjs";

/* Data files the build writes for a browser to fetch that this function answers itself rather
   than leaving to dist: the search index, rebuilt at every publish (search-index.mjs), so the
   address is deliberately absent from the pages function's excludedPath. The guard test
   (test/deferred-data.test.mjs) holds every held-back file to the exclusion list or this one. */
export const FUNCTION_SERVED = ["/search-index.json"];

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
let dist = path.resolve(HERE, "..", "..", "dist");
/* Tests point it at their own build. */
export function useDist(dir) { dist = dir; composed = null; }

export const PAGE_CACHE = {
  "cache-control": "public, max-age=0, must-revalidate",
  "netlify-cdn-cache-control": "public, durable, s-maxage=1500, stale-while-revalidate=300",
  "netlify-vary": "query=topic|return|track",
};
const FALLBACK_CACHE = { "cache-control": "public, max-age=0, must-revalidate", "netlify-cdn-cache-control": "public, s-maxage=60", "netlify-vary": "query=topic|return|track" };

let composed = null; // { key, site }

function siteFor(snap, revision, shared = null, today = chicagoDate()) {
  const key = (revision ? `${revision.n}:${revision.stamp}:${revision.sstamp || 0}` : "none") + (shared?.key || "") + `@${today}`;
  if (composed?.key !== key || composed.snap !== snap) composed = { key, snap, site: composeSite(snap, revision?.edits, revision?.structure || null, shared, today) };
  return composed.site;
}

/* The site as published now: the snapshot with the current revision laid over it, or null when this build
   carries no snapshot (an older server.json, or a test's own content). */
export async function siteNow({ catalogues = true } = {}) {
  const c = serverContent();
  if (!c.render) return null;
  return siteFor(c.render, await currentRevision(), catalogues ? await sharedNow(c.render) : null);
}

/* The forms this page shows, as they stand now: { forms } (null when it shows none), or { failed: true } when
   they cannot be read, and the page draws them as built. A draw state (draw-state.mjs) is the
   page draw's held copy of the switch rows; without one the forms are read live. */
async function formsNow(page, now, draw = null) {
  const keys = formsOn(page);
  if (!keys.length) return { forms: null };
  const forms = {};
  try {
    for (const key of keys) {
      const f = await currentForm(key, { now, draw });
      if (f) forms[key] = { ...f.def, state: f.state, closedMessage: f.closedMessage };
    }
  } catch (e) {
    console.error(`pages: forms drawn as built (${e.code || e.message})`);
    return { forms: null, failed: true };
  }
  return { forms, scheduled: Object.values(forms).some(f => f.intakeWindow?.opensAt || f.intakeWindow?.closesAt) };
}

/* Every form switched to a Google Form, as { key: address }: a save empties the held copy
   (draw-state.mjs) and clears these pages from the CDN, so a save is in force as soon as its
   pages clear. Links to a switched form's page go straight to the address
   (src/render/context.mjs), and the form's own page answers with a redirect to it. When the
   rows cannot be read, no form counts as switched. */
async function googleFormsNow(draw = null) {
  if (draw) {
    const map = {};
    for (const [key, row] of Object.entries(draw.settings)) {
      const url = row.settings?.googleFormUrl;
      if (typeof url === "string" && url) map[key] = url;
    }
    return map;
  }
  try {
    const map = {};
    for (const r of await many("SELECT form_key, settings FROM form_settings")) {
      const url = r.settings?.googleFormUrl;
      if (typeof url === "string" && url) map[r.form_key] = url;
    }
    return map;
  } catch (e) {
    console.error(`pages: Google Form switches read as none (${e.code || e.message})`);
    return {};
  }
}

/* The cache tags a form's switch touches: its state answer (router.mjs) and every page that shows it. When the
   pages cannot be listed, every page. */
/* A page links to a form when any words it carries name the form's address: the render
   rewrites such a link to the Google address once the form is switched (src/render/context.mjs),
   on any page — not only a page that shows the form itself. */
export function linksToFormPage(page, key) {
  const at = new RegExp(`^/forms/${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[/?#]|$)`);
  const walk = (v) => typeof v === "string" ? at.test(v) : Array.isArray(v) ? v.some(walk) : v && typeof v === "object" ? Object.values(v).some(walk) : false;
  return walk(page);
}

export async function formTags(key) {
  try {
    const site = await siteNow();
    return [`form:${key}`, ...(site ? site.pages.filter((p) => formsOn(p).includes(key) || linksToFormPage(p, key)).map((p) => `page:${p.id}`) : [])];
  } catch {
    return [`form:${key}`, "page"];
  }
}

const headerPairs = (lines) => Object.fromEntries(lines.map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()]; }));
const showsTeam = page => page?.blocks?.some(b => b.type === "team" || b.type === "person");
const showsAlumni = page => page?.blocks?.some(b => b.type === "alumni" || (b.type === "pagehead" && b.timeline));
const showsLegal = page => page?.blocks?.some(b => b.type === "legal");
const showsEvents = page => page?.blocks?.some(refreshes);
/* The resources catalogue is read by more than the resources block itself: the site search
   draws its crisis records from it, a page opening floats named resource cards, and a cards
   row may carry the {resources} count in a card line. A page shows the catalogue when any of
   those stands on it; the wall's notes are read by the wall block alone. */
const showsResources = page => page?.blocks?.some(b => b.type === "resources" || b.type === "sitesearch" || (b.type === "pagehead" && b.floatCards?.length) || (b.type === "cards" && (b.items || []).some(it => (it.lines || []).some(l => typeof l === "string" && l.includes("{resources}")))));
const showsWall = page => page?.blocks?.some(b => b.type === "wall");
/* The catalogue kinds a page's draw actually reads, so a draw asks Connect only for those
   (Q-1329): a page with neither a resources nor a wall use issues no catalogue call at all. */
const catalogueKinds = page => [...(showsResources(page) ? ["resources"] : []), ...(showsWall(page) ? ["wall"] : [])];
const teamPath = pathname => pathname === "/about/our-team" || pathname.startsWith("/about/our-team/");
const PRIVATE_FAILURE = { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store", "retry-after": "60" };

/* Matches as Netlify's own matcher does, so the answer is the same whichever of _redirects and this function
   Netlify runs first: a line takes its address with or without a final "/", and a line ending "/*" takes its
   folder, with or without the "/", and everything below it. Case counts; the first matching line wins.
   A target's placeholders (":splat") are not filled in, so a line that needs one does not belong here. */
const trimSlash = (p) => (p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p);
export function redirectFor(c, pathname) {
  const asked = trimSlash(pathname);
  for (const line of String(c.redirects || "").split("\n")) {
    const [from, to, status] = line.trim().split(/\s+/);
    if (!from) continue;
    const f = decodeURI(from);
    const hit = f.endsWith("/*") ? asked === f.slice(0, -2) || asked.startsWith(f.slice(0, -1)) : asked === trimSlash(f);
    if (hit) return { to, status: Number(status) || 301 };
  }
  return null;
}

function staticFile(pathname) {
  const rel = pathname === "/404.html" ? "404.html" : path.join(pathname, "index.html");
  const file = path.join(dist, rel);
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8");
}

/* A page's answer, or null for a path this function does not draw (an asset, the API). */
export async function handlePage(req, { today = chicagoDate(), now = Date.now() } = {}) {
  const u = new URL(req.url);
  // An address whose %-escapes do not decode is kept as it came: it names no page, so it answers the 404 page, and
  // only a redirect line can still take it, as Netlify's matcher does.
  let pathname;
  let malformed = false;
  try { pathname = decodeURI(u.pathname); } catch { pathname = u.pathname; malformed = true; }
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("", { status: 405, headers: { allow: "GET, HEAD" } });
  /* Maintenance (maintenance.mjs): while it stands, every page is the maintenance page.
     The flag is read from the published store, never the database, so a visitor with no
     staff cookie is answered with no database statement at all. A request carrying a
     staff session cookie is checked against its session, and a live session draws the
     site as normal — that check is the only database work a held page can cause, and
     only for a cookie a browser chose to send. */
  if ((await maintenanceNow()).level !== "off") {
    let bypass = false;
    if (/(?:^|;\s*)(?:__Host-)?bss_staff=/.test(req.headers.get("cookie") || "")) {
      try { bypass = !!(await sessionFrom(req)); } catch { bypass = false; }
    }
    if (!bypass) return maintenanceResponse(req);
  }
  /* The records-request page stands at one unadvertised address and is drawn by its own module
     (netlify/lib/rights-page.mjs): it is in no page list, so the composed site never claims it,
     and it is never cached, because a draw depends on the visitor session cookie. */
  if (!malformed && dropSlash(pathname) === RIGHTS_PATH) return handleRightsPage(req);
  /* The search index's address takes no query (burn hunt round 3): a query string is a
     new CDN key, and each one used to pay the whole draw preamble — revision, shared
     catalogues, draw state — before the index was served. The site's own Search asks
     for the plain address. */
  if (pathname === "/search-index.json" && u.search) {
    return new Response(JSON.stringify({ ok: false, error: "query.refused" }), { status: 400, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  const c = serverContent();
  const base = headerPairs(c.headers || []);
  const html = (status, body, extra) => new Response(req.method === "HEAD" ? null : body, { status, headers: { "content-type": "text/html; charset=utf-8", ...base, ...extra } });

  /* The four legacy resource form addresses move to the consolidated route, with the
     ?resource= the visit carried merged into the target — the one query a plain redirect
     line cannot merge, which is why the draw answers this one itself, ahead of the
     redirect lines (whose target for these addresses, in _redirects, names no resource). */
  const rfMoved = resourceFeedbackRedirect(pathname, u.searchParams);
  if (rfMoved) return new Response(null, { status: 301, headers: { location: rfMoved, ...base, ...PAGE_CACHE } });

  let moved = redirectFor(c, pathname);
  if (moved && !(c.render?.shared?.exports?.team && teamPath(pathname))) return new Response(null, { status: moved.status, headers: { location: moved.to + (u.search && !moved.to.includes("?") ? u.search : ""), ...base, ...PAGE_CACHE } });

  /* The search index is this function's own answer, never a page: it is served further down,
     once the switched-off programs are known, so their pages can be taken out of it (the serve
     below). Before PF-1 the address fell through to the page lookup and answered the 404 page,
     so Search — which reads only this address — never worked live. */

  const snap = c.render;
  let revision = null, site = null, fault = null, shared = null;
  try { revision = await currentRevision(); } catch (e) { fault = e; }
  let wantsTeam = false;
  try {
    if (!fault || snap?.shared) {
      site = siteFor(snap, revision, shared, today);
      /* Q-1329: the resources and wall catalogues are fetched only when the page this draw
         will show actually reads them, the way alumni, legal and team are gated below. The
         page is found on the site composed without them — a page's blocks do not depend on
         the catalogues — and an address with no page of its own (or a moved one) is drawn
         as the not-found page, so that page's blocks decide there. The search index's own
         address, and an unknown address a redirect line claims, render no page at all. */
      const asked = site.pages.find(p => (p.file ? `/${p.file}` : p.path) === pathname);
      const shownPage = asked && !site.moves.get(dropSlash(pathname)) ? asked : FUNCTION_SERVED.includes(pathname) || (!asked && moved) ? null : site.pages.find(p => p.id === "pg-not-found");
      const kinds = catalogueKinds(shownPage);
      if (kinds.length) {
        shared = await sharedNow(snap, { kinds });
        site = siteFor(snap, revision, shared, today);
      }
      if (showsAlumni(site.pages.find(p => (p.file ? `/${p.file}` : p.path) === pathname))) {
        shared = combineShared(shared, await sharedNow(snap, { kinds: ["alumni"] }));
        site = siteFor(snap, revision, shared, today);
      }
      if (showsLegal(site.pages.find(p => (p.file ? `/${p.file}` : p.path) === pathname))) {
        shared = combineShared(shared, await sharedNow(snap, { kinds: ["legal"], now }));
        site = siteFor(snap, revision, shared, today);
      }
      wantsTeam ||= !!(snap?.shared?.exports?.team && (teamPath(pathname) || showsTeam(site.pages.find(p => (p.file ? `/${p.file}` : p.path) === pathname))));
      if (wantsTeam) {
        shared = combineShared(shared, await sharedNow(snap, { kinds: ["team"] }));
        site = siteFor(snap, revision, shared, today);
        if (!fault && shared?.team?.value && !shared.team.unavailable && !malformed) {
          // Current canonical pages win; a shared alias never chooses a person.
          const direct = site.pages.some(p => trimSlash(p.path || "") === trimSlash(pathname));
          const aliases = shared.team.value.people.filter(p => p.aliases?.some(a => trimSlash(a) === trimSlash(pathname)));
          const alias = aliases.length === 1 && site.pages.find(p => p.id === `pg-person-${aliases[0].slug}`);
          if (!direct && alias) return new Response(null, { status: 301, headers: { location: alias.path + u.search, ...base, ...PAGE_CACHE, "netlify-cache-tag": "page,team" } });
          if (direct || aliases.length > 1) moved = null;
        }
      }
      if (snap.liveEvents && showsEvents(site.pages.find(p => (p.file ? `/${p.file}` : p.path) === pathname))) {
        const { events, stale } = await eventsNow(c.events, now);
        shared = combineShared(shared, { events: { value: events, stale } });
        site = siteFor(snap, revision, shared, today);
      }
    }
  } catch (e) { fault = e; }
  /* The draw state (draw-state.mjs): the form settings, form switches and program switches
     this draw stands on, read from the published store and refreshed from the database at
     most once an hour, so a draw of an idle site never wakes the database. When it cannot
     be had at all, the draw reads those rows live below, with the failure answers it has
     always had. */
  let draw = null;
  try { draw = await drawStateNow({ now }); } catch (e) { console.error(`pages: draw state read live instead (${e.code || e.message})`); }
  /* The programs whose requesting is switched off (programs.mjs): their pages leave the site for
     this draw, the way a retired page leaves it, and their choices leave the request forms the
     draw carries. A save empties the held copy and clears these pages from the CDN, so a switch
     is in force as soon as its pages clear. When the rows cannot be read, every program draws as on. */
  let offPrograms = new Set();
  if (draw) offPrograms = new Set(draw.programsOff);
  else try { offPrograms = await programsOff(); } catch (e) { console.error(`pages: program switches read as all on (${e.code || e.message})`); }
  let hiddenPaths = new Set();
  if (site && offPrograms.size) {
    hiddenPaths = new Set(site.pages.filter((p) => { const prog = programForPage(p.id); return prog && offPrograms.has(prog.key); }).map((p) => dropSlash(p.path || "")));
    site = hidePrograms(site, offPrograms);
  }
  /* The search index, served here now that the switched-off programs are known: the
     publish-time rebuild when one is stored, else the build's (search-index.mjs), with a
     switched-off program's pages taken out — the switch takes the pages themselves out of
     the site above, and an index still naming them would send Search to a page that answers
     404. The filtered answer is not cached: it changes with the switches, not with a publish.
     A redirect that claims the address still wins, as it did when the serve stood earlier in
     this function; with no index to serve, the address gets the answer it gets today. */
  if (FUNCTION_SERVED.includes(pathname) && !moved) {
    const doc = await searchIndexAnswer();
    if (doc) {
      if (!hiddenPaths.size) return new Response(req.method === "HEAD" ? null : JSON.stringify(doc) + "\n", {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", ...base, "cache-control": "public, max-age=0, must-revalidate", "netlify-cdn-cache-control": "public, durable, s-maxage=300, stale-while-revalidate=60", "netlify-cache-tag": "search-index" },
      });
      const kept = (doc.pages || []).filter((e) => !hiddenPaths.has(dropSlash(String(e.path || "").split("?")[0])));
      return new Response(req.method === "HEAD" ? null : JSON.stringify({ ...doc, pages: kept }), { headers: { "content-type": "application/json; charset=utf-8", ...base, "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" } });
    }
  }
  // A page moved or retired on the staff page: its old address moves in one step, with or without its final "/", and
  // is tagged like a page, so the next structure change clears it. Retired with nowhere to go, it is the 404 page.
  const shifted = site && !malformed ? site.moves.get(dropSlash(pathname)) : null;
  if (shifted?.to) return new Response(null, { status: 301, headers: { location: shifted.to + u.search, ...base, ...PAGE_CACHE, "netlify-cache-tag": `page,page:${shifted.page}` } });
  // A page's address ends in "/", as the static site's do. The address goes back as it came, encoded: a header
  // cannot carry a letter outside Latin-1, and building one throws. Its leading slashes are collapsed to one
  // first: a path that arrived as //… would otherwise leave as a protocol-relative address, which a browser
  // follows to another site.
  if (!shifted && !malformed && !pathname.endsWith("/") && !path.extname(pathname)) return new Response(null, { status: 301, headers: { location: `${u.pathname.replace(/^\/+/, "/")}/${u.search}`, ...base, ...PAGE_CACHE } });

  try {
    if (fault && (!site || wantsTeam)) throw fault;
    if (wantsTeam && shared?.team?.unavailable) {
      const safe = site.pages.find(p => p.path === pathname) || site.pages.find(p => p.id === "pg-about-team");
      return html(503, renderSitePage(snap, site, safe, today, null, { now }), PRIVATE_FAILURE);
    }
    const page = shifted ? null : site.pages.find((p) => (p.file ? `/${p.file}` : p.path) === pathname);
    if (!page && moved) return new Response(null, { status: moved.status, headers: { location: moved.to + (u.search && !moved.to.includes("?") ? u.search : ""), ...base, ...PAGE_CACHE } });
    /* A form address that names a switched-off program (?topic=…, the address the program's own
       pages and links carry) gets the same answer as the program's hidden page. */
    const formTopic = topicFromAddress(u.searchParams);
    /* The resource feedback route resolves its pathway from the address the same way:
       ?path= picks one of the four existing forms (or the chooser), ?resource= names a
       listing the block validates against that form's own list. Its draws differ by
       those two parameters, so its cache answer varies on them as well as topic/return. */
    const resourceFeedback = dropSlash(pathname) === dropSlash(RESOURCE_FEEDBACK_PATH) ? resourceFeedbackFromAddress(u.searchParams) : null;
    const topicProgram = formTopic ? programForTopic(formTopic) : null;
    const topicOff = !!(page && topicProgram && offPrograms.has(topicProgram.key) && (page.blocks || []).some((b) => b.type === "form"));
    const notFound = !page || topicOff;
    const shown = page && !topicOff ? page : site.pages.find((p) => p.id === "pg-not-found");
    const tags = `page,page:${shown.id}`;
    const { forms, failed, scheduled } = await formsNow(shown, now, draw);
    const googleForms = await googleFormsNow(draw);
    /* A switched form's own page is not drawn: the visit goes straight to its Google Form. The
       redirect is held like a page and tagged with the form, so the save that sets or clears
       the link clears this answer with the form's other pages. */
    const away = page && !topicOff && forms ? Object.entries(forms).find(([k, f]) => f.googleForm && trimSlash(pathname) === `/forms/${k}`) : null;
    if (away) return new Response(null, { status: 302, headers: { location: away[1].googleForm, ...base, ...PAGE_CACHE, "netlify-cache-tag": `form:${away[0]},page:${page.id}` } });
    /* The application page stands in for its tracks' own pages: a visit naming a track
       whose form is switched to a Google Form goes straight there, as the form's own
       page would have. A visit naming no track is drawn, so the choice can offer the
       switched track's way onward from its closed panel. */
    const applyTrack = applyTrackFromAddress(u.searchParams);
    const applyAway = page && !topicOff && forms && applyTrack && trimSlash(pathname) === "/forms/apply" ? forms[APPLY_TRACKS[applyTrack]] : null;
    if (applyAway?.googleForm) return new Response(null, { status: 302, headers: { location: applyAway.googleForm, ...base, ...PAGE_CACHE, "netlify-cache-tag": `form:${APPLY_TRACKS[applyTrack]},page:${page.id}` } });
    const shownForms = forms && offPrograms.size ? Object.fromEntries(Object.entries(forms).map(([k, f]) => [k, withoutProgramOptions(f, offPrograms)])) : forms;
    /* A page drawn from a kept copy with its own expiry (the roster fallback
       carries one) must not be cached past it: the shared lifetime is capped
       at the time the copy has left, and a copy already at its bound is not
       cached at all. */
    const sharedExpiry = Math.min(...Object.values(shared || {}).map((r) => (Number.isFinite(r?.expiresAt) ? r.expiresAt : Infinity)));
    const expiryLeftSec = Number.isFinite(sharedExpiry) ? Math.floor((sharedExpiry - now) / 1000) : null;
    const cappedCache = expiryLeftSec == null ? null
      : expiryLeftSec <= 0 ? { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" }
      : { ...PAGE_CACHE, "netlify-cdn-cache-control": `public, durable, s-maxage=${Math.min(1200, expiryLeftSec)}, stale-while-revalidate=${Math.min(300, expiryLeftSec)}` };
    const drawn = renderSitePage(snap, site, shown, today, shownForms, { formTopic, applyTrack, resourceFeedback, now, googleForms });
    if (notFound) {
      /* The 404 page carries an error reference like every other error (shared/error-reference.mjs):
         minted for this visit and logged with it, so the answer is never held — a held copy would
         hand this visit's incident code to the next visitor who misses a page. */
      const label = makeT(site.text)("error.reference", { id: errorReference("not.found", 404, "page") });
      const line = `<p class="error-reference">${label}</p>`;
      const marked = drawn.includes("</main>") ? drawn.replace("</main>", `${line}</main>`) : drawn.replace("</body>", `${line}</body>`);
      return html(404, marked, { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store", "netlify-cache-tag": tags, "x-bss-revision": revision ? String(revision.n) : "0" });
    }
    return html(200, drawn, { ...(scheduled || fault || Object.values(shared || {}).some(r => r?.stale) ? { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" } : failed ? FALLBACK_CACHE : cappedCache ?? (snap.shared ? { ...PAGE_CACHE, "netlify-cdn-cache-control": "public, durable, s-maxage=1200, stale-while-revalidate=300" } : PAGE_CACHE)), ...(resourceFeedback ? { "netlify-vary": "query=path|resource|topic|return" } : {}), "netlify-cache-tag": tags, "x-bss-revision": revision ? String(revision.n) : "0" });
  } catch (e) {
    console.error(`pages: drawn from the build's file instead (${e.code || e.message})`);
    if (snap?.shared?.exports?.team && (teamPath(pathname) || wantsTeam)) {
      try {
        const safe = composeSite(snap, undefined, null, { team: { value: { ...snap.team, people: [] }, stale: true, unavailable: true } }, today);
        const unavailable = safe.pages.find(p => p.id === "pg-about-team");
        return html(503, renderSitePage(snap, safe, unavailable, today, null, { now }), PRIVATE_FAILURE);
      } catch {
        return new Response(req.method === "HEAD" ? null : c.text["team.unavailable"], { status: 503, headers: { ...base, ...PRIVATE_FAILURE, "content-type": "text/plain; charset=utf-8" } });
      }
    }
    const file = staticFile(pathname);
    if (file) return html(200, file, { ...FALLBACK_CACHE, "x-bss-revision": "build" });
    return html(404, staticFile("/404.html") || "", { ...FALLBACK_CACHE, "x-bss-revision": "build" });
  }
}

/* A page as it will be once published, for the staff page's preview: the saved words and the structure now, drafts
   included. Never cached, never indexed, and framed only by this site's own pages. null for a page that is not there
   or is retired. */
export async function previewResponse(pageId, { edits, structure, today = chicagoDate(), now = Date.now() }) {
  const c = serverContent();
  if (!c.render) return null;
  const base = headerPairs(c.headers || []);
  const csp = String(base["content-security-policy"] || "").split(";").map(d => d.trim()).filter(d => d && !d.startsWith("frame-ancestors"));
  const headers = { "content-type": "text/html; charset=utf-8", ...base, "content-security-policy": [...csp, "frame-ancestors 'self'"].join("; "), "x-frame-options": "SAMEORIGIN", "cache-control": "no-store", "netlify-cdn-cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
  let wantsTeam = !!(c.render.shared?.exports?.team && !c.render.prototype && (pageId === "pg-about-team" || pageId.startsWith("pg-person-") || showsTeam(c.render.floor.pages.find(p => p.id === pageId)) || showsTeam(structure?.pages?.[pageId]?.page)));
  try {
    /* Q-1329, the same gate as the page draw: the previewed page is found on the site
       composed without the catalogues, and only the kinds it actually reads are fetched. */
    let shared = null;
    let site = composeSite(c.render, edits, structure, shared, today);
    const candidate = [...site.pages, ...site.drafts].find(p => p.id === pageId);
    const kinds = catalogueKinds(candidate);
    if (kinds.length) {
      shared = await sharedNow(c.render, { kinds });
      site = composeSite(c.render, edits, structure, shared, today);
    }
    if (showsAlumni(candidate)) {
      shared = combineShared(shared, await sharedNow(c.render, { kinds: ["alumni"] }));
      site = composeSite(c.render, edits, structure, shared, today);
    }
    if (showsLegal(candidate)) {
      shared = combineShared(shared, await sharedNow(c.render, { kinds: ["legal"], now }));
      site = composeSite(c.render, edits, structure, shared, today);
    }
    wantsTeam ||= !!(c.render.shared?.exports?.team && !c.render.prototype && (pageId.startsWith("pg-person-") || showsTeam(candidate)));
    if (wantsTeam) {
      shared = combineShared(shared, await sharedNow(c.render, { kinds: ["team"] }));
      site = composeSite(c.render, edits, structure, shared, today);
    }
    if (c.render.liveEvents && showsEvents(candidate)) {
      const { events, stale } = await eventsNow(c.events, now);
      shared = combineShared(shared, { events: { value: events, stale } });
      site = composeSite(c.render, edits, structure, shared, today);
    }
    const failedTeam = wantsTeam && shared?.team?.unavailable;
    const page = [...site.pages, ...site.drafts].find((p) => p.id === pageId) || (failedTeam ? site.pages.find(p => p.id === "pg-about-team") : null);
    if (!page) return null;
    const { forms } = await formsNow(page, now);
    const googleForms = await googleFormsNow();
    return new Response(renderSitePage(c.render, site, page, today, forms, { now, googleForms }), { status: failedTeam ? 503 : 200, headers });
  } catch (e) {
    if (!wantsTeam) throw e;
    return new Response(c.text["team.unavailable"], { status: 503, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  }
}
