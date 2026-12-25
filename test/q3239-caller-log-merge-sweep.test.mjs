import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { useCallerLog, recordCaller, callerRows, tokenFingerprint } from "../netlify/lib/caller-log.mjs";

function conditionalStore() {
  const m = new Map(); const etags = new Map(); let seq = 0;
  return {
    dump: () => m,
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async getWithMetadata(key) { const v = m.has(key) ? structuredClone(m.get(key)) : null; return v === null ? null : { data: v, etag: etags.get(key) }; },
    async setJSON(key, value, opts = {}) {
      if (opts.onlyIfNew && etags.has(key)) return { modified: false };
      if (opts.onlyIfMatch && etags.get(key) !== opts.onlyIfMatch) return { modified: false };
      etags.set(key, `etag-${++seq}`); m.set(key, structuredClone(value)); return { modified: true };
    },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) }; },
    async delete(key) { m.delete(key); etags.delete(key); },
  };
}
let clock = Date.parse("2026-12-11T12:00:00Z");
afterEach(() => useCallerLog());

test("Q-3239 (1): flush merge keeps the side with the later lastAt for descriptive fields", async () => {
  clock = Date.parse("2026-12-11T12:00:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  const doc = { hour: "2026-12-11T12", callers: { "caller-a|health": { callerId: "caller-a", action: "health", known: false, verified: true, expectedCadenceMinutes: null, tokenFingerprint: "newerfp12345", userAgent: "newer-agent", count: 5, firstAt: "2026-12-11T12:20:00.000Z", lastAt: "2026-12-11T12:30:00.000Z" } } };
  await store.setJSON("caller/2026-12-11T12", doc);
  await recordCaller({ action: "health", callerId: "caller-a", token: "older-token", userAgent: "older-agent" });
  const stored = store.dump().get("caller/2026-12-11T12").callers["caller-a|health"];
  assert.equal(stored.count, 6);
  assert.equal(stored.firstAt, "2026-12-11T12:00:00.000Z", "firstAt is the earlier of the two");
  assert.equal(stored.lastAt, "2026-12-11T12:30:00.000Z", "the later lastAt stands");
  assert.equal(stored.tokenFingerprint, "newerfp12345");
  assert.equal(stored.userAgent, "newer-agent");
  assert.notEqual(stored.tokenFingerprint, tokenFingerprint("older-token"));
});

test("Q-3239 (2): the hour-turn sweep runs before the buffer-cap return", async () => {
  clock = Date.parse("2026-12-11T12:00:00Z");
  const store = conditionalStore();
  useCallerLog({ store, now: () => clock });
  for (let i = 0; i < 500; i++) {
    await recordCaller({ action: "health", callerId: `verified-${i}`, token: "", userAgent: "" });
  }
  clock = Date.parse("2026-12-11T13:00:00Z");
  await recordCaller({ action: "new-action", callerId: "cap-hit-caller", token: "", userAgent: "" });
  await recordCaller({ action: "new-action", callerId: "after-sweep-caller", token: "", userAgent: "" });
  const rows = await callerRows();
  assert.ok(rows.find(r => r.callerId === "after-sweep-caller" && r.action === "new-action"), "after the cap-hit sweep freed stale slots, the next new-hour call is recorded");
});
