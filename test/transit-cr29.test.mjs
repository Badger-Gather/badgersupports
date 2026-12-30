/* The transit fixes of the final review round: alert active periods, the
 * service-day origin, stop-update pairing and delay propagation in the live
 * merge, BOM and quoted-field handling in the GTFS builder, and the bus
 * page's superseded-work guards. Each case pins one rule. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { decodeFeed } from "../netlify/lib/gtfsrt.mjs";
import { scheduleIndex, mergedDepartures, alertsFor, chicagoMidnightMs } from "../netlify/lib/transit-live.mjs";
import { parseCsv, buildTransitData } from "../ops/transit.mjs";

const SCHEDULE = {
  feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
  stops: ["100", "200", "300"],
  routes: [{ id: "80", name: "80", long: "Campus Bus", color: "2272B5", text: "FFFFFF" }],
  headsigns: ["Memorial Union"],
  patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1, 2], offsets: [0, 300, 600] }],
  shapes: [],
  services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 0, 0] }],
  exceptions: {},
  trips: [{ id: "T1", pattern: 0, service: 0, start: 28800 }],
};
const index = scheduleIndex(SCHEDULE);
const MON = chicagoMidnightMs("2026-11-23");
const at = (h, m = 0) => MON + (h * 3600 + m * 60) * 1000;
const stu = (over) => ({ stopId: null, seq: null, arrivalDelay: null, arrivalTime: null, departureDelay: null, departureTime: null, relationship: 0, ...over });

/* — alert active periods — */

const varint = (v) => { const out = []; let n = BigInt(v); do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
const lenField = (num, payload) => Buffer.concat([varint((num << 3) | 2), varint(payload.length), payload]);
const varField = (num, v) => Buffer.concat([varint(num << 3), varint(v)]);
const strField = (num, s) => lenField(num, Buffer.from(s, "utf8"));

test("the decoder keeps an alert's active periods", () => {
  const range = Buffer.concat([varField(1, 1_700_000_000), varField(2, 1_700_003_600)]);
  const openRange = Buffer.concat([varField(1, 1_700_000_000)]);
  const selector = strField(2, "80");
  const translation = Buffer.concat([strField(1, "Detour"), strField(2, "en")]);
  const translated = lenField(1, translation);
  const alert = Buffer.concat([lenField(1, range), lenField(1, openRange), lenField(5, selector), lenField(9, translated)]);
  const entity = Buffer.concat([strField(1, "a1"), lenField(5, alert)]);
  const feed = Buffer.concat([lenField(1, strField(1, "2.0")), lenField(2, entity)]);
  const d = decodeFeed(feed);
  assert.equal(d.alerts.length, 1);
  assert.deepEqual(d.alerts[0].periods, [{ start: 1_700_000_000, end: 1_700_003_600 }, { start: 1_700_000_000, end: null }]);
  assert.deepEqual(d.alerts[0].routes, ["80"]);
  assert.equal(d.alerts[0].header, "Detour");
});

test("alertsFor keeps only alerts active at the request time; period-less alerts are unrestricted", () => {
  const now = 1_700_001_000_000;
  const alerts = [
    { header: "current", routes: [], stops: [], periods: [{ start: 1_700_000_000, end: 1_700_003_600 }] },
    { header: "expired", routes: [], stops: [], periods: [{ start: 1_600_000_000, end: 1_600_003_600 }] },
    { header: "future", routes: [], stops: [], periods: [{ start: 1_800_000_000, end: null }] },
    { header: "open-ended", routes: [], stops: [], periods: [{ start: null, end: 1_700_003_600 }] },
    { header: "no periods", routes: [], stops: [] },
  ];
  const kept = alertsFor(alerts, { now }).map((a) => a.header);
  assert.deepEqual(kept, ["current", "open-ended", "no periods"]);
  assert.equal(alertsFor(alerts, {}).length, 5, "with no request time, no alert is filtered by time");
});

/* — stop-update pairing and propagation — */

test("a stop update paired with one visit is never reused for the second visit to that stop", () => {
  const loop = scheduleIndex({
    ...SCHEDULE,
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1, 0], offsets: [0, 300, 600] }],
    trips: [{ id: "TL", pattern: 0, service: 0, start: 28800 }],
  });
  const rt = { tripUpdates: [{ tripId: "TL", stops: [stu({ stopId: "100", relationship: 1 })] }] };
  const deps = mergedDepartures(loop, [0], { now: at(7, 30), rt }).get(0);
  assert.equal(deps.length, 2, "both visits to the stop are departures");
  const first = deps.find((d) => d.scheduled === new Date(at(8)).toISOString());
  const second = deps.find((d) => d.scheduled === new Date(at(8, 10)).toISOString());
  assert.equal(first.cancelled, true, "the first visit takes the skipped-stop update");
  assert.equal(second.cancelled, false, "the second visit is unmatched, not clamped onto the same update");
  assert.equal(second.live, false);
  assert.equal(second.time, second.scheduled);
});

test("a stop update's delay propagates to downstream stops until a later update changes it", () => {
  const rt = { tripUpdates: [{ tripId: "T1", stops: [stu({ stopId: "100", departureDelay: 300 }), stu({ stopId: "300", departureDelay: 900 })] }] };
  const out = mergedDepartures(index, [0, 1, 2], { now: at(7, 30), rt });
  assert.equal(out.get(0)[0].delaySec, 300);
  assert.equal(out.get(1)[0].delaySec, 300, "the middle stop carries the preceding stop's delay");
  assert.equal(out.get(1)[0].live, true);
  assert.equal(out.get(2)[0].delaySec, 900, "the later update replaces the carried delay");
});

test("a NO_DATA stop update keeps the scheduled time, is not live, and ends delay propagation there", () => {
  const rt = { tripUpdates: [{ tripId: "T1", delay: 600, stops: [stu({ stopId: "100", relationship: 2 }), stu({ stopId: "300", departureDelay: 120 })] }] };
  const out = mergedDepartures(index, [0, 1, 2], { now: at(7, 30), rt });
  const first = out.get(0)[0];
  assert.equal(first.live, false, "NO_DATA is not live even with a trip delay standing");
  assert.equal(first.delaySec, null);
  assert.equal(first.time, first.scheduled);
  const middle = out.get(1)[0];
  assert.equal(middle.live, false, "propagation ended at the NO_DATA stop, so the next stop stands on schedule");
  assert.equal(middle.delaySec, null);
  assert.equal(middle.time, middle.scheduled);
  assert.equal(out.get(2)[0].delaySec, 120, "a later stop update speaks for its own stop again");
  assert.equal(out.get(2)[0].live, true);
});

/* — the GTFS builder: BOM and quoted stop_times — */

test("parseCsv strips a leading byte order mark from the first header", () => {
  const rows = parseCsv("\uFEFFstop_id,stop_name\nx,Alpha");
  assert.deepEqual(rows, [{ stop_id: "x", stop_name: "Alpha" }]);
});

const stopsTxt = [
  "stop_id,stop_code,stop_name,stop_lat,stop_lon",
  "a1,0001,Alpha West,43.0700,-89.4100",
  "a2,0002,Alpha Mid,43.0750,-89.4050",
  "a3,0003,Alpha East,43.0752,-89.4000",
].join("\n");
const routesTxt = ["route_id,route_short_name,route_long_name,route_color,route_text_color,route_sort_order", "RA,A,Alpha Line,FF0000,FFFFFF,1"].join("\n");
const tripsTxt = ["trip_id,route_id,service_id,trip_headsign,direction_id,shape_id", "t1,RA,wd,ALPHA EAST,0,shp-a", "t2,RA,wd,ALPHA EAST,0,shp-a"].join("\n");
const stopTimesTxt = [
  "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
  "t1,08:00:00,08:00:00,a1,1", "t1,08:05:00,08:05:00,a2,2", "t1,08:09:00,08:09:00,a3,3",
  "t2,09:00:00,09:00:00,a1,1", "t2,09:05:00,09:05:00,a2,2", "t2,09:09:00,09:09:00,a3,3",
].join("\n");
const shapesTxt = ["shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence", "shp-a,43.0700,-89.4100,1", "shp-a,43.0752,-89.4000,2"].join("\n");
const calendarTxt = ["service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date", "wd,1,1,1,1,1,0,0,20260101,20261231"].join("\n");
const calendarDatesTxt = ["service_id,date,exception_type"].join("\n");
const feedInfoTxt = ["feed_publisher_name,feed_version,feed_start_date,feed_end_date", "Metro,FIX,20260101,20261231"].join("\n");
const baseInput = { stopsTxt, routesTxt, tripsTxt, stopTimesTxt, shapesTxt, calendarTxt, calendarDatesTxt, feedInfoTxt, panels: [] };

test("fully quoted stop_times rows build the same timetable as unquoted rows", () => {
  const quoted = stopTimesTxt.split("\n").map((line) => line.split(",").map((c) => `"${c}"`).join(",")).join("\n");
  const plain = buildTransitData(baseInput);
  const fromQuoted = buildTransitData({ ...baseInput, stopTimesTxt: quoted });
  assert.deepEqual(fromQuoted.schedule.patterns, plain.schedule.patterns);
  assert.deepEqual(fromQuoted.schedule.trips, plain.schedule.trips);
});

test("BOM-prefixed GTFS files build the same timetable", () => {
  const plain = buildTransitData(baseInput);
  const bom = buildTransitData({ ...baseInput, stopsTxt: `\uFEFF${stopsTxt}`, stopTimesTxt: `\uFEFF${stopTimesTxt}` });
  assert.deepEqual(bom.schedule.patterns, plain.schedule.patterns);
  assert.deepEqual(bom.schedule.trips, plain.schedule.trips);
  assert.deepEqual(bom.client.stops, plain.client.stops);
});

/* — the bus page's superseded-work guards — */

const busSrc = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");

test("the skeleton timer checks its submission is still current before drawing", () => {
  const arm = busSrc.slice(busSrc.indexOf("function armSkeleton"), busSrc.indexOf("function endLoad"));
  assert.match(arm, /if \(!submitSeq\.isCurrent\(token\)\) return;/, "the timer callback checks ownership before appending cards");
  assert.ok(arm.indexOf("submitSeq.isCurrent(token)") < arm.indexOf("addrResults.append(card)"), "the check stands before any card is appended");
  assert.match(busSrc, /armSkeleton\(run, inputs, mySeq\);/, "the submit handler arms the skeleton with its own token");
});

test("an address refresh completion is ignored when its state was replaced", () => {
  const load = busSrc.slice(busSrc.indexOf("async function loadAddressDeps"), busSrc.indexOf("form.addEventListener"));
  assert.match(load, /const mine = addrState;/, "the state is captured at the start");
  assert.equal((load.match(/if \(addrState !== mine\) return "addr-superseded";/g) || []).length, 2, "both the success and failure completions check for replacement");
});

test("route and variant changes clear the previous route's alerts", () => {
  assert.equal((busSrc.match(/renderAlerts\(\[\], routeAlerts\)/g) || []).length, 3, "route and variant changes and a stop selection clear the alerts box alongside the held departures");
});

test("vehicle reads are keyed by route, so a new route starts its own read", () => {
  const load = busSrc.slice(busSrc.indexOf("function loadBuses"), busSrc.indexOf("async function readBuses"));
  assert.match(busSrc, /const busesInFlight = new Map\(\);/, "the in-flight reads are held per route");
  assert.match(load, /busesInFlight\.has\(routeName\)/, "the read is looked up by the current route");
  assert.match(load, /return busesInFlight\.get\(routeName\);/, "and the current route's own read is returned");
});
