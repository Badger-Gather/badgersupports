import test from "node:test";
import assert from "node:assert/strict";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { sharedNow, forgetShared, TEAM_FALLBACK_MS } from "../netlify/lib/live-content.mjs";

const PERSON = name => ({ id: "p" + "1".repeat(24), slug: "avery-example", published: true, name, title: "Program Coordinator", role: "Coordinator", group: "staff", bio: ["A public profile paragraph."], classYear: "Spring 2028" });
const SNAP = { shared: { source: "connect", exports: { team: true }, builtAt: new Date().toISOString() }, data: { resources: [], wallNotes: [] } };
let writes;
const cfg = { url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40),
  fetch: async (url, init) => { const action = JSON.parse(init.body).action; return { json: async () => structuredClone({ publicTeam: { ok: true, schema: "bss.team/1", people: [PERSON("Avery A")] } }[action] || { ok: false }) }; } };
test.beforeEach(() => { writes = []; const store = memoryStore(); useStore({ ...store, set: async (k, v) => { writes.push({ key: k, value: structuredClone(v) }); await store.set(k, v); }, setEntry: async (k, v, cond) => { writes.push({ key: k, value: structuredClone(v) }); return store.setEntry(k, v, cond); } }); useConnect(cfg); forgetShared(); });
test.afterEach(() => { useConnect(null); forgetShared(); });

test("Q-3242: an unchanged successful roster read renews the kept copy timestamp after half the fallback window", async () => {
  const t0 = Date.now();
  await sharedNow(SNAP, { kinds: ["team"], now: t0 });
  const teamWrites = () => writes.filter(w => w.key.endsWith("-team"));
  assert.equal(teamWrites().length, 1);
  assert.equal(teamWrites()[0].value.at, t0);
  await sharedNow(SNAP, { kinds: ["team"], now: t0 + 60 * 60_000 });
  assert.equal(teamWrites().length, 1, "inside half the window an unchanged read does not rewrite");
  const later = t0 + TEAM_FALLBACK_MS / 2 + 60_000;
  await sharedNow(SNAP, { kinds: ["team"], now: later });
  assert.equal(teamWrites().length, 2, "past half the window the unchanged read renews the kept copy");
  assert.equal(teamWrites()[1].value.at, later, "the stored timestamp moves to the renewing read");
  assert.deepEqual(teamWrites()[1].value.value, teamWrites()[0].value.value);
});
