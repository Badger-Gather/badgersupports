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
import { DB_AWAKE_GUARD, useDbAwakeGuard, guardEpisode, guardState, guardAggregateState, isGuardedCaller } from "../netlify/lib/db-awake-guard.mjs";
import { useCallerLog, callerRows } from "../netlify/lib/caller-log.mjs";

function memoryStore() {
  const m = new Map();
  const etags = new Map();
  let writes = 0;
  let version = 0;
  return {
    get writes() { return writes; },
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async getWithMetadata(key) { return m.has(key) ? { data: structuredClone(m.get(key)), etag: etags.get(key), metadata: {} } : null; },
    async setJSON(key, value, opts = {}) {
      writes++;
      if (opts.onlyIfNew && m.has(key)) return { modified: false };
      if (opts.onlyIfMatch && (!m.has(key) || etags.get(key) !== opts.onlyIfMatch)) return { modified: false };
      m.set(key, structuredClone(value));
      etags.set(key, `etag-${++version}`);
      return { modified: true, etag: etags.get(key) };
    },
    async list({ prefix = "" } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(key) { m.delete(key); etags.delete(key); },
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
  assert.equal(DB_AWAKE_GUARD.maxEpisodesPerHourAllCallers, 8, "the aggregate ceiling across all guarded callers (28 Dec 2026)");
  assert.equal(DB_AWAKE_GUARD.windowMs, 60 * 60 * 1000);
  assert.equal(DB_AWAKE_GUARD.episodeGapMs, 5 * 60 * 1000);
  assert.equal(DB_AWAKE_GUARD.maxEpisodeMs, 5 * 60 * 1000, "an episode has a maximum duration (T14-M11)");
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

test("(e) a sustained just-under-the-gap cadence spends episodes and is refused inside the hour (T14-M11)", async () => {
  seamOn(memoryStore());
  clock = T0;
  let firstRefusalAt = null;
  for (let i = 0; i < 20 && firstRefusalAt === null; i++) {
    const r = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
    if (!r.allowed) firstRefusalAt = clock;
    clock += 299 * 1000;
  }
  assert.equal(firstRefusalAt, T0 + 3588 * 1000, "the 4m59s cadence is refused at minute 59.8, inside its first hour");
  const state = await guardState("netlify-outbox");
  assert.equal(state.episodes.length, 6, "the sustained cadence spent the full six-episode budget");
  assert.equal(state.breaches, 1);
});

test("(f) a delayed write never replaces a newer episode list (T14-M10)", async () => {
  const base = memoryStore();
  let release; const gate = new Promise((r) => { release = r; });
  let sets = 0;
  const slow = {
    ...base,
    async setJSON(key, value, opts) { sets++; if (sets === 1) await gate; return base.setJSON(key, value, opts); },
  };
  seamOn(slow);
  clock = T0;
  const delayed = guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  await new Promise((r) => setTimeout(r, 50));
  clock = T0 + 6 * 60 * 1000;
  const newer = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  assert.equal(newer.allowed, true);
  release();
  const delayedResult = await delayed;
  assert.equal(delayedResult.allowed, true, "the delayed caller is re-judged against the newer document, not dropped");
  const state = await guardState("netlify-outbox");
  assert.deepEqual(state.episodes, [T0, T0 + 6 * 60 * 1000], "both episodes survive: the delayed write lost its race, retried, and merged");
  assert.equal(state.lastCallAt, T0 + 6 * 60 * 1000, "lastCallAt never moves backwards");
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

test("(g) staggered callers are refused by the aggregate ceiling even inside their own budgets", async () => {
  const store = memoryStore();
  seamOn(store);
  clock = T0;
  /* Alternate the two guarded callers, six minutes apart so every call starts
   * a new episode: four episodes each is inside either caller's own budget of
   * six, but the eight starts together reach the aggregate ceiling. */
  const callers = [["netlify-outbox", "outbox.tick"], ["connect", "team-photo-refresh"]];
  for (let i = 0; i < 8; i++) {
    clock = T0 + i * 6 * 60 * 1000;
    const [callerId, action] = callers[i % 2];
    const r = await guardEpisode({ callerId, action });
    assert.equal(r.allowed, true, `episode ${i + 1} is allowed`);
  }
  assert.equal((await guardAggregateState()).episodes.length, 8, "all eight starts are in the shared list");
  clock = T0 + 48 * 60 * 1000;
  const refused = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  assert.equal(refused.allowed, false, "the ninth start is refused by the aggregate ceiling, though this caller has spent only four of its six");
  assert.equal((await guardState("netlify-outbox")).episodes.length, 4, "the refusal opened no episode for the caller");
  /* Calls inside an open episode spend nothing from either budget: the connect
   * caller's episode from minute 42 is still open at minute 44. */
  clock = T0 + 44 * 60 * 1000;
  const inside = await guardEpisode({ callerId: "connect", action: "team-photo-refresh" });
  assert.equal(inside.allowed, true, "a call inside an open episode is not refused by the ceiling");
  assert.equal((await guardAggregateState()).episodes.length, 8, "and spends nothing from the aggregate");
  /* The rolling window frees the ceiling after the hour. */
  clock = T0 + 61 * 60 * 1000;
  const freed = await guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick" });
  assert.equal(freed.allowed, true, "after the window the ceiling frees");
});
