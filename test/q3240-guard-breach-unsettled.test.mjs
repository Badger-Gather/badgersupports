import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useDbAwakeGuard, guardEpisode, DB_AWAKE_GUARD } from "../netlify/lib/db-awake-guard.mjs";
import { useCallerLog } from "../netlify/lib/caller-log.mjs";

function neverSettleStore(doc) {
  const m = new Map([["guard/netlify-outbox", structuredClone(doc)]]);
  const etags = new Map([["guard/netlify-outbox", "etag-1"]]);
  return {
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async getWithMetadata(key) { return m.has(key) ? { data: structuredClone(m.get(key)), etag: etags.get(key), metadata: {} } : null; },
    async setJSON() { return { modified: false }; },
    async list() { return { blobs: [] }; },
    async delete() {},
  };
}
const T0 = Date.parse("2026-12-13T12:00:00Z");
let alerts = [];
afterEach(() => { useDbAwakeGuard(); useCallerLog(); alerts = []; });

test("Q-3240: a breaching caller whose breach write never settles is refused, not allowed", async () => {
  const doc = { episodes: Array.from({ length: DB_AWAKE_GUARD.maxEpisodesPerHour }, (_, i) => T0 - (DB_AWAKE_GUARD.maxEpisodesPerHour - i) * 6 * 60 * 1000), lastCallAt: T0 - 6 * 60 * 1000, breaches: 0, lastBreachAt: null };
  const store = neverSettleStore(doc);
  useDbAwakeGuard({ store, now: () => T0, alert: a => { alerts.push(a); } });
  useCallerLog({ store, now: () => T0 });
  const r = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick", now: T0 });
  assert.equal(r.allowed, false);
  assert.equal(r.guarded, true);
  assert.equal(r.episodes, DB_AWAKE_GUARD.maxEpisodesPerHour);
  assert.ok(r.breaches >= 1);
});

test("Q-3240: ordinary contention for a non-breaching caller still allows unchecked", async () => {
  const doc = { episodes: [], lastCallAt: null, breaches: 0, lastBreachAt: null };
  const store = neverSettleStore(doc);
  useDbAwakeGuard({ store, now: () => T0, alert: a => { alerts.push(a); } });
  useCallerLog({ store, now: () => T0 });
  const old = console.error; console.error = () => {};
  try {
    const r = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick", now: T0 });
    assert.equal(r.allowed, true);
  } finally { console.error = old; }
});
