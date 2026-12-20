/* WF89 (workflow review, 3 Dec 2026), stream S2: the events and Explorer items 2, 3, 14, 15,
   31, 32, 56, 57, 58, 59 and 79. Every event here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeContext } from "../src/render/context.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { eventCard, inTonight } from "../src/render/blocks/exploreevents.mjs";
import { resolveText } from "../src/shared/text.mjs";
import { rowsBetween, nextDated } from "../src/render/events.mjs";
import { eventIcs } from "../src/render/ics.mjs";
import { mapEvents } from "../ops/connect-feed.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
const TEXT = resolveText(registry);
const MANIFEST = JSON.parse(fs.readFileSync(new URL("../media/manifest.json", import.meta.url), "utf8"));
const PLACES = { "x-room": { name: "Example Room", detail: "Example Hall" } };
const NOW = Date.parse("2026-10-20T12:00:00-05:00");
const PATHS = ["/directions/x-room/", "/join/email-list/", "/forms/programming-feedback/"];
const ctx = (data, today = "2026-10-20") => makeContext({ site: {}, media: { items: [] }, text: TEXT, today, now: NOW, data, builtPaths: PATHS });
const ctxMedia = (data, today = "2026-10-20") => makeContext({ site: {}, media: MANIFEST, text: TEXT, today, now: NOW, data, builtPaths: PATHS });

/* A Thursday peer support group, 5-6 PM, October to December 2026. */
const weekly = (over = {}) => ({ places: PLACES, dated: [], recurring: [{ id: "weekly-1", program: "peer", title: "Peer Support Group", weekday: 4, start: "17:00", end: "18:00", place: "x-room", from: "2026-10-01", until: "2026-12-31", ...over }] });
const scheduleBlock = { id: "b-w", type: "schedule", title: "This Week", source: "events" };

test("WF89-2: a stale feed replaces the timetable rows with the unavailable notice", () => {
  const stale = String(renderBlock(scheduleBlock, ctx({ events: weekly(), eventsState: { stale: true } })));
  assert.match(stale, /couldn’t confirm the current event schedule/);
  assert.doesNotMatch(stale, /Peer Support Group/);
  const fresh = String(renderBlock(scheduleBlock, ctx({ events: weekly(), eventsState: { stale: false } })));
  assert.match(fresh, /Peer Support Group/);
});

test("WF89-3: rowsBetween keeps a skipped session as a cancelled row only when asked", () => {
  const src = weekly({ skip: ["2026-10-22"] });
  assert.equal(rowsBetween(src, "2026-10-20", 7).length, 0, "the standing callers still see no row");
  const rows = rowsBetween(src, "2026-10-20", 7, { includeSkipped: true });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cancelled, true);
  assert.equal(rows[0].date, "2026-10-22");
});

test("WF89-3: the timetable marks the cancelled session and offers it no action", () => {
  const out = String(renderBlock(scheduleBlock, ctx({ events: weekly({ skip: ["2026-10-22"] }), eventsState: {} })));
  assert.match(out, /is-cancelled/);
  assert.match(out, /<span class="cancelled-tag">Cancelled<\/span>/);
  assert.doesNotMatch(out, /calendar\/weekly-1\.ics/, "no calendar link for a cancelled session");
  assert.doesNotMatch(out, /class="drop"/, "no Drop in for a cancelled session");
});

test("WF89-3: the next-group card names a cancelled session when it is the only one this week", () => {
  const block = { id: "b-p", type: "program", variant: "feature", program: "peer", title: "Peer Support Groups", photos: ["m-peer-couch"], upcoming: { program: "peer", label: "Next group" } };
  const out = String(renderBlock(block, ctxMedia({ events: weekly({ skip: ["2026-10-22"] }), eventsState: {} })));
  assert.match(out, /Cancelled: Thursday, October 22/);
});

test("WF89-31: a weekly session in the timetable and on the next-group card carries an Add to Calendar link", () => {
  const week = String(renderBlock(scheduleBlock, ctx({ events: weekly(), eventsState: {} })));
  assert.match(week, /href="\/calendar\/weekly-1\.ics"/);
  const block = { id: "b-p", type: "program", variant: "feature", program: "peer", title: "Peer Support Groups", photos: ["m-peer-couch"], upcoming: { program: "peer", label: "Next group" } };
  const card = String(renderBlock(block, ctxMedia({ events: weekly(), eventsState: {} })));
  assert.match(card, /href="\/calendar\/weekly-1\.ics"/);
});

test("WF89-31: the calendar writer writes a weekly rule for a recurring row", () => {
  const [row] = rowsBetween(weekly(), "2026-10-20", 7);
  assert.equal(row.recurring, true);
  const ics = eventIcs(row, { place: { name: "Example Room" }, origin: "https://example.org", stamp: "20261020T000000Z" });
  assert.match(ics, /BEGIN:VTIMEZONE/, "the file carries the Chicago zone rules");
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261022T170000/, "the first session, 5 PM Central wall time — the same 5 PM after DST ends in November");
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20270101T000000Z/, "weekly on Thursdays until the series ends");
});

test("WF89-32: the feed carries a dated event's note, tagline and status to its card", () => {
  const rules = { types: {}, series: [], rooms: [], weekly: {}, otherProgram: "other" };
  const reply = { events: [{ id: "ev1", title: "Moved Night", date: "2026-11-05", start: "17:30", end: "19:00", room: "", note: "Moved to Room 2.", tagline: "One night only", status: "cancelled" }], weekly: [], recent: [], today: "2026-10-20", tz: "America/Chicago" };
  const { events } = mapEvents(reply, rules);
  assert.equal(events.dated[0].note, "Moved to Room 2.");
  assert.equal(events.dated[0].tagline, "One night only");
  assert.equal(events.dated[0].status, "cancelled");
  const out = String(renderBlock({ id: "b-e", type: "events", title: "Nights", source: "events", program: "other" }, ctx({ events: { places: PLACES, dated: events.dated, recurring: [] }, eventsState: {} })));
  assert.match(out, /Moved to Room 2\./, "the card prints the note the feed now carries");
  assert.match(out, /cancelled-tag/, "the card marks the cancelled status");
});

const galleryBlock = { id: "b-cn", type: "program", variant: "gallery", program: "craft", title: "Craft Nights", photos: [], upcoming: { program: "craft", count: 2, label: "Next Dates" } };

test("WF89-14: an empty Craft Nights list says more are coming, with the request and email-list lines", () => {
  const out = String(renderBlock(galleryBlock, ctx({ events: { places: PLACES, dated: [], recurring: [] }, eventsState: {} })));
  assert.match(out, /More Craft Nights Coming Soon!/);
  assert.match(out, /\/forms\/programming-feedback\//, "the programme's request link");
  assert.match(out, /\/join\/email-list\//, "the email-list line");
});

test("WF89-14: a stale feed draws the unavailable notice in the Craft Nights list, not a list", () => {
  const src = { places: PLACES, dated: [{ id: "c1", program: "craft", title: "Example Night", date: "2026-10-25", start: "17:30", end: "19:00", place: "x-room" }], recurring: [] };
  const out = String(renderBlock(galleryBlock, ctx({ events: src, eventsState: { stale: true } })));
  assert.match(out, /couldn’t confirm the current event schedule/);
  assert.doesNotMatch(out, /Example Night/);
});

test("WF89-14: gallery date rows carry the class the client ended/happening marking selects", () => {
  const src = { places: PLACES, dated: [{ id: "c1", program: "craft", title: "Example Night", date: "2026-10-25", start: "17:30", end: "19:00", place: "x-room" }], recurring: [] };
  const out = String(renderBlock(galleryBlock, ctx({ events: src, eventsState: {} })));
  assert.match(out, /<li class="ev[^"]*" data-starts="2026-10-25T17:30:00-05:00" data-ends="2026-10-25T19:00:00-05:00">/);
  assert.match(out, /ended-tag/, "the Ended tag the marking shows stands in the row");
});

const campusEvent = (over = {}) => ({ title: "Example Event", start: "2026-11-11T12:00:00-06:00", end: "2026-11-11T13:00:00-06:00", allDay: false, categories: [], tags: [], sources: [{ name: "UW–Madison Events", source: "uw", url: null }], place: "", organizer: "", blurb: "", cost: "", ...over });
const explorerCtx = (campusEvents, today = "2026-11-11") => ctx({ campusEvents, campusInterests: { interests: [] } }, today);

test("WF89-15: the Explorer shows its stale notice beside the Last updated line", () => {
  const out = String(renderBlock({ id: "b-ce", type: "exploreevents", title: "What Is On" }, explorerCtx({ events: [], updated: "2026-11-11T12:00:00-06:00", stale: true })));
  assert.match(out, /data-ce-stale[^>]*>This list may be out of date/);
  const fresh = String(renderBlock({ id: "b-ce", type: "exploreevents", title: "What Is On" }, explorerCtx({ events: [], updated: "2026-11-11T12:00:00-06:00", stale: false })));
  assert.match(fresh, /data-ce-stale hidden/, "the notice stands in the page, hidden, for the client to show");
});

test("WF89-56: an empty Tonight names itself and offers Today and All Dates buttons", () => {
  const out = String(renderBlock({ id: "b-ce", type: "exploreevents", title: "What Is On" }, explorerCtx({ events: [campusEvent()], updated: null, stale: false })));
  assert.match(out, /Nothing on tonight/, "a midday event leaves Tonight empty, and the empty state says so");
  assert.match(out, /data-ce-goto="today"/);
  assert.match(out, /data-ce-goto="all"/);
  assert.doesNotMatch(out, /No events match these filters/);
});

test("WF89-57/58/15: the Explorer client files multi-day events under every day, steps both groups, and shows the stale notice", () => {
  const client = fs.readFileSync(new URL("../src/client/campus-events.js", import.meta.url), "utf8");
  assert.match(client, /const last = dayOf\(e\.end \|\| e\.start\);/, "the calendar buckets by every day from start to end");
  assert.match(client, /own\.slice\(0, state\.limit\)/, "the Badger Supports group is stepped like the rest");
  assert.match(client, /events\.length > shown/, "Show More counts both groups");
  assert.match(client, /staleEl\.hidden = !data\.stale/, "the client shows the stale notice from the flag it already held");
  assert.match(client, /noneTonight/, "the client rebuilds the Tonight empty state");
});

test("WF89-59: a date in a different year shows the year, on cards and in the screen-reader form", () => {
  const src = { places: PLACES, dated: [{ id: "x-2027", program: "craft", title: "Future Night", date: "2027-01-14", start: "17:30", end: "19:00", place: "x-room" }], recurring: [] };
  const out = String(renderBlock({ id: "b-e", type: "events", title: "Nights", source: "events", program: "craft" }, ctx({ events: src, eventsState: {} })));
  assert.match(out, /<span class="yr">2027<\/span>/, "the visible date block carries the year");
  assert.match(out, /Thursday, January 14, 2027/, "the screen-reader long form carries the year");
  const card = String(eventCard(ctx({}, "2026-11-11"), campusEvent({ start: "2027-01-14T17:00:00-06:00", end: "2027-01-14T18:00:00-06:00" }), "2026-11-11"));
  assert.match(card, /<span class="yr">2027<\/span>/, "an Explorer card carries the year too");
  const sameYear = String(renderBlock({ id: "b-e", type: "events", title: "Nights", source: "events", program: "craft" }, ctx({ events: { places: PLACES, dated: [{ id: "x-2026", program: "craft", title: "Near Night", date: "2026-11-14", start: "17:30", end: "19:00", place: "x-room" }], recurring: [] }, eventsState: {} })));
  assert.doesNotMatch(sameYear, /class="yr"/, "a date in the current year is unchanged");
});

test("WF89-79: the timetable carousel carries a pause button, and the script wires it", () => {
  const block = { ...scheduleBlock, photos: ["m-peer-couch", "m-peer-circle"] };
  const out = String(renderBlock(block, ctxMedia({ events: weekly(), eventsState: {} })));
  assert.match(out, /data-carousel-pause aria-pressed="false" aria-label="Pause photos"/);
  const js = fs.readFileSync(new URL("../src/client/carousel.js", import.meta.url), "utf8");
  assert.match(js, /data-carousel-pause/, "the script finds the toggle");
  assert.match(js, /carousel\.play/, "the toggle's label states its current action");
});

test("Q-1384: the next-event card offers sign-up for a registration event, Drop in only for a walk-in one", () => {
  const hero = { id: "b-hero", type: "eventhero", title: "Peer Support Groups", source: "events", program: "peer" };
  const places = { "x-room": { name: "Example Room", detail: "Example Hall", href: "/directions/x-room/" } };
  const src = (over) => ({ places, dated: [{ id: "dated-1", program: "peer", title: "Peer Support Group", date: "2026-10-22", start: "17:00", end: "18:00", place: "x-room", ...over }], recurring: [] });
  const reg = String(renderBlock(hero, ctx({ events: src({ signup: "connect", signupUrl: "https://connect.example.org/signup" }), eventsState: {} })));
  assert.match(reg, /Sign Up on Connect/, "a Connect registration event offers its sign-up");
  assert.match(reg, /href="https:\/\/connect\.example\.org\/signup"/, "the button goes to the sign-up");
  assert.doesNotMatch(reg, /Drop In/, "no drop-in promise for an event that needs registering");
  const walk = String(renderBlock(hero, ctx({ events: src({}), eventsState: {} })));
  assert.match(walk, /Drop In/, "a walk-in event keeps its Drop in button");
  assert.match(walk, /href="\/directions\/x-room\/"/, "to the room's directions");
});
test("Q-1385: a feed-cancelled dated event offers no sign-up or calendar action, and is never the hero's next event", () => {
  const places = { "x-room": { name: "Example Room", detail: "Example Hall", href: "/directions/x-room/" } };
  const dead = { id: "dead-1", program: "peer", title: "Cancelled Group", date: "2026-10-21", start: "17:00", end: "18:00", place: "x-room", status: "cancelled", signup: "connect", signupUrl: "https://connect.example.org/signup" };
  const live = { id: "live-1", program: "peer", title: "Later Group", date: "2026-10-23", start: "17:00", end: "18:00", place: "x-room" };
  const src = { places, dated: [dead, live], recurring: [] };
  const week = String(renderBlock(scheduleBlock, ctx({ events: src, eventsState: {} })));
  assert.match(week, /is-cancelled/, "the timetable row carries the cancelled styling");
  assert.doesNotMatch(week, /Sign Up on Connect/, "no sign-up for a cancelled event");
  assert.doesNotMatch(week, /connect\.example\.org\/signup/, "the sign-up link is gone too");
  assert.deepEqual(nextDated(src, "2026-10-20", 5, null, NOW).map((r) => r.event), ["dead-1", "live-1"], "the lists still carry the cancelled event, marked as cancelled (WF89-32)");
  const hero = String(renderBlock({ id: "b-h2", type: "eventhero", title: "Peer Support", source: "events", program: "peer" }, ctx({ events: src, eventsState: {} })));
  assert.match(hero, /Later Group/, "the hero's next event is the one that is happening");
  assert.doesNotMatch(hero, /Cancelled Group/, "a cancelled event is never the hero's next event");
  const cards = String(renderBlock({ id: "b-e2", type: "events", title: "Nights", source: "events", program: "peer" }, ctx({ events: src, eventsState: {} })));
  assert.equal([...cards.matchAll(/evcard-cal/g)].length, 1, "only the live event's card offers a calendar link; the cancelled event's does not");
});
test("Q-1391: Tonight reads the end's day and clock as one, and a multi-day card names both ends", () => {
  const today = "2026-11-11";
  const ev = (start, end, over = {}) => ({ title: "X", start, end, allDay: false, categories: [], tags: [], sources: [{ name: "UW–Madison Events", source: "uw", url: null }], ...over });
  assert.equal(inTonight(ev("2026-11-10T18:00:00-06:00", "2026-11-11T02:00:00-06:00"), today), false, "began yesterday at six, over by two this morning: not tonight");
  assert.equal(inTonight(ev("2026-11-10T10:00:00-06:00", "2026-11-11T18:00:00-06:00"), today), true, "still running at five today: tonight");
  assert.equal(inTonight(ev("2026-11-11T18:00:00-06:00", "2026-11-11T21:00:00-06:00"), today), true, "starts this evening: tonight");
  assert.equal(inTonight(ev("2026-11-11T12:00:00-06:00", "2026-11-11T13:00:00-06:00"), today), false, "a midday event is not tonight");
  assert.equal(inTonight(ev("2026-11-09T10:00:00-06:00", "2026-11-13T10:00:00-06:00"), today), true, "an event spanning today is tonight");
  const card = String(eventCard(ctx({}), ev("2026-11-11T17:00:00-06:00", "2026-11-13T19:00:00-06:00"), today));
  assert.match(card, /Fri Nov 13/, "the card names the day it ends, not only the day it starts");
  assert.match(card, /Friday, November 13/, "the screen-reader line names the end day too");
  const client = fs.readFileSync(new URL("../src/client/campus-events.js", import.meta.url), "utf8");
  assert.doesNotMatch(client, /s >= "17:00"/, "the client no longer compares a start clock without its date");
  assert.match(client, /dEnd > today \|\| en > "17:00"/, "the client's Tonight reads the end's day and clock as one, like the server");
});
test("Q-1399: an applied answer retires the held one, and the events ask runs under a deadline", () => {
  const src = fs.readFileSync(new URL("../src/client/schedule.js", import.meta.url), "utf8");
  const put = src.slice(src.indexOf("function put("), src.indexOf("/* A section with focus inside it"));
  assert.match(put, /held\.delete\(id\);/, "applying an answer discards any older held answer for the section");
  assert.ok(put.indexOf("held.delete(id);") < put.indexOf("sections.get(id)"), "the discard happens before the swap work");
  assert.match(src, /import \{ deadline \} from "\.\/fetch-timeout\.js";/);
  const ask = src.slice(src.indexOf("function ask()"), src.indexOf("/* The page's own blocks as the rhythm's first answer"));
  assert.match(ask, /signal: limit\.signal/, "the refresh fetch runs under the deadline");
  assert.match(ask, /\.finally\(\(\) => limit\.clear\(\)\)/, "and clears it when the ask settles");
});
test("Q-1424: the carousel rechecks reduced motion before each advance, the pause control reflects the stopped state, and autoplay stays paused while focus or hover remains inside", () => {
  const src = fs.readFileSync(new URL("../src/client/carousel.js", import.meta.url), "utf8");
  assert.match(src, /const tick = \(\) => \{\s*timer = null;[\s\S]*?if \(stopped \|\| reduce\(\)\) return;/, "each advance re-checks reduced motion");
  assert.match(src, /const held = userPaused \|\| stopped;/, "the pause control reads the stopped state as held");
  assert.match(src, /const stop = \(\) => \{ stopped = true; if \(timer\) \{ clearTimeout\(timer\); timer = null; \} syncPauseBtn\(\); \};/, "stopping refreshes the control");
  assert.match(src, /root\.addEventListener\("pointerleave", \(\) => \{ hovering = false; if \(!focusing\) play\(\); \}\);/, "the pointer leaving does not resume while focus remains inside");
  assert.match(src, /focusing = false;\s*if \(!hovering\) play\(\);/, "focus leaving does not resume while the pointer still hovers");
});
test("Q-1402: ranges meet the full span, Tonight keeps overnight events, the heading names the grid's month, and source addresses are scheme-checked", () => {
  const src = fs.readFileSync(new URL("../src/client/campus-events.js", import.meta.url), "utf8");
  assert.match(src, /const day = dayOf\(e\.start\), lastDay = dayOf\(e\.end \|\| e\.start\);/, "the range test reads the whole span");
  assert.match(src, /if \(from\.value && lastDay < from\.value\) return false;/, "an event ending before the range is out; one spanning into it is in");
  assert.match(src, /\(en > "17:00" && dEnd === today\) \|\| dEnd > today/, "an event running past midnight counts as across 5 PM");
  assert.match(src, /monthLong\.format\(new Date\(`\$\{first\.toISOString\(\)\.slice\(0, 7\)\}-15T12:00:00Z`\)\)/, "the heading is read from the grid's month at midday UTC");
  assert.doesNotMatch(src, /monthLong\.format\(first\)/, "never from the first's midnight");
  assert.match(src, /const webAddress = \(u\) => \{/, "source addresses are scheme-checked");
  assert.doesNotMatch(src, /a\.href = (first|s)\.url/, "a raw feed address is never assigned as an href");
});
