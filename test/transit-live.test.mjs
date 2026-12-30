/* The bus page's live merge (Explore redesign, 15 Nov 2026): the static
 * timetable plus Metro's GTFS-RT, merged in netlify/lib/transit-live.mjs.
 * A miniature hand-built timetable stands in for the feed — one route, one
 * pattern, two stops — and each rule of the merge gets its own case: a delay
 * moves a departure and marks it live; an absolute predicted time does the
 * same and derives the delay; a trip or a stop the feed cancels shows as
 * cancelled; a service exception removes and adds a day; a trip past 24:00
 * belongs to the service day that started it. Chicago-midnight placement is
 * pinned against the known November offset (CST, UTC-6). */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

import { useContent } from "../netlify/lib/content.mjs";
import {
  scheduleIndex, activeServices, mergedDepartures, chicagoMidnightMs, chicagoDayOf, serviceDayMs,
  transitDepartures, transitVehicles, forgetRt, RT_URLS, timetableEnd, timetableLapsed,
} from "../netlify/lib/transit-live.mjs";

const SCHEDULE = {
  feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
  stops: ["100", "200"],
  routes: [{ id: "80", name: "80", long: "Campus Bus", color: "2272B5", text: "FFFFFF" }, { id: "81", name: "81", long: "", color: "", text: "" }],
  headsigns: ["Memorial Union"],
  patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1], offsets: [0, 300] }],
  shapes: [],
  services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 0, 0] }],
  exceptions: { "2026-11-26": [[0, 2]], "2026-11-28": [[0, 1]] },
  trips: [
    { id: "T1", pattern: 0, service: 0, start: 28800 },
    { id: "T2", pattern: 0, service: 0, start: 90000 },
  ],
};
const index = scheduleIndex(SCHEDULE);
const MON = chicagoMidnightMs("2026-11-23"); // a Monday
const at = (dayMs, h, m = 0) => dayMs + (h * 3600 + m * 60) * 1000;

test("Chicago midnight in November is 06:00 UTC, and the day reads back", () => {
  assert.equal(MON, Date.parse("2026-11-23T06:00:00Z"));
  assert.equal(chicagoDayOf(at(MON, 12)), "2026-11-23");
  assert.equal(chicagoDayOf(at(MON, 23, 59)), "2026-11-23");
});

test("service exceptions remove a weekday and add a Saturday", () => {
  assert.equal(activeServices(SCHEDULE, "2026-11-23").has(0), true, "an ordinary Monday runs");
  assert.equal(activeServices(SCHEDULE, "2026-11-26").has(0), false, "the exception takes Thanksgiving off");
  assert.equal(activeServices(SCHEDULE, "2026-11-28").has(0), true, "the exception adds the Saturday");
  assert.equal(activeServices(SCHEDULE, "2026-11-29").has(0), false, "an ordinary Sunday does not run");
});

test("scheduled departures stand alone when the feed is silent", () => {
  const out = mergedDepartures(index, [0], { now: at(MON, 7, 30) });
  const deps = out.get(0);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].route, "80");
  assert.equal(deps[0].headsign, "Memorial Union");
  assert.equal(deps[0].time, new Date(at(MON, 8)).toISOString());
  assert.equal(deps[0].live, false);
  assert.equal(deps[0].delaySec, null);
  assert.equal(deps[0].cancelled, false);
  assert.equal(deps[0].stop, "100", "the departure names the stop it leaves from (WF89-5)");
});

test("a delay moves the departure and marks it live", () => {
  const rt = { tripUpdates: [{ tripId: "T1", stops: [{ stopId: "100", departureDelay: 300, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 }] }] };
  const deps = mergedDepartures(index, [0], { now: at(MON, 7, 30), rt }).get(0);
  assert.equal(deps[0].time, new Date(at(MON, 8, 5)).toISOString());
  assert.equal(deps[0].live, true);
  assert.equal(deps[0].delaySec, 300);
  assert.equal(deps[0].scheduled, new Date(at(MON, 8)).toISOString());
});

test("an absolute predicted time does the same and derives the delay", () => {
  const abs = Math.round(at(MON, 8, 7) / 1000);
  const rt = { tripUpdates: [{ tripId: "T1", stops: [{ stopId: "100", departureTime: abs, arrivalTime: null, departureDelay: null, arrivalDelay: null, relationship: 0 }] }] };
  const deps = mergedDepartures(index, [0], { now: at(MON, 7, 30), rt }).get(0);
  assert.equal(deps[0].time, new Date(abs * 1000).toISOString());
  assert.equal(deps[0].delaySec, 420);
  assert.equal(deps[0].live, true);
});

test("a cancelled trip and a skipped stop both show as cancelled", () => {
  const rtTrip = { tripUpdates: [{ tripId: "T1", relationship: 3, stops: [] }] };
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), rt: rtTrip }).get(0)[0].cancelled, true);
  const rtStop = { tripUpdates: [{ tripId: "T1", stops: [{ stopId: "100", relationship: 1, departureTime: null, arrivalTime: null, departureDelay: null, arrivalDelay: null }] }] };
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), rt: rtStop }).get(0)[0].cancelled, true);
});

test("P19-31: a live update applies only to the service day it names", () => {
  const otherDay = { tripUpdates: [{ tripId: "T1", startDate: "20261124", stops: [{ stopId: "100", departureDelay: 300, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 }] }] };
  const deps = mergedDepartures(index, [0], { now: at(MON, 7, 30), rt: otherDay }).get(0);
  assert.equal(deps[0].live, false, "Tuesday's update does not move Monday's departure");
  assert.equal(deps[0].time, new Date(at(MON, 8)).toISOString());
  const sameDay = { tripUpdates: [{ tripId: "T1", startDate: "20261123", stops: [{ stopId: "100", departureDelay: 300, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 }] }] };
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), rt: sameDay }).get(0)[0].delaySec, 300, "the named day's own update applies");
});

test("P19-31: the decoder reads a trip update's start date", async () => {
  const { decodeFeed } = await import("../netlify/lib/gtfsrt.mjs");
  const varint = (v) => { const out = []; let n = BigInt(v); do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
  const field = (num, payload) => Buffer.concat([varint((num << 3) | 2), varint(payload.length), payload]);
  const strField = (num, s) => field(num, Buffer.from(s, "utf8"));
  const trip = Buffer.concat([strField(1, "T1"), strField(3, "20261123")]);
  const tu = field(1, trip);
  const entity = Buffer.concat([strField(1, "e1"), field(3, tu)]);
  const header = Buffer.concat([strField(1, "2.0")]);
  const feed = Buffer.concat([field(1, header), field(2, entity)]);
  assert.equal(decodeFeed(feed).tripUpdates[0].startDate, "20261123");
});

test("P19-32: stop updates match by their stop sequence when a trip visits one stop twice", () => {
  const loop = scheduleIndex({
    ...SCHEDULE,
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1, 0], offsets: [0, 300, 600] }],
    trips: [{ id: "TL", pattern: 0, service: 0, start: 28800 }],
  });
  const rt = { tripUpdates: [{ tripId: "TL", stops: [
    { stopId: "100", seq: 1, departureDelay: 60, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 },
    { stopId: "100", seq: 3, departureDelay: 600, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 },
  ] }] };
  const deps = mergedDepartures(loop, [0], { now: at(MON, 7, 30), rt }).get(0);
  assert.equal(deps.length, 2, "both visits to the stop are departures");
  assert.equal(deps.find((d) => d.scheduled === new Date(at(MON, 8)).toISOString()).delaySec, 60, "the first visit takes the first sequence's delay");
  assert.equal(deps.find((d) => d.scheduled === new Date(at(MON, 8, 10)).toISOString()).delaySec, 600, "the second visit takes the third sequence's delay, not the first update for its stop");
});

test("Q-3025: live updates match the feed's real stop_sequence, numbered in steps", () => {
  const stepped = scheduleIndex({
    ...SCHEDULE,
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1], offsets: [0, 300], seqs: [10, 20] }],
    trips: [{ id: "TS", pattern: 0, service: 0, start: 28800 }],
  });
  const rt = { tripUpdates: [{ tripId: "TS", stops: [{ stopId: "200", seq: 20, departureDelay: 420, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 }] }] };
  const deps = mergedDepartures(stepped, [1], { now: at(MON, 7, 30), rt }).get(1);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].delaySec, 420, "the update numbered 20 lands on the second stop, whose real sequence is 20 — not on an invented index + 1");
  assert.equal(deps[0].live, true);
  const byStopId = { tripUpdates: [{ tripId: "TS", stops: [{ stopId: "200", seq: 99, departureDelay: 120, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 }] }] };
  const fallback = mergedDepartures(stepped, [1], { now: at(MON, 7, 30), rt: byStopId }).get(1);
  assert.equal(fallback[0].delaySec, 120, "an update whose sequence matches nothing still lands on the stop it names, by stop id");
});

test("P19-33: the duplicate key includes the stop, so one bus at two stops at one instant is two departures", () => {
  const twin = scheduleIndex({
    ...SCHEDULE,
    stops: ["100", "100"],
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1], offsets: [0, 0] }],
    trips: [{ id: "TD", pattern: 0, service: 0, start: 28800 }],
  });
  const out = mergedDepartures(twin, [0, 1], { now: at(MON, 7, 30) });
  assert.equal(out.get(0).length, 1);
  assert.equal(out.get(1).length, 1, "the second stop's departure is not dropped as a duplicate of the first");
});

test("a trip past 24:00 belongs to the service day that started it", () => {
  const tue = chicagoMidnightMs("2026-11-24");
  const deps = mergedDepartures(index, [0], { now: at(tue, 0, 30) }).get(0);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].trip, "T2");
  assert.equal(deps[0].time, new Date(at(tue, 1)).toISOString());
});

test("the route filter keeps only the named route, and a removed day is empty", () => {
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), routeName: "A" }).get(0).length, 0);
  const thu = chicagoMidnightMs("2026-11-26");
  assert.equal(mergedDepartures(index, [0], { now: at(thu, 7, 30) }).get(0).length, 0);
});

/* The endpoint pair, with the feeds faked from the captured fixtures: the
 * departures answer stands on the schedule alone when every feed read fails,
 * and the vehicles answer reads the real capture. */
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const feedFetch = (bodies) => async (url) => {
  const body = bodies[url];
  if (!body) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
};

test("departures endpoint: a dead feed leaves scheduled times, live off", async () => {
  useContent({ transit: { schedule: SCHEDULE } });
  forgetRt();
  const r = await transitDepartures(new URLSearchParams("stops=100"), { fetchImpl: feedFetch({}), now: at(MON, 7, 30) });
  assert.equal(r.ok, true);
  assert.equal(r.live, false);
  assert.equal(r.stops["100"].length, 1);
  assert.equal(r.stops["100"][0].live, false);
});

test("vehicles endpoint: the real capture, filtered by route", async () => {
  forgetRt();
  const all = await transitVehicles(new URLSearchParams(""), { fetchImpl: feedFetch({ [RT_URLS.vehicles]: fixture("gtfsrt-vehicles.bin") }) });
  assert.equal(all.live, true);
  assert.ok(all.vehicles.length >= 1);
  forgetRt();
  const only81 = await transitVehicles(new URLSearchParams("route=81"), { fetchImpl: feedFetch({ [RT_URLS.vehicles]: fixture("gtfsrt-vehicles.bin") }) });
  assert.ok(only81.vehicles.length >= 1);
  assert.ok(only81.vehicles.every((v) => v.route === "81"));
});

test("past the timetable's last day the answer says it has lapsed, and names the day and the last update (PF-6)", async () => {
  useContent({ transit: { schedule: { ...SCHEDULE, downloaded: "2026-11-16" } } });
  forgetRt();
  const before = await transitDepartures(new URLSearchParams("stops=100"), { fetchImpl: feedFetch({}), now: at(MON, 7, 30) });
  assert.equal(before.lapsed, false, "inside the timetable, no lapsed state");
  assert.equal(before.feedEnd, "2026-12-31");
  const after = await transitDepartures(new URLSearchParams("stops=100"), { fetchImpl: feedFetch({}), now: at(chicagoMidnightMs("2027-01-04"), 7, 30) });
  assert.equal(after.lapsed, true, "after the last service day the answer says the timetable has ended");
  assert.equal(after.feedEnd, "2026-12-31", "and names the day it ended");
  assert.equal(after.updated, "2026-11-16", "and when the timetable was last updated");
  assert.deepEqual(after.stops["100"], [], "no departures are invented for a timetable that has ended");
  assert.equal(timetableEnd(SCHEDULE), "2026-12-31");
  assert.equal(timetableEnd({ feed: { end: "2026-12-05" }, services: [{ end: "2026-12-05" }] }), "2026-12-05", "the shipped feed's shape reads the same way");
});

test("the bus page itself says the timetable has ended once its last day has passed (PF-6)", async () => {
  /* The two dates are the shipped timetable's own — its feed's end day and the day the data
     was downloaded — read from the data file the build reads, in the long-word form the page
     uses. This case once hard-coded the download day (November 16, 2026); the data was
     downloaded again on 23 Nov 2026 (routes left out at the owner's direction) and the
     expectation went stale, while the page stated the fact correctly all along (publish
     fixes, 28 Nov 2026). The build days are now read from the feed too (start + 14 and
     end + 15), so the next feed re-pull does not stale them again (6 Dec 2026). */
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, "content/transit/transit-data.json"), "utf8"));
  const words = (iso) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
  const shift = (iso, days) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
  const duringDay = shift(data.feed.start, 14);
  const afterDay = shift(data.feed.end, 15);
  const ended = new RegExp(`The bus timetable on this page ended on ${words(data.feed.end)}\\. It was last updated on ${words(data.downloaded)}`);
  const out = path.join(ROOT, "local/test-build-lapsed");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: duringDay });
  const during = fs.readFileSync(path.join(out, "explore/bus-routes/index.html"), "utf8");
  assert.match(during, /Loading the next buses/, "inside the timetable the page loads as it always has");
  assert.doesNotMatch(during, ended, "and the ended words, filled in, stand nowhere on it");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: afterDay });
  const after = fs.readFileSync(path.join(out, "explore/bus-routes/index.html"), "utf8");
  assert.match(after, ended,
    "past the last day the page states the fact, with both dates, where the loading words stood");
});

test("round 3: junk stops and routes do not read Metro's feeds", async () => {
  useContent({ transit: { schedule: SCHEDULE } });
  forgetRt();
  let reads = 0;
  const countingFetch = async () => { reads++; return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }; };
  const deps = await transitDepartures(new URLSearchParams("stops=999999"), { fetchImpl: countingFetch, now: at(MON, 7, 30) });
  assert.deepEqual(deps.stops, {});
  const veh = await transitVehicles(new URLSearchParams("route=no-such-route"), { fetchImpl: countingFetch });
  assert.deepEqual(veh.vehicles, []);
  assert.equal(reads, 0, "neither junk ask read a feed");
});

test("Q-1396: bus answers apply only to the selection they were fetched for, and a stale live prediction is dropped", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  assert.match(src, /const superseded = \(\) => data\.stops\[state\.stop\]\?\.id !== stopId \|\| data\.routes\[state\.route\]\.name !== routeName;/, "the route read names its selection");
  assert.match(src, /if \(superseded\(\)\) return "route-superseded";/, "a superseded route answer is not applied, on success or failure");
  assert.equal((src.match(/return "buses-superseded"/g) || []).length, 2, "the vehicle read checks before and after reading the body");
  assert.match(src, /if \(d\.live && Date\.parse\(d\.time\) < Date\.now\(\) - 120_000\) continue;/, "a live prediction two minutes past is dropped instead of standing at Due");
});
test("Q-2538: address results are held, refreshed and countdown re-rendered like the other lists", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  assert.match(src, /let addrState = null;/, "the last address answer is held");
  assert.match(src, /addrState = \{ outcomes, near, body \};\s*\n\s*renderAddressResults\(\);/, "the submit handler stores its answer and renders from the held state");
  assert.match(src, /Promise\.all\(\[loadPanels\(\), loadRouteDeps\(\), loadBuses\(\), loadAddressDeps\(\)\]\)/, "the refresh rhythm re-reads the address stops too");
  assert.match(src, /if \(addrState && addrState\.body && !addrState\.body\.lapsed\) renderAddressResults\(\);/, "the countdown interval re-renders the address cards");
});
test("Q-2539: changing the stop clears the previous stop's departures before the new read", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  const selectStop = src.slice(src.indexOf("function selectStop"), src.indexOf("function renderStrip"));
  assert.match(selectStop, /routeBody = null; renderRouteRows\(\);/, "selectStop drops the held answer and renders the loading state");
  assert.ok(selectStop.indexOf("routeBody = null") < selectStop.indexOf("loadRouteDeps()"), "the clear happens before the new read starts");
});
test("Q-2545: bus-routes minor findings — service time zone, stale labels, marker and skeleton ownership, geocode supersession, lapsed address results", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  assert.match(src, /timeZone: "America\/Chicago"/, "P18-31: departure times are formatted in the transit service's zone");
  assert.match(src, /function markStale\(body\)/, "P18-32: retained answers are re-labelled on a failed refresh");
  assert.match(src, /if \(panelBody\) \{ markStale\(panelBody\);/, "P18-32: the panels' retained answer is re-labelled");
  assert.match(src, /if \(routeBody\) \{ markStale\(routeBody\);/, "P18-32: the route view's retained answer is re-labelled");
  assert.match(src, /if \(busLayer\) busLayer\.clearLayers\(\);/, "P18-33: changing routes clears the previous route's vehicle markers");
  assert.match(src, /catch \{ if \(!submitSeq\.isCurrent\(mySeq\)\) \{ endLoad\(run\); return; \} outcomes\.push/, "P18-34: a failed geocode checks supersession before recording its outcome");
  assert.match(src, /if \(body\.lapsed\) \{ card\.append\(el\("p", "bus-none", endedText\(body\)\)\)/, "P18-35: address results render the ended text for an expired timetable");
  assert.doesNotMatch(src, /addrResults\.querySelectorAll\("\.bus-skel-card"\)/, "P18-53: skeleton cleanup never selects every submission's cards");
  assert.match(src, /\(run\.cards \|\| \[\]\)\.forEach\(\(n\) => n\.remove\(\)\)/, "P18-53: skeleton cleanup removes only the owning run's cards");
});
test("Q-1398: alert addresses are scheme-checked before they become links, and stop names reach tooltips as text", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  assert.match(src, /const webAddress = \(u\) => \{\s*\n\s*try \{ const p = new URL\(u\); return p\.protocol === "http:" \|\| p\.protocol === "https:" \? u : null; \} catch \{ return null; \}\s*\n\s*\};/, "the feed address is checked against the web schemes");
  assert.match(src, /const url = a\.url \? webAddress\(a\.url\) : null;\s*\n\s*if \(url\) \{ const link = el\("a", "", a\.header \|\| ""\); link\.href = url;/, "only a checked address becomes an href");
  assert.doesNotMatch(src, /link\.href = a\.url/, "the raw feed address is never assigned");
  assert.match(src, /bindTooltip\(document\.createTextNode\(s\.name\)\)/, "the stop name is bound as a text node");
  assert.doesNotMatch(src, /bindTooltip\(s\.name\)/, "never as a string Leaflet would read as markup");
});
test("Q-1397: lookups and the vehicle read run under deadlines, submissions keep their own state, and Add works with no rows", () => {
  const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
  const geocode = src.slice(src.indexOf("async function geocode"), src.indexOf("/* The wait's skeleton"));
  assert.match(geocode, /signal: limit\.signal/, "each address lookup runs under the deadline");
  const readBuses = src.slice(src.indexOf("async function readBuses"), src.indexOf("/* — from your address — */"));
  assert.match(readBuses, /signal: limit\.signal/, "the vehicle read runs under the deadline");
  assert.match(readBuses, /finally \{ limit\.clear\(\); \}/, "and clears it when it settles");
  assert.match(src, /const rowTemplate = rows\(\)\[0\]\?\.cloneNode\(true\) \|\| null;/, "a template row is kept");
  assert.match(src, /const first = rows\(\)\[0\] \|\| rowTemplate;/, "Add clones the template when no row stands");
  assert.match(src, /function armSkeleton\(run, inputs, token\)/, "the skeleton state is per-submission");
  assert.match(src, /const mySeq = submitSeq\.begin\(\);/, "each submission takes its own number");
  assert.equal((src.match(/if \(!submitSeq\.isCurrent\(mySeq\)\) \{ endLoad\(run\); return; \}/g) || []).length, 3, "a superseded submission stops after each wait, the failed-geocode path included (Q-2545/P18-34)");
});

test("Q-3282: service-day times are elapsed seconds from the GTFS origin on both DST transition days", () => {
  /* The origin is the service day's local noon minus twelve elapsed hours,
     and the seconds are elapsed from it — not wall-clock readings. */
  /* 2026-03-08: clocks spring forward at 02:00 CST; the origin is 05:00 UTC
     and 03:00 CDT is 08:00 UTC. */
  assert.equal(new Date(serviceDayMs("2026-03-08", 3600)).toISOString(), "2026-03-08T06:00:00.000Z", "one elapsed hour after the spring day's origin");
  assert.equal(new Date(serviceDayMs("2026-03-08", 10800)).toISOString(), "2026-03-08T08:00:00.000Z", "03:00 CDT after the transition, not 09:00 UTC");
  assert.equal(new Date(serviceDayMs("2026-03-08", 90000)).toISOString(), "2026-03-09T06:00:00.000Z", "a 25:00 trip converts on the next civil day (01:00 CDT)");
  /* 2026-11-01: clocks fall back at 02:00 CDT; the origin is 06:00 UTC, so
     a 01:30 elapsed time lands at 07:30 UTC, the second 01:30 (CST). */
  assert.equal(new Date(serviceDayMs("2026-11-01", 3600)).toISOString(), "2026-11-01T07:00:00.000Z", "one elapsed hour after the fall day's origin");
  assert.equal(new Date(serviceDayMs("2026-11-01", 5400)).toISOString(), "2026-11-01T07:30:00.000Z", "01:30 elapsed is the second occurrence, not an hour early");
  assert.equal(new Date(serviceDayMs("2026-11-01", 10800)).toISOString(), "2026-11-01T09:00:00.000Z", "03:00 CST after the transition, not 08:00 UTC");
  assert.equal(new Date(serviceDayMs("2026-11-01", 90000)).toISOString(), "2026-11-02T07:00:00.000Z", "a 25:00 time stays elapsed on the same service day");
  /* An ordinary day is unchanged. */
  assert.equal(new Date(serviceDayMs("2026-11-23", 28800)).toISOString(), "2026-11-23T14:00:00.000Z");
});

test("Q-3282: a departure after the spring transition is placed by the wall clock in the merge", () => {
  const dst = scheduleIndex({
    ...SCHEDULE,
    services: [{ start: "2026-03-01", end: "2026-03-31", days: [1, 1, 1, 1, 1, 1, 1] }],
    exceptions: {},
    trips: [{ id: "TD", pattern: 0, service: 0, start: 10800 }],
  });
  const now = Date.parse("2026-03-08T07:30:00Z"); /* 01:30 CST on the transition morning */
  const deps = mergedDepartures(dst, [0], { now }).get(0);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].time, "2026-03-08T08:00:00.000Z", "the 03:00 wall-clock departure is 08:00 UTC (CDT), not 09:00 UTC");
});

test("Q-3297: a tomorrow-service-day departure inside the window is considered before that day begins", () => {
  const tueOnly = scheduleIndex({
    ...SCHEDULE,
    services: [{ start: "2026-11-01", end: "2026-12-31", days: [0, 1, 0, 0, 0, 0, 0] }],
    exceptions: {},
    trips: [{ id: "TN", pattern: 0, service: 0, start: 1800 }],
  });
  const deps = mergedDepartures(tueOnly, [0], { now: at(MON, 22, 30) }).get(0);
  assert.equal(deps.length, 1, "Tuesday's 00:30 departure is inside Monday evening's 3-hour window");
  assert.equal(deps[0].time, new Date(at(chicagoMidnightMs("2026-11-24"), 0, 30)).toISOString());
});

test("Q-3297: sequence-less updates at a repeated stop pair with the visits in order", () => {
  const loop = scheduleIndex({
    ...SCHEDULE,
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1, 0], offsets: [0, 300, 600] }],
    trips: [{ id: "TL2", pattern: 0, service: 0, start: 28800 }],
  });
  const rt = { tripUpdates: [{ tripId: "TL2", stops: [
    { stopId: "100", departureDelay: 60, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 },
    { stopId: "100", departureDelay: 600, arrivalDelay: null, departureTime: null, arrivalTime: null, relationship: 0 },
  ] }] };
  const deps = mergedDepartures(loop, [0], { now: at(MON, 7, 30), rt }).get(0);
  assert.equal(deps.length, 2);
  assert.equal(deps.find((d) => d.scheduled === new Date(at(MON, 8)).toISOString()).delaySec, 60, "the first visit takes the first update");
  assert.equal(deps.find((d) => d.scheduled === new Date(at(MON, 8, 10)).toISOString()).delaySec, 600, "the second visit takes the second update, not the first visit's");
});

test("Q-3297: the timetable is not lapsed during the final service day's overnight tail", async () => {
  useContent({ transit: { schedule: { ...SCHEDULE, downloaded: "2026-11-16" } } });
  forgetRt();
  const tailNow = at(chicagoMidnightMs("2027-01-01"), 0, 30); /* 00:30 on the morning after the last service day */
  assert.equal(timetableLapsed(SCHEDULE, tailNow), false, "the 25:00 trip of 31 Dec is still to run at 00:30");
  const r = await transitDepartures(new URLSearchParams("stops=100"), { fetchImpl: feedFetch({}), now: tailNow });
  assert.equal(r.lapsed, false);
  assert.equal(r.stops["100"].length, 1, "the overnight departure itself is still served");
  assert.equal(r.stops["100"][0].trip, "T2");
  const afterTail = at(chicagoMidnightMs("2027-01-01"), 7, 30);
  assert.equal(timetableLapsed(SCHEDULE, afterTail), true, "once the last trip's time has passed, the timetable has lapsed");
});
