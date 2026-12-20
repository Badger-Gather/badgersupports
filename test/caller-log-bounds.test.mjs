/* Caller log bounds (Q-1482; PR #14 T14-9, T14-13, T14-14, T14-15 + DS-01): concurrent
 * flushes cannot lose records, hour-doc overflow aggregates under a neutral unknown
 * entry, pending counts flush when the hour turns, and unverified caller labels are
 * bounded — individually kept only up to a small number per action and hour, with a
 * hard cap on the in-memory buffer. The store models Netlify Blobs: an etag on read
 * and a conditional write. Fictional callers only. */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useCallerLog, recordCaller, callerRows } from "../netlify/lib/caller-log.mjs";

function conditionalStore(barrier) {
  const m = new Map();
  const etags = new Map();
  let seq = 0;
  let writes = 0;
  return {
    get writes() { return writes; },
    keys: () => [...m.keys()],
    dump: () => m,
    async get(key) {
      const v = m.has(key) ? structuredClone(m.get(key)) : null;
      if (barrier) await barrier();
      return v;
    },
    async getWithMetadata(key) {
      const v = m.has(key) ? structuredClone(m.get(key)) : null;
      if (barrier) await barrier();
      return v === null ? null : { data: v, etag: etags.get(key) };
    },
    async setJSON(key, value, opts = {}) {
      if (opts.onlyIfNew && etags.has(key)) return { modified: false };
      if (opts.onlyIfMatch && etags.get(key) !== opts.onlyIfMatch) return { modified: false };
      writes++;
      etags.set(key, `etag-${++seq}`);
      m.set(key, structuredClone(value));
      return { modified: true };
    },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(key) { m.delete(key); etags.delete(key); },
  };
}

let clock = Date.parse("2026-12-11T12:00:00Z");
afterEach(() => useCallerLog());

test("T14-13: two instances flushing different callers into the same hour lose neither", async () => {
  let release;
  let arrived = 0;
  const gate = new Promise((r) => (release = r));
  const barrier = async () => { arrived++; if (arrived === 2) release(); await gate; };
  const store = conditionalStore(barrier);
  useCallerLog({ store, now: () => clock });
  await Promise.all([
    recordCaller({ action: "health", callerId: "caller-a", token: "", userAgent: "", verified: false }),
    recordCaller({ action: "health", callerId: "caller-b", token: "", userAgent: "", verified: false }),
  ]);
  const rows = await callerRows();
  assert.deepEqual(rows.map((r) => r.callerId).sort(), ["caller-a", "caller-b"]);
  assert.ok(rows.every((r) => r.count === 1));
});

test("T14-14: overflow past the hour cap aggregates under unknown, not the latest caller", async () => {
  clock = Date.parse("2026-12-11T12:00:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  const doc = { hour: "2026-12-11T12", callers: {} };
  for (let i = 0; i < 200; i++) doc.callers[`seed-${i}|health`] = { callerId: `seed-${i}`, action: "health", count: 1, firstAt: "2026-12-11T12:00:00.000Z", lastAt: "2026-12-11T12:00:00.000Z" };
  await store.setJSON("caller/2026-12-11T12", doc);
  await recordCaller({ action: "health", callerId: "latest-caller", token: "fictional-token", userAgent: "ua", verified: false });
  await recordCaller({ action: "health", callerId: "later-caller", token: "fictional-token-2", userAgent: "ua2", verified: false });
  const stored = store.dump().get("caller/2026-12-11T12");
  const agg = stored.callers["unknown|health"];
  assert.ok(agg, "the overflow lands in the shared unknown entry");
  assert.equal(agg.callerId, "unknown");
  assert.equal(agg.tokenFingerprint, "", "no caller fingerprint is kept on the aggregate");
  assert.equal(agg.userAgent, "");
  assert.equal(agg.count, 2, "both overflowed calls are counted once each");
  assert.equal(stored.callers["latest-caller|health"], undefined);
  assert.equal(stored.callers["later-caller|health"], undefined);
});

test("T14-15: pending counts from the previous hour flush on the first call of the next", async () => {
  clock = Date.parse("2026-12-11T12:59:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  clock += 30_000;
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  clock = Date.parse("2026-12-11T13:00:30Z");
  await recordCaller({ action: "health", callerId: "someone", token: "", userAgent: "", verified: false });
  const doc = store.dump().get("caller/2026-12-11T12");
  assert.equal(doc.callers["netlify-outbox|outbox.tick"].count, 2, "the stranded count landed in its own hour");
});

test("T14-9 + DS-01: unverified labels are bounded per action and hour and aggregate past the bound", async () => {
  clock = Date.parse("2026-12-11T12:00:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  for (let i = 0; i < 100; i++) {
    await recordCaller({ action: "health", callerId: `invented-${i}`, token: `tok-${i}`, userAgent: "", verified: false });
    clock += 100;
  }
  clock += 61_000;
  await recordCaller({ action: "health", callerId: "invented-999", token: "tok-999", userAgent: "", verified: false });
  const rows = await callerRows();
  const individual = rows.filter((r) => r.callerId.startsWith("invented-"));
  const bucket = rows.find((r) => r.callerId === "unknown" && r.action === "health");
  assert.equal(individual.length, 32, "only the first few distinct unverified labels are kept individually");
  assert.ok(bucket, "the rest aggregate into the unknown bucket");
  assert.equal(bucket.count, 69, "the 68 folded calls plus the final folded call, counted once each");
  assert.equal(bucket.tokenFingerprint, "");
  const total = rows.reduce((n, r) => n + (r.count || 0), 0);
  assert.equal(total, 101, "every call is counted exactly once");
  assert.ok(store.writes <= 40, `one Blobs write per invented label would be 100; saw ${store.writes}`);
});

test("DS-01: the buffer hard cap folds a new caller into the unknown bucket instead of growing", async () => {
  clock = Date.parse("2026-12-11T12:00:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  await recordCaller({ action: "health", callerId: "", token: "", userAgent: "", verified: false }); // unknown bucket
  for (let i = 0; i < 499; i++) {
    await recordCaller({ action: `filler-${i}`, callerId: `verified-${i}`, token: "", userAgent: "" });
  }
  await recordCaller({ action: "health", callerId: "one-too-many", token: "fictional", userAgent: "ua" });
  clock += 61_000;
  await recordCaller({ action: "health", callerId: "", token: "", userAgent: "", verified: false }); // flush the bucket
  const rows = await callerRows();
  assert.equal(rows.find((r) => r.callerId === "one-too-many"), undefined, "the folded caller takes no slot of its own");
  const bucket = rows.find((r) => r.callerId === "unknown" && r.action === "health");
  assert.equal(bucket.count, 3, "bucket holds its own two calls plus the folded one");
  assert.equal(bucket.tokenFingerprint, "");
});
