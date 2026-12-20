/* EXPLORE-A-EVENTS (WORK item 41): the two external feeds become explorer events, a listing in
 * both feeds renders once with both source links, a field the source does not state stays absent,
 * and a failed feed keeps the last good data (the failure half lives in the lib test below through
 * fetchCampusEvents' report). Fixtures are trimmed copies of the real feeds, read 11 Nov 2026. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { parseUwEvent, parseUnionFeed, countUnionTitles, mergeCampusEvents, fromConnectRows, fetchCampusEvents, fixtureCampusEvents, plainText, isUnionFeed } from "../ops/campus-feed.mjs";
import { canonicalPlaceName } from "../src/shared/place-names.mjs";

const uwRows = JSON.parse(fs.readFileSync(new URL("./fixtures/campus-uw.json", import.meta.url), "utf8"));
const unionXml = fs.readFileSync(new URL("./fixtures/campus-union.xml", import.meta.url), "utf8");

test("the UW fixture parses: instants kept, unstated cost absent, stated cost kept", () => {
  const parsed = uwRows.map((r) => parseUwEvent(r));
  assert.ok(parsed.every((r) => r.event), JSON.stringify(parsed));
  const free = parsed.map((r) => r.event).find((e) => e.id === `uw-${uwRows[0].id}`);
  assert.equal(free.cost, null);
  const priced = parsed.map((r) => r.event).find((e) => e.cost);
  assert.ok(priced, "one fixture event states a cost");
  assert.equal(priced.cost, uwRows.find((r) => r.id === Number(priced.id.slice(3))).cost);
  for (const e of parsed.map((r) => r.event)) {
    assert.ok(Number.isFinite(Date.parse(e.start)), e.id);
    assert.equal(e.sources[0].source, "uw");
    assert.equal(e.status, null, "UW states no status, so none is shown");
  }
});

test("the Union fixture parses: sold out only where the source states it", () => {
  const { events, dropped } = parseUnionFeed(unionXml);
  assert.equal(dropped.length, 0, dropped.join("; "));
  assert.equal(events.length, 3);
  const sold = events.find((e) => e.status === "soldOut");
  assert.ok(sold, "the fixture has a sold-out event");
  assert.equal(sold.cost, "$210.00");
  const quiet = events.find((e) => e.title.startsWith("Thanksgiving"));
  assert.equal(quiet.status, null, "status None in the feed is no status on the card");
  assert.equal(quiet.cost, null, "an empty cost in the feed is no cost on the card");
  assert.ok(events.every((e) => Number.isFinite(Date.parse(e.start))));
});

test("a listing in both feeds renders one card with both source links", () => {
  const { events: union } = parseUnionFeed(unionXml);
  const u = union[0];
  const asUw = parseUwEvent({
    id: 999001, title: u.title, description: "", startDate8601: u.start, endDate8601: u.end,
    allDayEvent: false, cost: "", url: "https://today.wisc.edu/events/view/999001", sponsor: "Wisconsin Union",
    tags: [], location: u.place, building: { name: u.place },
  }).event;
  const { events } = mergeCampusEvents({ uw: [asUw], union: [u] }, { from: "2026-01-01", to: "2027-12-31" });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].sources.map((s) => s.source).sort(), ["union", "uw"]);
  assert.equal(events[0].cost, "$210.00", "the merged card keeps the cost the Union stated");
});

test("Badger Supports rows keep their own source and never merge into an external listing", () => {
  const rows = [{ event: "ev1", title: "Craft Night", short: "Craft Night", startsAt: "2026-11-12T18:00:00-06:00", endsAt: "2026-11-12T20:00:00-06:00", place: { name: "Student Mental Health Hub" }, href: "/craft-nights/", program: "craft", tagline: null }];
  const badger = fromConnectRows(rows);
  assert.equal(badger.length, 1);
  assert.equal(badger[0].badger, true);
  const { events } = mergeCampusEvents({ badger }, { from: "2026-11-01", to: "2026-12-31" });
  assert.equal(events.length, 1);
  assert.equal(events[0].sources[0].name, "Badger Supports");
  // An external listing for the same title, moment and room shares the merge key the two
  // external feeds dedupe on; the Badger row must still stand as its own card beside it.
  const external = parseUwEvent({
    id: 999003, title: "Craft Night", description: "", startDate8601: "2026-11-12T18:00:00-06:00", endDate8601: "2026-11-12T20:00:00-06:00",
    allDayEvent: false, cost: "", url: "https://today.wisc.edu/events/view/999003", sponsor: "Wisconsin Union",
    tags: [], location: "Student Mental Health Hub", building: { name: "Student Mental Health Hub" },
  }).event;
  const mixed = mergeCampusEvents({ uw: [external], badger }, { from: "2026-11-01", to: "2026-12-31" });
  assert.equal(mixed.events.length, 2, "the Badger row and the matching external listing are two cards, never one merged card");
  const own = mixed.events.find((e) => e.badger);
  assert.deepEqual(own.sources.map((s) => s.source), ["badger"], "the Badger card keeps only its own source");
  const outside = mixed.events.find((e) => !e.badger);
  assert.deepEqual(outside.sources.map((s) => s.source), ["uw"], "the external card gains no Badger source");
});

test("the window keeps what runs into it and drops what is over", () => {
  const base = { id: "x", title: "Old", start: "2026-10-01T10:00:00-05:00", end: "2026-10-01T11:00:00-05:00", allDay: false, place: null, organizer: null, sources: [{ source: "uw", name: "UW", url: null }], cost: null, status: null, tags: [], categories: [], blurb: null, badger: false };
  const running = { ...base, id: "y", title: "Running", start: "2026-10-30T10:00:00-05:00", end: "2026-11-20T11:00:00-06:00" };
  const { events } = mergeCampusEvents({ uw: [base, running] }, { from: "2026-11-11", to: "2026-12-31" });
  assert.deepEqual(events.map((e) => e.id), ["y"]);
});

test("a failed feed is named in the report; both failing throws", async () => {
  const ok = async (url) => url.includes("today.wisc.edu")
    ? { ok: true, json: async () => uwRows }
    : { ok: true, text: async () => unionXml };
  const r = await fetchCampusEvents({ fetchImpl: ok, today: "2026-11-11" });
  assert.ok(r.events.length >= 3);
  assert.equal(r.report.read.unionTitles, 3);
  const oneDown = async (url) => { if (url.includes("union.wisc.edu") && url.endsWith("feed")) throw new Error("down"); return ok(url); };
  const r2 = await fetchCampusEvents({ fetchImpl: oneDown, today: "2026-11-11" });
  assert.ok(r2.report.dropped.some((d) => d.includes("Union feed could not be read")), r2.report.dropped.join("; "));
  await assert.rejects(() => fetchCampusEvents({ fetchImpl: async () => { throw new Error("down"); }, today: "2026-11-11" }));
});

test("Q-1454 T13-2: an out-of-range numeric entity is left as written and cannot abort a feed read", () => {
  assert.equal(plainText("A &#1114112; B"), "A &#1114112; B");
  assert.equal(plainText("A &#x110000; B"), "A &#x110000; B");
  assert.equal(plainText("&#65;&#x42;"), "AB", "an in-range entity still decodes");
  const r = parseUwEvent({ id: 999003, title: "Talk &#1114112; Night", description: "", startDate8601: "2026-11-12T17:00:00-06:00", endDate8601: null, allDayEvent: false, cost: "", url: "", sponsor: "Example", tags: [], location: "", building: null });
  assert.ok(r.event, "one bad entity does not drop the whole event");
});

test("Q-1454 T13-1: a successful Union response that is not a feed is a failed read, not a fresh empty list", async () => {
  assert.equal(isUnionFeed(unionXml), true);
  assert.equal(isUnionFeed("<html><body>Not found</body></html>"), false);
  const htmlUnion = async (url) => url.includes("today.wisc.edu") ? { ok: true, json: async () => uwRows } : url.endsWith("feed") ? { ok: true, text: async () => "<html><body>Error</body></html>" } : { ok: true, text: async () => unionXml };
  const r = await fetchCampusEvents({ fetchImpl: htmlUnion, today: "2026-11-11" });
  assert.equal(r.report.read.union, 0);
  assert.ok(r.report.dropped.some((d) => d.includes("Union feed could not be read")), r.report.dropped.join("; "));
  const bothBad = async (url) => url.includes("today.wisc.edu") ? { ok: false, status: 500, json: async () => [] } : htmlUnion(url);
  await assert.rejects(() => fetchCampusEvents({ fetchImpl: bothBad, today: "2026-11-11" }), "both sources bad still throws, so the build falls back to its last good list");
});

test("Q-1454 T13-3: the merge window uses Chicago midnights in daylight saving time too", () => {
  const base = { id: "x", title: "Old", start: "2026-06-30T10:00:00-05:00", end: "2026-06-30T11:00:00-05:00", allDay: false, place: null, organizer: null, sources: [{ source: "uw", name: "UW", url: null }], cost: null, status: null, tags: [], categories: [], blurb: null, badger: false };
  const late = { ...base, id: "late", title: "Late", start: "2026-06-30T23:30:00-05:00", end: "2026-07-01T00:30:00-05:00" };
  const kept = mergeCampusEvents({ uw: [late] }, { from: "2026-07-01", to: "2026-07-02" });
  assert.deepEqual(kept.events.map((e) => e.id), ["late"], "an event running past Chicago midnight on a daylight-saving day is inside the window");
  const early = { ...base, id: "early", title: "Early", start: "2026-07-02T00:30:00-05:00", end: "2026-07-02T01:30:00-05:00" };
  const out = mergeCampusEvents({ uw: [early] }, { from: "2026-06-30", to: "2026-07-01" });
  assert.equal(out.events.length, 0, "an event after Chicago midnight at the far end is outside the window");
});

test("Q-1454 T13-4: cancelled Connect rows leave the explorer list and other stated statuses carry through", () => {
  const mk = (event, status) => ({ event, title: "Thing " + event, short: "Thing " + event, status, startsAt: "2026-11-12T18:00:00-06:00", endsAt: "2026-11-12T20:00:00-06:00", place: { name: "Hub" }, href: "/x/", tagline: null });
  const out = fromConnectRows([mk("c1", "cancelled"), mk("m1", "moved"), mk("n1", null), { ...mk("c2", null), cancelled: true }]);
  assert.deepEqual(out.map((e) => e.id), ["badger-m1", "badger-n1"], "cancelled rows, by status or by flag, are not listed as normal upcoming cards");
  assert.equal(out[0].status, "moved", "a stated status carries through instead of being dropped");
  assert.equal(out[1].status, null, "an unstated status stays absent");
});

test("the prototype fixture spans the three sources and starts today", () => {
  const events = fixtureCampusEvents("2026-11-11");
  assert.deepEqual([...new Set(events.flatMap((e) => e.sources.map((s) => s.source)))].sort(), ["badger", "union", "uw"]);
  assert.ok(events[0].start.startsWith("2026-11-11"));
});

test("feed_1's count is read from its titles", () => {
  assert.equal(countUnionTitles("<feed><event><event_title>A</event_title></event><event><event_title>B</event_title></event></feed>"), 2);
});

test("a place entered by its short name is the Student Mental Health Hub", () => {
  assert.equal(canonicalPlaceName("S-MHH"), "Student Mental Health Hub");
  assert.equal(canonicalPlaceName("smhh"), "Student Mental Health Hub");
  assert.equal(canonicalPlaceName("S-MHH, Student Activity Center"), "Student Mental Health Hub, Student Activity Center");
  assert.equal(canonicalPlaceName("S M H H"), "Student Mental Health Hub", "the fully spaced alias alone (Q-1420)");
  assert.equal(canonicalPlaceName("S M H H, Student Activity Center"), "Student Mental Health Hub, Student Activity Center", "the fully spaced alias inside a longer label (Q-1420)");
  assert.equal(canonicalPlaceName("Room S M H H"), "Room Student Mental Health Hub", "the fully spaced alias at the end of a longer label (Q-1420)");
  assert.equal(canonicalPlaceName("Smith Hall"), "Smith Hall", "a name that merely starts alike is as written (Q-1420)");
  assert.equal(canonicalPlaceName("Memorial Union"), "Memorial Union", "other places are as written");
  assert.equal(canonicalPlaceName(null), null, "no place stated stays no place");

  const at = (place) => parseUwEvent({
    id: 999002, title: "Example at the Hub", description: "", startDate8601: "2026-11-12T17:00:00-06:00", endDate8601: "2026-11-12T18:00:00-06:00",
    allDayEvent: false, cost: "", url: "", sponsor: "Example", tags: [], location: place, building: { name: place },
  }).event;
  const { events } = mergeCampusEvents({ uw: [at("S-MHH")] }, { from: "2026-11-01", to: "2026-12-31" });
  assert.equal(events.length, 1);
  assert.equal(events[0].place, "Student Mental Health Hub", "the merged list carries the full name");

  const both = mergeCampusEvents({ uw: [at("S-MHH"), at("Student Mental Health Hub")] }, { from: "2026-11-01", to: "2026-12-31" });
  assert.equal(both.events.length, 1, "the two writings of the one room are one listing");
});

/* The explorer block as rendered (events fixes, 12 Nov 2026): the list carries a Show More row
 * for the stepped reveal, a toggle that limits the list to Badger Supports' own events, and no
 * interest chip styled apart from the others. */
import { makeContext } from "../src/render/context.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { resolveText } from "../src/shared/text.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
const interestsFile = JSON.parse(fs.readFileSync(new URL("../content/explore/interests.json", import.meta.url), "utf8"));
const explorerHtml = (today = "2026-11-11") => {
  const ctx = makeContext({
    site: {}, media: { items: [] }, today,
    text: resolveText(registry),
    data: {
      campusEvents: { events: fixtureCampusEvents("2026-11-11"), updated: null, stale: false },
      campusInterests: interestsFile,
    },
  });
  return String(renderBlock({ id: "b-ce-explorer", type: "exploreevents", title: "What is on", count: 40 }, ctx));
};

test("the explorer renders a Show More row and a Badger Supports toggle, both at rest", () => {
  const out = explorerHtml();
  assert.match(out, /data-ce-more-row hidden/);
  assert.match(out, /<button type="button" class="btn ce-more-btn" data-ce-more>Show More<\/button>/);
  assert.match(out, /<button type="button" class="ce-badger-toggle" aria-pressed="false" data-ce-badger>All Badger Supports events<\/button>/);
});

test("Find Your People renders as a plain chip, styled no differently from its siblings", () => {
  const out = explorerHtml();
  assert.ok(!out.includes("ce-chip--people"), "no chip carries a special class");
  assert.match(out, /<button type="button" class="ce-chip" aria-pressed="false" data-ce-interest="people">Find Your People<\/button>/);
  const css = fs.readFileSync(new URL("../src/styles/blocks/exploreevents.css", import.meta.url), "utf8");
  assert.ok(!css.includes("ce-chip--people"), "the stylesheet holds no people-only chip rule");
});

test("the events the Badger Supports toggle gathers are the ones the feed marks as ours", () => {
  /* The fixture's own program runs five days out, 16:30–18:00 — across 5 PM, so on its
   * own date it stands in the Tonight window the page opens on (redesign, 15 Nov 2026),
   * grouped ahead of the window's other events. Rendered on that date: */
  const out = explorerHtml("2026-11-16");
  assert.equal((out.match(/cecard is-badger/g) || []).length, 1, "exactly the Connect-fed program renders as a Badger Supports card");
  assert.match(out, /Badger Supports program/);
  assert.match(out, /<h3 class="ce-grouphead">Badger Supports Tonight<\/h3>/, "our programs in the window stand under their own heading, first");
  const own = fixtureCampusEvents("2026-11-11").filter((e) => e.badger);
  assert.deepEqual(own.map((e) => e.sources[0].source), ["badger"], "the toggle's set is the badger:true, source badger set");
});

test("the window chips open on Tonight, and the first paint is the Tonight window", () => {
  const out = explorerHtml();
  assert.match(out, /<button type="button" class="ce-chip" aria-pressed="true" data-ce-window="tonight">Tonight<\/button>/);
  assert.match(out, /<button type="button" class="ce-chip" aria-pressed="false" data-ce-window="weekend">This Weekend<\/button>/);
  assert.match(out, /<h3 class="ce-grouphead">UW–Madison and Wisconsin Union Tonight<\/h3>/, "the window's other events stand under their sources' names");
  assert.ok(out.includes("Arboretum Night Walk"), "the fixture's 17:00 event is in Tonight");
  assert.ok(!out.includes("WUD Film Presents"), "tomorrow evening's film is not in Tonight");
});

test("the date block is a calendar square; today is a filled block plus a label in the meta line", () => {
  const out = explorerHtml();
  assert.match(out, /cecard-date is-today/, "today's block carries the filled state");
  assert.match(out, /<span class="cecard-today">Today<\/span>/, "the word Today sits in the card's meta line");
  assert.ok(!out.includes("today-tag"), "no tag is stuffed inside the date block");
  const css = fs.readFileSync(new URL("../src/styles/blocks/exploreevents.css", import.meta.url), "utf8");
  const rule = css.match(/\.cecard-date \{[^}]*\}/)[0];
  assert.match(rule, /border-radius: var\(--r-card\)/, "the block wears the card radius");
  assert.ok(!rule.includes("--r-chip"), "the stadium pill shape does not come back");
});

test("first use (C-23): the explorer's whole set rides in a data file beside the page, not an island in it", () => {
  const ctx = makeContext({
    site: {}, media: { items: [] }, today: "2026-11-11", path: "/explore/events/",
    text: resolveText(registry),
    data: {
      campusEvents: { events: fixtureCampusEvents("2026-11-11"), updated: null, stale: false },
      campusInterests: interestsFile,
    },
  });
  const out = String(renderBlock({ id: "b-ce-explorer", type: "exploreevents", title: "What is on", count: 40 }, ctx));
  assert.match(out, /data-ce-data="\/explore\/events\/events-data\.json"/, "the section names the file beside the page");
  assert.ok(!out.includes("b-ce-explorer-data"), "no JSON island rides in the page");
  assert.equal(ctx.deferred.length, 1, "one file is held back");
  assert.equal(ctx.deferred[0].file, "events-data.json");
  const payload = JSON.parse(ctx.deferred[0].body);
  assert.equal(payload.schema, "bss.events-data/1");
  assert.deepEqual(payload.events, fixtureCampusEvents("2026-11-11"), "the file carries the whole set the island carried");
  assert.deepEqual(payload.interests, interestsFile.interests);
  assert.equal(payload.updated, null);
  assert.equal(payload.stale, false);
  assert.equal(payload.today, "2026-11-11");
});
