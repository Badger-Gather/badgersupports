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

/* Wrap the fresh database in a statement counter. */
async function counting() {
  const db = await freshServer();
  const seen = [];
  useAdapter({
    kind: db.kind,
    query: async (text, params) => { seen.push(text); return db.query(text, params); },
    transaction: (fn) => db.transaction(async (t) => fn({
      query: async (text, params) => { seen.push(text); return t.query(text, params); },
    })),
    exec: db.exec, end: db.end,
  });
  useConnect(null);
  useBackup(null);
  return seen;
}

test.afterEach(() => { useConnect(null); useBackup(null); forgetDrawState(); });

test("the scheduled outbox run with nothing due runs zero statements, cold", async () => {
  const seen = await counting();
  await noteSet("outbox-next", { at: null, kinds: [] });
  seen.length = 0;
  const out = await runOutbox();
  assert.equal(out.woke, false);
  assert.deepEqual(seen, [], "a quiet scheduled run touches no database statement");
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
