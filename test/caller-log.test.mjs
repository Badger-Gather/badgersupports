/* Caller identification (netlify/lib/caller-log.mjs; the owner, 11 December 2026): known and
 * unknown callers, aggregation per caller and hour bounding Blobs writes, thirty-day
 * retention, and no secret kept. An in-memory store and clock stand in for Netlify Blobs.
 * Fictional callers only. */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useCallerLog, recordCaller, callerRows, classify, cleanCallerId } from "../netlify/lib/caller-log.mjs";

function memoryStore() {
  const m = new Map();
  let writes = 0;
  return {
    get writes() { return writes; },
    keys: () => [...m.keys()],
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async setJSON(key, value) { writes++; m.set(key, structuredClone(value)); return { modified: true }; },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(key) { m.delete(key); },
  };
}

let clock = Date.parse("2026-12-11T12:00:00Z");
afterEach(() => useCallerLog());

test("a known caller is known with its expected cadence; a new script ID is flagged unknown", async () => {
  const store = memoryStore();
  useCallerLog({ store, now: () => clock });
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  await recordCaller({ action: "team-photo-refresh", callerId: "fictional-script-id-123", token: "connect-key-1", userAgent: "Google-Apps-Script" });
  const rows = await callerRows();
  const worker = rows.find((r) => r.callerId === "netlify-outbox");
  assert.equal(worker.known, true);
  assert.equal(worker.expectedCadenceMinutes, 15);
  const script = rows.find((r) => r.callerId === "fictional-script-id-123");
  assert.equal(script.known, false, "an unregistered script ID is flagged");
  assert.equal(script.expectedCadenceMinutes, null, "Connect refresh is event-driven, no cadence expected");
  assert.equal(script.userAgent, "Google-Apps-Script");
  assert.match(script.tokenFingerprint, /^[0-9a-f]{12}$/);
  assert.ok(!JSON.stringify(rows).includes("connect-key-1"), "no key id or secret is kept, only its fingerprint");
});

test("an unverified caller presenting a known name is still unknown", async () => {
  const store = memoryStore();
  useCallerLog({ store, now: () => clock });
  await recordCaller({ action: "team-photo-refresh", callerId: "connect", token: "x", userAgent: "", verified: false });
  const [row] = await callerRows();
  assert.equal(row.known, false);
  assert.equal(row.verified, false);
});

test("calls aggregate per caller and hour; a warm instance writes at most once a minute", async () => {
  const store = memoryStore();
  clock = Date.parse("2026-12-11T12:00:00Z");
  useCallerLog({ store, now: () => clock });
  for (let i = 0; i < 5; i++) {
    await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "k", userAgent: "" });
    clock += 10_000;
  }
  assert.equal(store.writes, 1, "five calls inside a minute cost one write");
  clock += 60_000;
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "k", userAgent: "" });
  assert.equal(store.writes, 2);
  const [row] = await callerRows();
  assert.equal(row.count, 6, "the buffered calls are all counted once flushed");
  assert.equal(store.keys().filter((k) => k.startsWith("caller/")).length, 1, "one document for the hour");
});

test("documents older than thirty days are deleted on flush", async () => {
  const store = memoryStore();
  clock = Date.parse("2026-12-11T12:00:00Z");
  useCallerLog({ store, now: () => clock });
  await store.setJSON("caller/2026-10-01T00", { hour: "2026-10-01T00", callers: {} });
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  assert.ok(!store.keys().includes("caller/2026-10-01T00"));
});

test("caller ids are validated and capped; junk is recorded as invalid, never raw", () => {
  assert.equal(cleanCallerId("abc-123_X.y:z"), "abc-123_X.y:z");
  assert.equal(cleanCallerId("bad id with spaces"), "invalid");
  assert.equal(cleanCallerId("a".repeat(200)), "invalid");
  assert.equal(cleanCallerId(""), "");
  assert.deepEqual(classify("connect", "team-photo-refresh"), { known: true, expectedCadenceMinutes: null });
  assert.equal(classify("connect", "outbox.tick").known, false, "a known caller doing another caller's work is flagged");
});

test("a Blobs failure never reaches the caller", async () => {
  const fail = async () => { throw new Error("fictional Blobs outage"); };
  useCallerLog({ store: { get: fail, setJSON: fail, list: fail, delete: fail }, now: () => clock });
  await recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
});

test("P19-14: two flushes of one slot at once count every call once", async () => {
  const inner = memoryStore();
  let release;
  const gate = new Promise((r) => { release = r; });
  let gated = true;
  const store = {
    ...inner,
    async setJSON(key, value) { if (gated) { gated = false; await gate; } return inner.setJSON(key, value); },
  };
  useCallerLog({ store, now: () => clock });
  const first = recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  const second = recordCaller({ action: "outbox.tick", callerId: "netlify-outbox", token: "", userAgent: "" });
  await new Promise((r) => setTimeout(r, 20));
  release();
  await Promise.all([first, second]);
  const rows = await callerRows();
  const row = rows.find((r) => r.callerId === "netlify-outbox");
  assert.equal(row.count, 2, "both calls are counted exactly once, though their flushes overlapped");
});
