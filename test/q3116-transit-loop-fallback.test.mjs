/* Q-3116: transit-live's stop-id fallback paired a trip update with a visit
 * by stop alone when the sequence match failed, with no check that the
 * update was recorded for a different visit. On a loop route (one stop at
 * sequences 10 and 30) a feed carrying only the sequence-30 update applied
 * it to the sequence-10 visit too. An update recorded for an explicitly
 * different visit is now never another visit's fallback; an update with no
 * sequence recorded still falls back by stop, as before. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleIndex, mergedDepartures, chicagoMidnightMs } from "../netlify/lib/transit-live.mjs";

const SCHEDULE = {
  feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
  stops: ["100", "200", "300"],
  routes: [{ id: "80", name: "80", long: "Campus Bus", color: "2272B5", text: "FFFFFF" }],
  headsigns: ["Memorial Union"],
  patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1, 0], offsets: [0, 300, 600], seqs: [10, 20, 30] }],
  shapes: [],
  services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 0, 0] }],
  exceptions: {},
  trips: [{ id: "TL", pattern: 0, service: 0, start: 28800 }],
};
const index = scheduleIndex(SCHEDULE);
const MON = chicagoMidnightMs("2026-11-23");
const at = (h, m = 0) => MON + (h * 3600 + m * 60) * 1000;
const stu = (over) => ({ stopId: null, seq: null, arrivalDelay: null, arrivalTime: null, departureDelay: null, departureTime: null, relationship: 0, ...over });
const visits = (rt) => {
  const deps = mergedDepartures(index, [0], { now: at(7, 30), rt }).get(0);
  assert.equal(deps.length, 2, "both visits to the loop stop are departures");
  return {
    first: deps.find((d) => d.scheduled === new Date(at(8)).toISOString()),
    second: deps.find((d) => d.scheduled === new Date(at(8, 10)).toISOString()),
  };
};

test("Q-3116: a sequence-30 update is not the sequence-10 visit's fallback on a loop route", () => {
  const rt = { tripUpdates: [{ tripId: "TL", stops: [stu({ stopId: "100", seq: 30, departureDelay: 900 })] }] };
  const { first, second } = visits(rt);
  assert.equal(first.delaySec, null, "the first visit takes no delay from the other visit's update");
  assert.equal(first.live, false, "the first visit is not live on another visit's prediction");
  assert.equal(first.time, first.scheduled, "the first visit keeps its scheduled time");
  assert.equal(second.delaySec, 900, "the second visit takes its own update by sequence");
  assert.equal(second.live, true);
});

test("Q-3116: a sequence-30 cancellation does not cancel the sequence-10 visit", () => {
  const rt = { tripUpdates: [{ tripId: "TL", stops: [stu({ stopId: "100", seq: 30, relationship: 1 })] }] };
  const { first, second } = visits(rt);
  assert.equal(first.cancelled, false, "the first visit is not cancelled by the other visit's update");
  assert.equal(second.cancelled, true, "the second visit is cancelled by its own update");
});

test("Q-3116: an update whose sequence names no visit of this trip still falls back by stop (Q-3025)", () => {
  const rt = { tripUpdates: [{ tripId: "TL", stops: [stu({ stopId: "200", seq: 99, departureDelay: 120 })] }] };
  const deps = mergedDepartures(index, [1], { now: at(7, 30), rt }).get(1);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].delaySec, 120, "sequence 99 is no visit of this trip, so the update lands on the stop it names, by stop id");
});

test("Q-3116: an update with no sequence recorded still falls back by stop, once", () => {
  const rt = { tripUpdates: [{ tripId: "TL", stops: [stu({ stopId: "100", departureDelay: 300 })] }] };
  const { first, second } = visits(rt);
  assert.equal(first.delaySec, 300, "the sequence-less update falls back to the first visit by stop, as before");
  assert.equal(second.delaySec, 300, "the carried delay reaches the second visit by propagation, not by reusing the update");
  assert.equal(second.live, true);
});
