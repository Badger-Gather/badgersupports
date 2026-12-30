import test from "node:test";
import assert from "node:assert/strict";
import { alumniNow, forgetAlumni } from "../netlify/lib/alumni-history.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";

const record = (revision, name) => ({
  schema: "bss.alumni-history/1", approved: true, revision, asOf: "2026-11-03",
  groups: [{ id: "g1", heading: "Founders", organization: "BSS", people: [{ id: "p1", name, years: "2021-2023", titles: ["Peer Facilitator"] }] }],
});
let reply = null, calls = 0;
const cfg = { url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40),
  fetch: async () => { calls++; return { json: async () => ({ ok: true, ...structuredClone(reply) }) }; } };
useConnect(cfg);
const old = console.error; console.error = () => {};
test.after(() => { console.error = old; useConnect(null); });

test("Q-3238: a refresh during the kept-copy write leaves the stale record unheld", async () => {
  const inner = memoryStore();
  let release; const gate = new Promise(r => { release = r; });
  let gated = true;
  useStore({ get: k => inner.get(k), set: async (k, v) => { if (gated) { gated = false; await gate; } return inner.set(k, v); } });
  forgetAlumni(); reply = record("q3238-a", "River Example"); calls = 0;
  const pending = alumniNow({ enabled: true });
  await new Promise(r => setTimeout(r, 20));
  forgetAlumni();
  release();
  const served = await pending;
  assert.equal(served.value.revision, "q3238-a");
  const before = calls;
  const next = await alumniNow({ enabled: true });
  assert.ok(calls > before, "the next draw reads again: the superseded record was not held");
  assert.equal(next.value.revision, "q3238-a");
});
