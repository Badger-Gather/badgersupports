import test from "node:test";
import assert from "node:assert/strict";
import { alumniNow, forgetAlumni } from "../netlify/lib/alumni-history.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";

/* Q-1478 (T14-M22–M24): the alumni history read must validate before it stores or
   holds a record, share one in-flight Connect read between concurrent draws, and
   never record a failed store write as persisted. */

const record = (revision, personId, name) => ({
  schema: "bss.alumni-history/1", approved: true, revision, asOf: "2026-11-03",
  groups: [{ id: "g1", heading: "Founders", organization: "BSS", people: [{ id: personId, name, years: "2021-2023", titles: ["Peer Facilitator"] }] }],
});

let reply = null, down = false, calls = 0, delayMs = 0;
const cfg = {
  url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40),
  fetch: async () => { calls++; if (delayMs) await new Promise(r => setTimeout(r, delayMs)); if (down) throw new TypeError("fictional outage"); return { json: async () => ({ ok: true, ...structuredClone(reply) }) }; },
};
useConnect(cfg);
const oldError = console.error; console.error = () => {};
test.after(() => { console.error = oldError; useConnect(null); });

function expireHeldWindow() {
  const realNow = Date.now; let t = realNow(); Date.now = () => t; t += 6 * 60_000;
  return () => { Date.now = realNow; };
}

test("a failed store write is not recorded as persisted: a later read retries it, and the kept fallback is marked stale", async () => {
  const inner = memoryStore(); let failSet = false; let setCalls = 0;
  useStore({ get: k => inner.get(k), set: async (k, v) => { setCalls++; if (failSet) throw new Error("store down"); return inner.set(k, v); } });
  const a = record("m22-a", "p1", "River Example"), b = record("m22-b", "p2", "Casey Example");
  forgetAlumni(); reply = a; down = false;
  await alumniNow({ enabled: true });
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m22-a");
  reply = b; failSet = true; forgetAlumni();
  const served = await alumniNow({ enabled: true });
  assert.equal(served.value.revision, "m22-b", "the successful read is still served when its store write fails");
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m22-a", "the failed write left the older record in the store");
  failSet = false; const restore = expireHeldWindow(); const before = setCalls;
  try { await alumniNow({ enabled: true }); } finally { restore(); }
  assert.ok(setCalls > before, "the write was retried after the held window, not suppressed by the held copy");
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m22-b");
  down = true; forgetAlumni();
  const fallback = await alumniNow({ enabled: true });
  assert.equal(fallback.state, "ready");
  assert.equal(fallback.stale, true, "the kept copy served after a Connect failure is marked stale");
});

test("concurrent draws after expiry share one Connect read", async () => {
  useStore(memoryStore());
  forgetAlumni(); reply = record("m23-a", "p1", "River Example"); down = false; calls = 0; delayMs = 50;
  const [r1, r2] = await Promise.all([alumniNow({ enabled: true }), alumniNow({ enabled: true })]);
  delayMs = 0;
  assert.equal(calls, 1, "two concurrent draws started a single Connect read");
  assert.deepEqual(r1, r2);
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m23-a");
});

test("an invalid Connect reply is neither stored nor held, and never throws out of alumniNow", async () => {
  useStore(memoryStore());
  const good = record("m24-a", "p1", "River Example");
  forgetAlumni(); reply = good; down = false;
  await alumniNow({ enabled: true });
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m24-a");
  reply = { ...structuredClone(good), revision: "m24-bad", groups: [null] };
  forgetAlumni();
  const served = await alumniNow({ enabled: true });
  assert.equal(served.stale, true, "the invalid reply falls back to the kept copy, marked stale");
  assert.equal(served.value.revision, "m24-a");
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m24-a", "the invalid reply was not written to the store");
  const again = await alumniNow({ enabled: true });
  assert.equal(again.value.revision, "m24-a", "a later draw is not served — or thrown by — a held invalid record");
});

test("an invalid Connect reply with no kept copy reads as unavailable and stores nothing", async () => {
  useStore(memoryStore());
  forgetAlumni(); reply = { ...record("m24-b", "p1", "River Example"), groups: [null] }; down = false;
  const served = await alumniNow({ enabled: true });
  assert.equal(served.state, "unavailable");
  assert.equal(await noteGet("public-alumni-history"), null);
});

test("P19-41: an empty alumni answer is held between draws inside the window", async () => {
  useStore(memoryStore());
  forgetAlumni(); reply = { schema: "bss.alumni-history/1", groups: [] }; down = false; calls = 0;
  const first = await alumniNow({ enabled: true });
  assert.equal(first.state, "empty");
  const second = await alumniNow({ enabled: true });
  assert.equal(second.state, "empty");
  assert.equal(calls, 1, "the second draw inside the window did not ask Connect again");
});

test("P19-41: a failed alumni read is held between draws inside the window", async () => {
  useStore(memoryStore());
  forgetAlumni(); reply = null; down = true; calls = 0;
  const first = await alumniNow({ enabled: true });
  assert.equal(first.state, "unavailable");
  const second = await alumniNow({ enabled: true });
  assert.equal(second.state, "unavailable");
  assert.equal(calls, 1, "the second draw inside the window did not retry Connect");
  down = false;
});

test("P19-12: a read superseded by a refresh while in flight is discarded, not held or persisted", async () => {
  useStore(memoryStore());
  forgetAlumni(); reply = record("m25-a", "p1", "River Example"); down = false; calls = 0; delayMs = 50;
  const inflight = alumniNow({ enabled: true });
  forgetAlumni(); // the refresh lands while the read is in flight
  const served = await inflight;
  delayMs = 0;
  assert.equal(served.value.revision, "m25-a", "the draw that started the read still gets its answer");
  assert.equal(await noteGet("public-alumni-history"), null, "the superseded read wrote nothing to the store");
  const before = calls;
  await alumniNow({ enabled: true });
  assert.ok(calls > before, "the next draw reads again: the superseded read was not held");
  assert.equal((await noteGet("public-alumni-history"))?.revision, "m25-a", "the fresh read persists as usual");
});
