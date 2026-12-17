/* Database-awake guard (netlify/lib/db-awake-guard.mjs; the owner, 13 December 2026):
 * a non-interactive caller on a five-minute cadence is cut to quiet inside its first
 * hour, bursts count as one episode, signed-in/user traffic is never guarded, and
 * the guard's own path runs zero database statements, measured cold with a counting
 * adapter in the timer-door-quiet style. Fictional callers and times only. */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { freshServer, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useAdapter } from "../netlify/lib/db.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { noteSet } from "../netlify/lib/published.mjs";
import { runOutbox } from "../netlify/lib/deliver.mjs";
import { DB_AWAKE_GUARD, useDbAwakeGuard, guardEpisode, guardState, isGuardedCaller } from "../netlify/lib/db-awake-guard.mjs";
import { useCallerLog, callerRows } from "../netlify/lib/caller-log.mjs";

function memoryStore() {
  const m = new Map();
  let writes = 0;
  return {
    get writes() { return writes; },
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async setJSON(key, value) { writes++; m.set(key, structuredClone(value)); return { modified: true }; },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(key) { m.delete(key); },
  };
}

const T0 = Date.parse("2026-12-13T12:00:00Z");
let clock = T0;
let alerts = [];
function seamOn(store) {
  useDbAwakeGuard({ store, now: () => clock, alert: (a) => { alerts.push(a); } });
  useCallerLog({ store, now: () => clock });
}
afterEach(() => { useDbAwakeGuard(); useCallerLog(); useConnect(null); useBackup(null); alerts = []; });

test("the budget and caller list live in the one named config", () => {
  assert.equal(DB_AWAKE_GUARD.maxEpisodesPerHour, 6);
  assert.equal(DB_AWAKE_GUARD.windowMs, 60 * 60 * 1000);
  assert.equal(DB_AWAKE_GUARD.episodeGapMs, 5 * 60 * 1000);
  assert.deepEqual(DB_AWAKE_GUARD.callers.map((c) => c.id), ["netlify-outbox", "connect"]);
});

test("(a) a five-minute-cadence service caller is refused within the first hour", async () => {
  seamOn(memoryStore());
  clock = T0;
  for (let i = 0; i < 6; i++) {
    const r = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
    assert.equal(r.allowed, true, `episode ${i + 1} is inside the budget`);
    assert.equal(r.episodes, i + 1);
    clock += 5 * 60 * 1000;
  }
  assert.equal(clock - T0, 30 * 60 * 1000, "the seventh episode arrives at minute 30, inside the first hour");
  const cut = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  assert.equal(cut.allowed, false, "the seventh episode in the hour is refused");
  assert.equal(cut.episodes, 6);
  clock += 5 * 60 * 1000;
  assert.equal((await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" })).allowed, false, "the cadence stays refused");
  assert.equal(alerts.length, 2, "an owner-visible alert fired per refusal");
  assert.equal(alerts[0].callerId, "netlify-outbox");
  const rows = await callerRows();
  const refusal = rows.find((r) => r.action === "outbox.tick.guard-refused");
  assert.ok(refusal, "the refusal is recorded in the Caller Log");
  assert.equal(refusal.callerId, "netlify-outbox");
  assert.equal(refusal.count, 2, "the Caller Log row carries the refusal count");
  const state = await guardState("netlify-outbox");
  assert.equal(state.breaches, 2);
  clock = T0 + 61 * 60 * 1000;
  assert.equal((await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" })).allowed, true, "the rolling window frees the caller after the hour");
});

test("(c) a burst inside one episode counts as one episode (the drain pattern)", async () => {
  seamOn(memoryStore());
  clock = T0;
  for (let i = 0; i < 5; i++) {
    const r = await guardEpisode({ callerId: "connect", action: "team-photo-refresh" });
    assert.equal(r.allowed, true);
    assert.equal(r.episodes, 1, "five rapid calls are one episode");
    clock += 10 * 1000;
  }
  const state = await guardState("connect");
  assert.equal(state.episodes.length, 1);
});

test("(b) callers outside the registry are never guarded, and a normal request is unaffected", async () => {
  const store = memoryStore();
  seamOn(store);
  clock = T0;
  assert.equal(isGuardedCaller("netlify-outbox", "outbox.tick"), true);
  assert.equal(isGuardedCaller("a-signed-in-person", "outbox.tick"), false);
  const r = await guardEpisode({ callerId: "a-signed-in-person", action: "staff.outbox.retry" });
  assert.deepEqual([r.allowed, r.guarded], [true, false]);
  assert.equal(store.writes, 0, "an unguarded caller costs no guard write");
  const health = await handle(new Request(`${ORIGIN}/api/health`), { ip: "203.0.113.40" });
  assert.equal(health.status, 200, "a normal public request answers as before");
});

test("(d) the guard's own path, and a refused outbox run, run zero database statements, cold", async () => {
  const db = await freshServer();
  const seen = [];
  useAdapter({
    kind: db.kind,
    query: async (text, params) => { seen.push(text); return db.query(text, params); },
    transaction: (fn) => db.transaction(async (t) => fn({ query: async (text, params) => { seen.push(text); return t.query(text, params); } })),
    exec: db.exec, end: db.end,
  });
  useConnect(null); useBackup(null);
  seamOn(memoryStore());
  clock = T0;
  await noteSet("outbox-next", { at: 0, kinds: [] });
  seen.length = 0;
  const first = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  assert.equal(first.allowed, true);
  assert.deepEqual(seen, [], "checking the guard ran no database statement");
  /* Drive the real scheduled door at a five-minute cadence with work due each time:
   * six episodes wake, the seventh is cut before the database is touched. */
  let last = null;
  for (let i = 0; i < 6; i++) {
    clock = T0 + i * 5 * 60 * 1000;
    await noteSet("outbox-next", { at: 0, kinds: [] });
    last = await runOutbox({ now: clock });
    assert.equal(last.woke, true, `episode ${i + 1} wakes as before`);
  }
  clock = T0 + 6 * 5 * 60 * 1000;
  await noteSet("outbox-next", { at: 0, kinds: [] });
  seen.length = 0;
  const cut = await runOutbox({ now: clock });
  assert.equal(cut.woke, false, "the refused run answers quiet, like a run with nothing due");
  assert.equal(cut.guardRefused, true);
  assert.deepEqual(seen, [], "after the cut the database is never touched");
});

test("both service doors consult the guard before their work", () => {
  const deliver = fs.readFileSync(new URL("../netlify/lib/deliver.mjs", import.meta.url), "utf8");
  const runOutboxBody = deliver.slice(deliver.indexOf("export async function runOutbox"));
  assert.ok(runOutboxBody.indexOf("guardEpisode") > -1 && runOutboxBody.indexOf("guardEpisode") < runOutboxBody.indexOf("processPendingRights()"), "runOutbox asks the guard before its first database work");
  const live = fs.readFileSync(new URL("../netlify/lib/live-content.mjs", import.meta.url), "utf8");
  const refreshBody = live.slice(live.indexOf("export async function teamPhotoRefreshResponse"));
  assert.ok(refreshBody.indexOf("guardEpisode") > -1 && refreshBody.indexOf("guardEpisode") < refreshBody.indexOf("refreshTeamPhoto(body.id"), "the refresh door asks the guard before refreshing");
  const sigAt = refreshBody.indexOf("if (!signed) return refreshRefused();");
  assert.ok(sigAt > -1 && sigAt < refreshBody.indexOf("guardEpisode"), "the guard is asked only after the signature check, so junk cannot spend the budget");
});
