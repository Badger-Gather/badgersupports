/* Q-1489 (PR #14 T14-MF11, T14-41–T14-44): the realtime/GTFS merge faults.
 * A route's GTFS id need not equal its name, and the merge must speak both
 * spellings everywhere it filters (departures, vehicles, alerts); a stop
 * update carrying only stop_id (or only stop_sequence) is valid GTFS-RT and
 * must survive decoding; a delay past the 45-minute behind window moves a
 * departure into the future instead of removing it; a dated service addition
 * past the feed end extends the timetable's last day; and a geocoder failure
 * answers the documented 502, not a generic 500. Feeds are hand-encoded
 * protobuf; the Census service is stubbed; nothing leaves the machine. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { decodeFeed } from "../netlify/lib/gtfsrt.mjs";
import {
  scheduleIndex, mergedDepartures, transitDepartures, transitVehicles,
  timetableEnd, chicagoMidnightMs, forgetRt,
} from "../netlify/lib/transit-live.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { freshServer } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";

/* A tiny protobuf encoder, just enough to build the feeds these cases need. */
const vi = (v) => { let x = BigInt(v); const b = []; do { let c = Number(x & 0x7fn); x >>= 7n; if (x) c |= 0x80; b.push(c); } while (x); return Buffer.from(b); };
const tag = (n, wt) => vi((BigInt(n) << 3n) | BigInt(wt));
const fldV = (n, v) => Buffer.concat([tag(n, 0), vi(v)]);
const fldS = (n, s) => { const b = Buffer.from(s, "utf8"); return Buffer.concat([tag(n, 2), vi(b.length), b]); };
const fldB = (n, b) => Buffer.concat([tag(n, 2), vi(b.length), b]);
const fldF = (n, f) => { const b = Buffer.alloc(4); b.writeFloatLE(f); return Buffer.concat([tag(n, 5), b]); };
const msg = (...parts) => Buffer.concat(parts);
const feed = (...entities) => msg(fldB(1, msg(fldS(1, "2.0"))), ...entities.map((e) => fldB(2, e)));
const feedFetch = (bodies) => async (url) => {
  const b = bodies[url];
  if (!b) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
};

/* One route whose GTFS id (R80) differs from its name (80), and a dated
 * service addition (2027-01-02) past both the feed end and the service end. */
const SCHEDULE = {
  feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
  stops: ["100", "200"],
  routes: [{ id: "R80", name: "80", long: "Campus Bus", color: "2272B5", text: "FFFFFF" }],
  headsigns: ["Memorial Union"],
  patterns: [{ route: "R80", dir: 0, headsign: 0, shape: 0, stops: [0, 1], offsets: [0, 300] }],
  shapes: [],
  services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 0, 0] }],
  exceptions: { "2027-01-02": [[0, 1]] },
  trips: [{ id: "T1", pattern: 0, service: 0, start: 28800 }],
};
const index = scheduleIndex(SCHEDULE);
const MON = chicagoMidnightMs("2026-11-23"); // a Monday
const at = (dayMs, h, m = 0) => dayMs + (h * 3600 + m * 60) * 1000;

test("T14-41: a stop update with only stop_id, and one with only stop_sequence, both survive decoding", () => {
  const stuIdOnly = msg(fldS(4, "100"), fldV(5, 1)); // stop_id + SKIPPED, no sequence
  const tu1 = msg(fldB(1, msg(fldS(1, "T1"))), fldB(2, stuIdOnly));
  const out1 = decodeFeed(feed(msg(fldS(1, "e1"), fldB(3, tu1))));
  assert.equal(out1.tripUpdates[0].stops.length, 1);
  assert.equal(out1.tripUpdates[0].stops[0].stopId, "100");
  assert.equal(out1.tripUpdates[0].stops[0].relationship, 1, "the SKIPPED mark rides along, so the departure can show as cancelled");

  const stuSeqOnly = msg(fldV(1, 3), fldB(2, msg(fldV(1, 60)))); // sequence + arrival delay, no stop_id
  const tu2 = msg(fldB(1, msg(fldS(1, "T1"))), fldB(3, stuSeqOnly));
  const out2 = decodeFeed(feed(msg(fldS(1, "e2"), fldB(3, tu2))));
  assert.equal(out2.tripUpdates[0].stops.length, 1);
  assert.equal(out2.tripUpdates[0].stops[0].seq, 3);
  assert.equal(out2.tripUpdates[0].stops[0].arrivalDelay, 60);
});

test("T14-MF11: departures filter by the route's GTFS id as well as its name", () => {
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), routeName: "R80" }).get(0).length, 1);
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), routeName: "80" }).get(0).length, 1);
  assert.equal(mergedDepartures(index, [0], { now: at(MON, 7, 30), routeName: "ZZ" }).get(0).length, 0, "an unknown route still matches nothing");
});

test("T14-MF11: vehicles asked for by route name are found under the feed's GTFS route id", async () => {
  useContent({ transit: { schedule: SCHEDULE } });
  const vehFeed = feed(msg(fldS(1, "v1"), fldB(4, msg(
    fldB(1, msg(fldS(1, "T9"), fldS(5, "R80"))),
    fldB(2, msg(fldF(1, 43.07), fldF(2, -89.4))),
  ))));
  forgetRt();
  const byName = await transitVehicles(new URLSearchParams("route=80"), { fetchImpl: feedFetch({ "https://metromap.cityofmadison.com/gtfsrt/vehicles": vehFeed }) });
  assert.equal(byName.vehicles.length, 1);
  assert.equal(byName.vehicles[0].route, "R80");
  forgetRt();
  const byId = await transitVehicles(new URLSearchParams("route=R80"), { fetchImpl: feedFetch({ "https://metromap.cityofmadison.com/gtfsrt/vehicles": vehFeed }) });
  assert.equal(byId.vehicles.length, 1, "asking by GTFS id works too");
});

test("T14-MF11: an alert naming the GTFS route id rides with departures asked for by name", async () => {
  useContent({ transit: { schedule: SCHEDULE } });
  const alertFeed = feed(msg(fldS(1, "a1"), fldB(5, msg(
    fldB(5, msg(fldS(2, "R80"))),
    fldB(10, msg(fldB(1, msg(fldS(1, "Detour"))))),
  ))));
  forgetRt();
  const r = await transitDepartures(new URLSearchParams("stops=100&route=80"), {
    fetchImpl: feedFetch({
      "https://metromap.cityofmadison.com/gtfsrt/trips": feed(),
      "https://metromap.cityofmadison.com/gtfsrt/alerts": alertFeed,
    }),
    now: at(MON, 7, 30),
  });
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].header, "Detour");
});

test("T14-43: a departure more than 45 minutes late is moved by its delay, not removed", () => {
  const rt = { tripUpdates: [{ tripId: "T1", delay: 7200, stops: [] }] };
  const deps = mergedDepartures(index, [0], { now: at(MON, 9, 0), rt }).get(0);
  assert.equal(deps.length, 1, "the 08:00 bus, two hours late, is still upcoming at 09:00");
  assert.equal(deps[0].time, new Date(at(MON, 10)).toISOString());
  assert.equal(deps[0].live, true);
  assert.equal(deps[0].delaySec, 7200);
  const silent = mergedDepartures(index, [0], { now: at(MON, 9, 0) }).get(0);
  assert.equal(silent.length, 0, "with no prediction the same scheduled time is still outside the window");
});

test("T14-44: a dated service addition past the feed end extends the timetable's last day", async () => {
  assert.equal(timetableEnd(SCHEDULE), "2027-01-02");
  useContent({ transit: { schedule: SCHEDULE } });
  forgetRt();
  const r = await transitDepartures(new URLSearchParams("stops=100"), { fetchImpl: feedFetch({}), now: at(chicagoMidnightMs("2027-01-02"), 7, 30) });
  assert.equal(r.feedEnd, "2027-01-02");
  assert.equal(r.lapsed, false, "on the added-service day the timetable has not lapsed");
  assert.equal(r.stops["100"].length, 1, "and the added service's departure is served");
});

test("T14-42: a geocoder failure answers 502, not the generic 500", async () => {
  await freshServer();
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network down"); };
  try {
    const r = await handle(new Request("http://site.test/api/geocode?q=500+State+St", { headers: { accept: "application/json" } }), { ip: "198.51.100.21" });
    assert.equal(r.status, 502);
    assert.equal((await r.json()).error, "geocode.unavailable");
  } finally {
    globalThis.fetch = real;
  }
  globalThis.fetch = async () => new Response("nope", { status: 503 });
  try {
    const r = await handle(new Request("http://site.test/api/geocode?q=500+State+St", { headers: { accept: "application/json" } }), { ip: "198.51.100.22" });
    assert.equal(r.status, 502, "a non-ok Census answer is a 502 too");
  } finally {
    globalThis.fetch = real;
  }
});
