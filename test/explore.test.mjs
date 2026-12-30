/* Explore Campus, writer B's items: the Resource Finder's source labels and approval gate
   (EXPLORE-C-RESOURCE-FINDER, public half) and Discover Classes by Interest (EXPLORE-F-CLASSES).
   Each item's acceptance lines from docs/archive/EXPLORE-CAMPUS-QUEUE-2026-11-10.md are the tests.
   The Academic Support Navigator (EXPLORE-G) was removed on 23 Nov 2026; its tests went with it. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, loadContent, ROOT } from "../ops/build.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { resourceVisible } from "../src/render/blocks/resources.mjs";
import { normalizeCourses, prevTermCode, termWalk } from "../ops/courses.mjs";

const OUT = path.join(ROOT, "local", "test-build-explore");
let built = null;
test.before(async () => { await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-11" }); built = true; });
const builtPage = (p) => fs.readFileSync(path.join(OUT, p, "index.html"), "utf8");

const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

/* The bus page against the real timetable data (regression, 16 Nov 2026): the
   route panel's server-drawn stop strip and variant choices must stand on the
   page before any script runs — the data contract behind them once changed
   shape under the page (dirs for variants) and every gate passed over an
   empty strip, because no test had ever counted the buttons. */
test("EXPLORE-BUS: the built bus page carries the 80's stop strip and variant choices", () => {
  const page = builtPage("explore/bus-routes");
  const stops = [...page.matchAll(/data-bus-stop="/g)].length;
  assert.ok(stops > 10, `the server draws the home route's stops (found ${stops})`);
  const options = [...page.matchAll(/<option value="\d+"/g)].length;
  assert.ok(options >= 1, "the variant select names at least one direction");
  const island = page.match(/<script type="application\/json" id="b-br-tool-data">([\s\S]*?)<\/script>/);
  assert.ok(island, "the page carries its data island");
  const data = JSON.parse(island[1]);
  assert.ok(data.variants?.[data.home]?.length >= 1, "the island's home route has variants");
  assert.ok(data.shapes?.length >= 1, "the island carries the shapes the variants name");
});
test("EXPLORE-BUS: the credit line carries the feed span, and the strip's endpoints carry the key class (Q-1383)", () => {
  const page = builtPage("explore/bus-routes");
  const feed = read("content/transit/transit-data.json").feed;
  assert.match(page, new RegExp(`\\(feed ${feed.version},`), "the feed version and span stand in the credit line (feedSpan reads the feed's start/end)");
  const keys = [...page.matchAll(/<li class="key">/g)].length;
  assert.equal(keys, 2, "the strip's first and last stops carry the key class, built through attrs()");
});

const fixtureResources = read("content/fixtures/resources.json").resources;
const own = fixtureResources.find((r) => r.id === "greater-university-tutoring-service");

/* A fixture export in the shape Connect's public resource export carries: one of the list's own
   records, one approved KnowledgeBase article, one KnowledgeBase record Connect has not
   approved, and one of the list's own records carrying its source. */
const kb = (extra) => ({
  ...structuredClone(own), id: "kb-test-article", name: "KB Test Article",
  summary: "A KnowledgeBase article Connect carries as a resource record.",
  categories: ["academic_learning"], primaryCategory: "academic_learning",
  source: { kind: "kb", publisher: "UW–Madison KnowledgeBase", url: "https://kb.wisc.edu/example-article", reviewedAt: "2026-10-14", reviewedBy: "KnowledgeBase editors (role)", ...extra },
});
const EXPORT = [
  structuredClone(own),
  kb({ status: "approved" }),
  { ...kb({ status: "submitted" }), id: "kb-unapproved" },
  { ...structuredClone(own), id: "own-marked", name: "Own Marked Resource", source: { kind: "badger-supports", status: "approved", reviewedAt: "2026-09-01" } },
];

test("EXPLORE-C: an unapproved outside record is not rendered, whatever carries it", () => {
  assert.equal(resourceVisible(own), true, "no source: shown, as before");
  assert.equal(resourceVisible(kb({ status: "approved" })), true);
  assert.equal(resourceVisible(kb({ status: "submitted" })), false, "not yet approved in Connect");
  assert.equal(resourceVisible(kb({ status: undefined })), false, "an outside record with no approval state is not shown");
  assert.equal(resourceVisible({ source: { kind: "badger-supports" } }), true, "the list's own records need no status");
});

test("EXPLORE-C: a fixture export shows the own record and the approved KB article, correctly labelled", () => {
  const { text } = loadContent();
  const block = read("content/pages/resources.json").blocks.find((b) => b.type === "resources");
  const ctx = makeContext({ site: {}, media: { items: [] }, builtPaths: [], routes: [], text, today: "2026-11-11",
    data: { resources: EXPORT, resourcesSample: null, resourcesUpdated: "2026-11-01", resourcesState: null } });
  const page = String(renderBlock(block, ctx));
  const card = (id) => { const a = page.indexOf(`data-res="${id}"`); return a < 0 ? "" : page.slice(a, page.indexOf("</li>", a)); };
  assert.ok(card("greater-university-tutoring-service"), "the own record renders");
  assert.ok(!card("greater-university-tutoring-service").includes("res-source"), "a record with no source keeps its card unchanged");
  assert.ok(card("kb-test-article"), "the approved KB article renders beside it in one list");
  assert.match(card("kb-test-article"), /Source:<\/span> UW–Madison KnowledgeBase/, "labelled by source and publisher");
  assert.match(card("kb-test-article"), /Last Reviewed October 14, 2026/, "with its review date");
  assert.match(card("kb-test-article"), /href="https:\/\/kb\.wisc\.edu\/example-article"/, "the card's link is the official article");
  assert.equal(card("kb-unapproved"), "", "the unapproved KB record is not rendered");
  assert.match(card("own-marked"), /Source:<\/span> Badger Supports/, "the list's own records are labelled too when the export marks them");
  assert.match(page, /3 Resources/, "the count announced is the count shown");
});

/* ---------- EXPLORE-F: Discover Classes by Interest ---------- */

const TERMS = [
  { code: "1266", label: "Summer 2026", kind: "recent" },
  { code: "1272", label: "Fall 2026", kind: "current" },
  { code: "1274", label: "Spring 2027", kind: "upcoming" },
];
const MAPPING = [{ id: "languages", label: "Languages", subjects: ["872"] }, { id: "music", label: "Music", subjects: ["660"] }];
const hit = (id, subjectCode, number, title) => ({ courseId: id, subject: { subjectCode, shortDescription: subjectCode === "872" ? "SCAND ST" : "MUSIC" }, catalogNumber: number, title, creditRange: "3", breadths: [] });

test("EXPLORE-F: term codes step by two and roll at the season digit, labelled from the anchors", () => {
  assert.equal(prevTermCode("1272"), "1266");
  assert.equal(prevTermCode("1266"), "1264");
  assert.equal(prevTermCode("1262"), "1256");
  const walk = termWalk([{ code: "1272", season: "Fall", year: 2026 }, { code: "1274", season: "Spring", year: 2027 }], 3);
  assert.equal(walk.get("1266").label, "Summer 2026");
  assert.equal(walk.get("1264").label, "Spring 2026");
  assert.equal(walk.get("1262").label, "Fall 2025");
});

test("EXPLORE-F: offerings classify as open or recently offered, by their own term", () => {
  const hits = {
    "1266": [hit("fall-only", "872", "101", "First Semester Norwegian"), hit("both", "872", "201", "Nordic Storytelling")],
    "1272": [hit("both", "872", "201", "Nordic Storytelling")],
    "1274": [hit("spring-only", "872", "102", "Second Semester Norwegian")],
  };
  const out = normalizeCourses(hits, TERMS, MAPPING);
  const byId = Object.fromEntries(out.map((c) => [c.id, c]));
  assert.equal(byId["fall-only"].open, null, "a course offered only in a past term is not available now");
  assert.equal(byId["fall-only"].offered, "Summer 2026", "recently offered, with that term");
  assert.equal(byId["spring-only"].open, "Spring 2027", "a published upcoming section shows as available, with its term");
  assert.equal(byId["both"].open, "Fall 2026", "the earliest enterable term is the label");
  assert.equal(byId["both"].offered, "Summer 2026", "its past offering is still on the record");
  assert.deepEqual(out.map((c) => c.id), ["spring-only", "both", "fall-only"], "available courses come before recently offered ones, by subject then number within a group");
});

test("EXPLORE-F: a course with no published offering in the window, or outside the mapping, is excluded", () => {
  const hits = { "1272": [hit("unmapped", "448", "101", "A History Course")] };
  assert.deepEqual(normalizeCourses(hits, TERMS, MAPPING), [], "not the mapping's to show");
  assert.deepEqual(normalizeCourses({}, TERMS, MAPPING), [], "a catalog entry with no offering in any served term never reaches the list");
  const outside = normalizeCourses({ "1256": [hit("old", "872", "101", "First Semester Norwegian")] }, TERMS, MAPPING);
  assert.deepEqual(outside, [], "an offering outside the verified window does not count");
});

test("EXPLORE-F: the built page shows the pulled courses with their terms and the official link", () => {
  assert.ok(built);
  const data = read("content/fixtures/courses.json");
  const page = builtPage("explore/classes");
  const section = page.slice(page.indexOf("data-courses"), page.indexOf("</section>", page.indexOf("data-courses")));
  if (data.fixture) assert.ok(section.includes(data.label), "a sample pull says what it is until the owner accepts the verification note");
  else assert.doesNotMatch(section, /Sample data/, "the production pull carries no sample note (switch on: the owner's ruling of 12 Nov 2026)");
  /* First use (C-23) after the redesign (15 Nov 2026), split per interest (Q-1331):
     courses-data.json is a slim search index (bss.courses-data/3) — every course's
     searchable words and open flag once — and each interest's cards ride in its own
     file (bss.courses-group/1), which the script fetches only when that interest is
     opened. A course under two interests rides in both files, and the union of the
     files is the whole catalogue. The page carries the first interest's first
     courses, and a tile per interest with its count. */
  const payload = JSON.parse(fs.readFileSync(path.join(OUT, "explore/classes/courses-data.json"), "utf8"));
  assert.equal(payload.schema, "bss.courses-data/3");
  assert.equal(payload.courses.length, data.courses.length, "the index stands one entry per course in the catalogue");
  const groupFiles = payload.groups.map((g) => ({ ...g, payload: JSON.parse(fs.readFileSync(path.join(OUT, "explore/classes", g.file), "utf8")) }));
  const cards = groupFiles.flatMap((g) => g.payload.cards);
  for (const c of data.courses) assert.ok(cards.some((x) => x.includes(`${c.subject} ${c.number}`.replace(/&/g, "&amp;"))), `course ${c.subject} ${c.number} is a card in at least one interest`);
  assert.equal(payload.total, data.courses.length, "the index names the whole catalogue's size");
  assert.match(section, /data-courses-src="\/explore\/classes\/courses-data\.json"/, "the page names its index file");
  assert.equal([...section.matchAll(/<li class="cls-card"/g)].length, Math.min(12, groupFiles[0].payload.cards.length), "the page carries the first interest's first courses");
  for (const g of payload.groups) assert.ok(section.includes(`data-interest="${g.id}"`), `a tile opens ${g.id}`);
  /* Each interest's file and its index entries agree, card for card, in order — the
     search matches on the index's words and open flags, so a drift between them would
     change search results. */
  for (const g of groupFiles) {
    assert.equal(g.payload.schema, "bss.courses-group/1");
    assert.equal(g.payload.id, g.id);
    assert.equal(g.file, `courses-data/${g.id}-data.json`, "the index names the interest's file by the build's convention");
    assert.equal(g.payload.cards.length, g.count, "the file holds the interest's whole count");
    assert.equal(g.entries.length, g.count, "the index names every course of the interest");
    g.payload.cards.forEach((card, ix) => {
      const entry = payload.courses[g.entries[ix]];
      assert.ok(entry, `index entry ${ix} of ${g.id} names a catalogue course`);
      const escAttr = (x) => x.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      assert.ok(card.includes(`data-search="${escAttr(entry[0])}"`), `card ${ix} of ${g.id} carries the index entry's searchable words`);
      assert.equal(card.includes("data-open"), entry[1] === 1, `card ${ix} of ${g.id} carries the index entry's open flag`);
    });
  }
  const indexBytes = fs.statSync(path.join(OUT, "explore/classes/courses-data.json")).size;
  const groupBytes = groupFiles.reduce((n, g) => n + fs.statSync(path.join(OUT, "explore/classes", g.file)).size, 0);
  assert.ok(indexBytes < groupBytes / 4, `the index is slim beside the cards it indexes (${indexBytes} of ${groupBytes} bytes)`);
  const all = cards.join("");
  const card = (desig) => { const a = all.indexOf(desig); return a < 0 ? "" : all.slice(a, all.indexOf("</li>", a)); };
  assert.match(card("SCAND ST 101"), /Open for Fall 2026/, "the fall-only Norwegian course is open for the fall term it is published in");
  assert.match(card("SCAND ST 102"), /Open for Spring 2027/, "the spring-only course is open for spring, not shown as available now");
  assert.match(section, /href="https:\/\/public\.enroll\.wisc\.edu\/search"/, "cards link to UW Course Search");
  assert.doesNotMatch(all, /guarantee|might|may not be offered|uncertain/i, "no card carries future-uncertainty helper text; the term label does the work");
});

test("EXPLORE-F: the search and availability bar stands outside the tiles box, and the list carries a Show More step", () => {
  assert.ok(built);
  const page = builtPage("explore/classes");
  const section = page.slice(page.indexOf("data-courses"), page.indexOf("</section>", page.indexOf("data-courses")));
  const toolsAt = section.indexOf("data-cls-tools");
  const barAt = section.indexOf("data-cls-filterbar");
  assert.ok(toolsAt >= 0 && barAt > toolsAt, "the filter bar follows the tiles box");
  const tools = section.slice(toolsAt, barAt);
  assert.doesNotMatch(tools, /data-cls-q|data-avail/, "the search and the availability chips are not inside the tiles box, whose end would stop a sticky bar");
  const bar = section.slice(barAt, section.indexOf("data-cls-count"));
  assert.match(bar, /data-cls-q/, "the bar carries the search box");
  assert.match(bar, /data-avail="all"/, "the bar carries the All chip");
  assert.match(bar, /data-avail="open"/, "the bar carries the Available chip");
  assert.match(bar, /data-avail="recent"/, "the bar carries the Recently Offered chip");
  assert.match(section, /data-cls-more-row[^>]*hidden><button[^>]*data-cls-more>Show More<\/button>/, "a hidden Show More step stands under the list for the script to reveal");
  const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/courses.css"), "utf8");
  const rule = css.match(/\.cls-filterbar \{([^}]*)\}/)?.[1] || "";
  assert.match(rule, /position: sticky/, "the filter bar is sticky");
  assert.match(rule, /top: calc\(var\(--header-h\)/, "the filter bar sticks directly under the site header");
  const client = fs.readFileSync(path.join(ROOT, "src/client/courses.js"), "utf8");
  assert.match(client, /data-cls-more/, "the script wires the Show More step");
  assert.match(client, /matched > limit/, "the script holds back the matches past the current reveal step");
});

test("EXPLORE-F (Q-1331): the script fetches only the opened interest's file, and the index only for a search", () => {
  const client = fs.readFileSync(path.join(ROOT, "src/client/courses.js"), "utf8");
  assert.match(client, /searchIndex\?\.groups\?\.find\(\(g\) => g\.id === id\)\?\.file \|\| `courses-data\/\$\{id\}-data\.json`/, "a group's file is named by the index, with the build's convention as the fallback");
  assert.match(client, /const pokeSearch = \(\) => \{ loadIndex\(\); loadGroup\(interest\); \};/, "a search fetches the index and the open interest's file, nothing else");
  assert.match(client, /input\.addEventListener\("input", \(\) => \{ apply\(\); pokeSearch\(\); \}\)/, "the search box is the index's trigger");
  assert.equal([...client.matchAll(/fetchJson\(box\.dataset\.coursesSrc\)/g)].length, 1, "the index address is fetched in one place only (loadIndex)");
  assert.match(client, /for \(const b of tiles\) b\.addEventListener\("click", \(\) => \{ openInterest\(b\.dataset\.interest\); \}\)/, "a tile opens its interest, whose file openInterest fetches on demand");
});
test("Q-2561: the explorer's first-paint count counts the Tonight window it renders, not the whole feed", () => {
  const registry = read("content/text.json");
  const ctx = makeContext({ site: {}, media: { items: [] }, data: {
    campusEvents: { events: [
      { title: "Tonight Show", start: "2026-10-20T23:30:00Z", end: "2026-10-21T01:00:00Z", categories: [], sources: [{ name: "UW" }] },
      { title: "Later One", start: "2026-10-22T23:30:00Z", end: "2026-10-23T01:00:00Z", categories: [], sources: [{ name: "UW" }] },
      { title: "Later Two", start: "2026-10-23T23:30:00Z", end: "2026-10-24T01:00:00Z", categories: [], sources: [{ name: "UW" }] },
    ], updated: null, stale: false },
    campusInterests: { interests: [] },
  }, text: resolveText(registry), today: "2026-10-20" });
  const out = String(renderBlock({ id: "b-ce", type: "exploreevents", title: "Explore" }, ctx));
  assert.match(out, /data-ce-count[^>]*>1 event</, "the count names the one event in the Tonight window");
});
