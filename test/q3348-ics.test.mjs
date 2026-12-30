import test from "node:test";
import assert from "node:assert/strict";
import { rowsBetween } from "../src/render/events.mjs";
import { eventIcs } from "../src/render/ics.mjs";
const src = { places: {}, dated: [], recurring: [{ id: "weekly-1", program: "peer", title: "Peer Support Group", weekday: 4, start: "17:00", end: "18:00", from: "2026-10-01", until: "2026-12-31", skip: ["2026-10-22"], breaks: [{ from: "2026-11-23", until: "2026-11-29" }] }] };
test("Q-3348: the recurring calendar file excludes skipped dates and break sessions", () => {
  const [row] = rowsBetween(src, "2026-10-15", 7);
  assert.deepEqual(row.skip, ["2026-10-22"]);
  assert.deepEqual(row.breaks, [{ from: "2026-11-23", until: "2026-11-29" }]);
  const ics = eventIcs(row, { place: null, origin: "https://example.org", stamp: "20261020T000000Z" });
  // 2026-10-22 is a Thursday session at 17:00 Central (CDT, UTC-5); 2026-11-26 is the Thursday inside the break (CST, UTC-6, so 23:00Z).
  assert.match(ics, /EXDATE;TZID=America\/Chicago:20261022T170000,20261126T170000/);
});
test("Q-3348: a non-recurring file carries no EXDATE", () => {
  const row = { event: "ev1", title: "One Off", startsAt: "2026-11-02T23:00:00Z", endsAt: "2026-11-03T00:00:00Z", recurring: false };
  const ics = eventIcs(row, { place: null, origin: "https://example.org", stamp: "20261020T000000Z" });
  assert.doesNotMatch(ics, /EXDATE/);
});
