/* Q-1272-class proof for the public site (11 December 2026): the timer and poll paths
   answer with zero database statements when there is nothing to do, measured cold — a
   counting adapter around the real database, each quiet answer asked once, not twice
   inside a cache window. Connect's audit found a ten-second wording cache hiding a
   SELECT from a suite that called each door twice in a row; these cases are the shape
   production actually calls in. Every person here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useAdapter } from "../netlify/lib/db.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { useStore, noteGet, noteSet } from "../netlify/lib/published.mjs";
import { runOutbox } from "../netlify/lib/deliver.mjs";
import { submit } from "../netlify/lib/intake.mjs";
import { drawStateNow, forgetDrawState, DRAW_STATE_SCHEMA } from "../netlify/lib/draw-state.mjs";
import { rateLimit, forgetRateSweep } from "../netlify/lib/http.mjs";
import { memoryStore } from "../netlify/lib/published.mjs";
import { legalNow, forgetLegal } from "../netlify/lib/legal.mjs";
import { sha256Hex } from "../netlify/lib/connect.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { forgetRt } from "../netlify/lib/transit-live.mjs";
import fs from "node:fs";

/* Wrap the fresh database in a statement counter. */
async function counting() {
  const db = await freshServer();
  const seen = [];
  useAdapter({
    kind: db.kind,
    query: async (text, params) => { seen.push(text); return db.query(text, params); },
    transaction: (fn) => { seen.push("BEGIN"); return db.transaction(async (t) => fn({
      query: async (text, params) => { seen.push(text); return t.query(text, params); },
      ...(typeof t.exec === "function" ? { exec: async (sql) => { seen.push(sql); return t.exec(sql); } } : {}),
    })); },
    exec: async (sql) => { seen.push(sql); return db.exec(sql); },
    end: db.end,
  });
  useConnect(null);
  useBackup(null);
  return seen;
}

test.afterEach(() => { useConnect(null); useBackup(null); forgetDrawState(); });

test("the scheduled outbox run with nothing due runs zero statements, cold", async () => {
  const seen = await counting();
  /* The note carries its writtenAt: a "nothing due" note is trusted only inside its lifetime,
     and the writer (deliver.mjs noteNextDue) always stamps it — a fixture without one is a
     stale note by the product's own rule and the run rightly checks the database. */
  await noteSet("outbox-next", { at: null, kinds: [], writtenAt: new Date().toISOString() });
  seen.length = 0;
  const out = await runOutbox();
  assert.equal(out.woke, false);
  assert.deepEqual(seen, [], "a quiet scheduled run touches no database statement");
});

test("caller identification records the quiet outbox and health doors at zero statements, cold", async () => {
  const seen = await counting();
  const { useCallerLog, callerRows } = await import("../netlify/lib/caller-log.mjs");
  const docs = new Map();
  useCallerLog({ store: {
    async get(k) { return docs.has(k) ? structuredClone(docs.get(k)) : null; },
    async setJSON(k, v) { docs.set(k, structuredClone(v)); return { modified: true }; },
    async list({ prefix = "" } = {}) { return { blobs: [...docs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(k) { docs.delete(k); },
  } });
  try {
    await noteSet("outbox-next", { at: null, kinds: [], writtenAt: new Date().toISOString() });
    seen.length = 0;
    const { default: runScheduledOutbox } = await import("../netlify/functions/outbox.mjs");
    assert.equal((await runScheduledOutbox()).status, 200);
    const health = await handle(new Request(`${ORIGIN}/api/health`, { headers: { "x-badger-caller-id": "fictional-checker-1", "user-agent": "FictionalChecker/1.0" } }), { ip: "203.0.113.30" });
    assert.equal(health.status, 200);
    assert.deepEqual(seen, [], "recording who called ran no database statement");
    const rows = await callerRows();
    assert.ok(rows.some((r) => r.callerId === "netlify-outbox" && r.known && r.expectedCadenceMinutes === 15));
    const checker = rows.find((r) => r.callerId === "fictional-checker-1");
    assert.equal(checker.known, false, "an unregistered checker is flagged unknown");
    assert.equal(checker.userAgent, "FictionalChecker/1.0");
  } finally { useCallerLog(); }
});

test("a submission empties the next-due note, so a dead delivery run cannot strand it", async () => {
  await counting();
  await noteSet("outbox-next", { at: null, kinds: [] });
  const r = await submit("workshop-request", workshopAnswers());
  assert.equal(r.ok, true);
  const note = await noteGet("outbox-next");
  assert.equal(note.at, 0, "the note no longer says nothing is due over the new rows");
  const out = await runOutbox();
  assert.equal(out.woke, true, "the next scheduled run wakes and looks");
});

test("the form state a tab polls answers from the held draw state at zero statements", async () => {
  const seen = await counting();
  await noteSet("draw-state", {
    schema: DRAW_STATE_SCHEMA, at: Date.now(),
    settings: {}, states: { "workshop-request": "open" }, programsOff: [],
  });
  seen.length = 0;
  const res = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state`), { ip: "203.0.113.9" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).state, "open");
  assert.deepEqual(seen, [], "the minute poll runs no statement while the held copy stands");
});

test("junk posts are refused before the limiter writes anything", async () => {
  const seen = await counting();
  const ip = { ip: "203.0.113.10" };
  seen.length = 0;
  assert.equal((await handle(post("/api/forms/no-such-form/submit", workshopAnswers()), ip)).status, 404);
  assert.equal((await handle(post("/api/mood", { mood: "no-such-feeling" }), ip)).status, 400);
  assert.equal((await handle(new Request(`${ORIGIN}/api/forms/workshop-request/files?q=resume`, {
    method: "POST", headers: { "content-type": "image/png", origin: ORIGIN }, body: "not a pdf",
  }), ip)).status, 415);
  const rights = await handle(post("/api/rights/start", { email: "not-an-address" }), ip);
  assert.equal(rights.status, 200, "the records door answers the same either way");
  assert.equal((await handle(new Request(`${ORIGIN}/api/geocode?q=`), ip)).status, 200);
  assert.deepEqual(seen, [], "none of the refusals cost a database statement");
});

test("a draw state whose note cannot be written is still held by this instance", async () => {
  const seen = await counting();
  useStore({ kind: "memory", get: async () => null, set: async () => { throw new Error("store down"); } });
  forgetDrawState();
  await drawStateNow();
  seen.length = 0;
  await drawStateNow();
  assert.deepEqual(seen, [], "the second draw stands on the held copy, not three SELECTs");
});

test("the rate limiter sweeps day-old counters once an hour, not per call", async () => {
  const seen = await counting();
  forgetRateSweep();
  seen.length = 0;
  await rateLimit("quiet-test:a", 30, 3600);
  await rateLimit("quiet-test:b", 30, 3600);
  assert.equal(seen.filter((t) => t.startsWith("DELETE FROM rate_limits")).length, 1);
});

test("the legal documents' kept copy is rewritten only when the documents change", async () => {
  await counting();
  const inner = memoryStore();
  let writes = 0;
  useStore({ kind: "memory", get: (k) => inner.get(k), set: async (k, v) => { writes++; return inner.set(k, v); } });
  let version = 2;
  const doc = () => ({ id: "privacy-policy", title: "Fictional Privacy Policy", version,
    words: `Fictional words ${version}.`, sha256: sha256Hex(Buffer.from(`Fictional words ${version}.`, "utf8")),
    publishedAt: "2026-12-11T12:00:00Z" });
  useConnect({ url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40),
    fetch: async () => ({ json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [doc()] }) }) });
  try {
    forgetLegal();
    const t0 = 1_800_000_000_000;
    assert.equal((await legalNow({ now: t0 }))["privacy-policy"].version, 2);
    assert.equal(writes, 1, "the first read keeps its copy");
    assert.equal((await legalNow({ now: t0 + 61_000 }))["privacy-policy"].version, 2);
    assert.equal(writes, 1, "inside the five-minute window the held copy answers and nothing is written");
    assert.equal((await legalNow({ now: t0 + 301_000 }))["privacy-policy"].version, 2);
    assert.equal(writes, 1, "an unchanged re-read past the window writes nothing");
    version = 3;
    assert.equal((await legalNow({ now: t0 + 602_000 }))["privacy-policy"].version, 3);
    assert.equal(writes, 2, "a changed document rewrites the kept copy");
  } finally { useConnect(null); forgetLegal(); }
});

test("the form-state poll answers from a stale held copy at zero statements, cold", async () => {
  /* The hourly draw-state refresh is the page draw's, not the poll's: a note within
     the hour still answers the poll, because a save would have emptied it. Past the
     hour the poll refreshes like a draw (T14-33), so a save whose invalidation
     failed cannot leave a standing tab answered "open" indefinitely. A junk
     form address is refused before even the store is read. */
  const seen = await counting();
  await noteSet("draw-state", {
    schema: DRAW_STATE_SCHEMA, at: Date.now() - 30 * 60_000,
    settings: {}, states: { "workshop-request": "open" }, programsOff: [],
  });
  forgetDrawState(); // cold instance: nothing held in memory
  seen.length = 0;
  const res = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state`), { ip: "203.0.113.9" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).state, "open");
  const junk = await handle(new Request(`${ORIGIN}/api/forms/no-such-form/state`), { ip: "203.0.113.9" });
  assert.equal(junk.status, 404);
  assert.deepEqual(seen, [], "neither poll woke the database");
});

test("the bus answers a tab polls run zero statements, cold, and the CDN holds them", async () => {
  const seen = await counting();
  useContent({ transit: { schedule: {
    feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
    stops: ["100", "200"],
    routes: [{ id: "80", name: "80", long: "Campus Bus", color: "2272B5", text: "FFFFFF" }],
    headsigns: ["Memorial Union"],
    patterns: [{ route: "80", dir: 0, headsign: 0, shape: 0, stops: [0, 1], offsets: [0, 300] }],
    shapes: [],
    services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 1, 1] }],
    exceptions: {},
    trips: [{ id: "T1", pattern: 0, service: 0, start: 28800 }],
  } } });
  forgetRt(); // cold instance: no feed held
  let upstream = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { upstream++; return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }; };
  try {
    seen.length = 0;
    const deps = await handle(new Request(`${ORIGIN}/api/transit/departures?stops=100`));
    assert.equal(deps.status, 200);
    assert.equal(deps.headers.get("cache-control"), "no-store");
    assert.equal(deps.headers.get("netlify-cdn-cache-control"), "public, s-maxage=20");
    assert.equal(deps.headers.get("netlify-vary"), "query=stops|route");
    const veh = await handle(new Request(`${ORIGIN}/api/transit/vehicles?route=80`));
    assert.equal(veh.status, 200);
    assert.equal(veh.headers.get("netlify-cdn-cache-control"), "public, s-maxage=20");
    assert.equal(veh.headers.get("netlify-vary"), "query=route");
    const asked = upstream;
    await handle(new Request(`${ORIGIN}/api/transit/departures?stops=100`));
    assert.equal(upstream, asked, "a repeat inside the freshness window reads no feed again");
    assert.deepEqual(seen, [], "no database statement behind either answer");
  } finally { globalThis.fetch = realFetch; forgetRt(); }
});

test("the three idle-tab pollers share the two-minute idle rhythm", () => {
  /* The rhythm itself is proved with a fake clock in test/idle-poll.test.mjs; this
     pins the wiring: every poller asks through it, and none carries its own
     ten-minute bound any more. */
  const helper = fs.readFileSync(new URL("../src/client/idle-poll.js", import.meta.url), "utf8");
  assert.match(helper, /IDLE_STOP_MS = 2 \* 60_000/, "the bound is two untouched minutes");
  assert.match(helper, /visibilitychange/, "a hidden tab pauses at once");
  for (const file of ["src/client/bus-routes.js", "src/client/form.js", "src/client/schedule.js"]) {
    const src = fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.match(src, /createIdlePoll/, `${file} asks through the shared rhythm`);
    assert.doesNotMatch(src, /10 \* 60/, `${file} carries no ten-minute bound of its own`);
  }
});

/* Burn hunt round 3 (11 December 2026): junk shapes that still paid — a query string past
   a CDN-held answer, a callback with no state cookie, a token not shaped like one, a
   file for a question that is not a file question, and a made-up session cookie asked
   twice. Each refusal is the same words as before, at zero statements. */
test("round 3: query strings past CDN-held answers are refused at zero statements", async () => {
  const seen = await counting();
  const ip = { ip: "203.0.113.20" };
  seen.length = 0;
  for (const path of ["/api/mood?x=1", "/api/resources?x=1", "/api/signin-quotes?x=1"]) {
    const res = await handle(new Request(`${ORIGIN}${path}`), ip);
    assert.equal(res.status, 400, path);
    assert.equal((await res.json()).error, "query.refused", path);
  }
  assert.deepEqual(seen, [], "no query-bust ask reached the database");
});

test("round 3: junk sign-in returns and unshaped rights tokens cost no statement", async () => {
  const seen = await counting();
  const ip = { ip: "203.0.113.21" };
  seen.length = 0;
  // Signing in not set up: refused before the limiter.
  assert.equal((await handle(new Request(`${ORIGIN}/api/auth/start`), ip)).status, 503);
  useConnect({ url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40), fetch: async () => { throw new Error("not called"); } });
  try {
    // A return whose state is not the cookie's: the same refusal, before the limiter.
    assert.equal((await handle(new Request(`${ORIGIN}/api/auth/callback?state=abc&code=def`), ip)).status, 400);
    const form = await handle(new Request(`${ORIGIN}/api/auth/callback`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      body: "state=abc&code=def",
    }), ip);
    assert.equal(form.status, 400);
  } finally { useConnect(null); }
  const exchange = await handle(post("/api/rights/exchange", { token: "junk" }), ip);
  assert.equal(exchange.status, 400);
  assert.equal((await exchange.json()).error, "rights.session");
  assert.equal((await handle(post("/api/rights/file", { kind: "junk", details: "" }), ip)).status, 422);
  assert.equal((await handle(new Request(`${ORIGIN}/api/forms/workshop-request/files?q=no-such-question`, {
    method: "POST", headers: { "content-type": "application/pdf", origin: ORIGIN }, body: "%PDF- junk",
  }), ip)).status, 404);
  assert.deepEqual(seen, [], "none of the junk shapes cost a database statement");
});

test("round 3: a made-up session cookie is remembered dead; the repeat runs no statement", async () => {
  const seen = await counting();
  const ip = { ip: "203.0.113.22" };
  const staff = { headers: { cookie: `bss_staff=${"A".repeat(43)}` } };
  seen.length = 0;
  assert.equal((await handle(new Request(`${ORIGIN}/api/auth/status`, staff), ip)).status, 200);
  assert.equal(seen.length, 1, "the first ask pays the one SELECT");
  seen.length = 0;
  assert.equal((await handle(new Request(`${ORIGIN}/api/auth/status`, staff), ip)).status, 200);
  assert.equal((await handle(new Request(`${ORIGIN}/api/staff/me`, staff), ip)).status, 401);
  assert.deepEqual(seen, [], "repeats on this instance run no statement");
  const rights = { headers: { cookie: "__Host-bss_rights=made-up-value" } };
  seen.length = 0;
  await handle(new Request(`${ORIGIN}/api/rights/session`, rights), ip);
  assert.equal(seen.length, 1, "the first rights ask pays the one SELECT");
  seen.length = 0;
  await handle(new Request(`${ORIGIN}/api/rights/session`, rights), ip);
  assert.deepEqual(seen, [], "the repeat runs no statement");
});

test("round 3: a junk API address answers JSON, not a drawn page", async () => {
  await counting();
  const res = await handle(new Request(`${ORIGIN}/api/forms/no-such-form/state`), { ip: "203.0.113.23" });
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type"), /application\/json/);
  assert.equal((await res.json()).error, "form.unknown");
});
