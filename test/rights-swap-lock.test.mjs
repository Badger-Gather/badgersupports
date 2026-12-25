/* Rights correction swap locking (netlify/lib/rights.mjs, applySwap): Q-3281 — the swap
   locks and re-reads its request inside its transaction, the way the access and deletion
   branches of processRequest already do, and refuses a state that moved in between.
   Against a fresh PGlite database; Avery Example and every answer are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { many, one, q, useAdapter } from "../netlify/lib/db.mjs";
import { startRequest, exchange, fileRequest, processRequest } from "../netlify/lib/rights.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });

async function seed() {
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip(7));
  assert.equal(res.status, 200);
  const sub = await one("SELECT id, ref FROM submissions ORDER BY id DESC LIMIT 1");
  assert.ok(sub);
  return sub;
}

async function sessionFor(address) {
  await startRequest(address, { origin: ORIGIN });
  const rows = await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'link' AND payload->>'to' = $1 ORDER BY id DESC", [address]);
  const token = /#t=([A-Za-z0-9_-]+)/.exec(rows[0].payload.text)[1];
  const s = await exchange(token, { origin: ORIGIN });
  assert.ok(s?.session);
  return s.session;
}

/* Wrap the installed adapter so a test can interpose at an exact query, in and out of
   transactions alike (the rights-deletion.test.mjs pattern). */
function wrapAdapter(db, { onQuery } = {}) {
  const state = { inTx: false };
  const wrap = (fn) => async (text, params) => {
    const out = await fn(text, params);
    if (onQuery) await onQuery({ text, params, inTx: state.inTx, db });
    return out;
  };
  useAdapter({
    kind: db.kind,
    query: wrap(db.query),
    transaction: (fn) => { state.inTx = true; return db.transaction(async (t) => fn({ query: wrap(t.query) })).finally(() => { state.inTx = false; }); },
    exec: db.exec, end: db.end,
  });
  return state;
}

test("Q-3281: a correction request whose state moves after the swap's first read is not overwritten by the swap", async () => {
  const db = await freshServer();
  useConnect(null);
  const sub = await seed();
  const filed = await fileRequest(await sessionFor("avery@example.org"),
    { kind: "correction", details: "Please use avery.new@example.org instead." });
  await processRequest(filed.id, { origin: ORIGIN });
  const awaiting = await one("SELECT state, outcome, ref FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(awaiting.state, "processing");
  assert.equal(awaiting.outcome.swap, "awaiting");
  const swapRows = await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'swap' ORDER BY id DESC");
  const swapToken = /#t=([A-Za-z0-9_-]+)/.exec(swapRows[0].payload.text)[1];

  /* Interpose the way a concurrent transition landing between applySwap's unlocked read
   * and its transaction would: the moment that read returns (outside any transaction),
   * move the request to 'needs-person' with its own outcome. Before the fix the swap
   * proceeded on the stale read and overwrote the move with its own 'done' outcome. */
  let fired = false;
  wrapAdapter(db, { onQuery: async ({ text, inTx }) => {
    if (fired || inTx || !text.includes("SELECT * FROM rights_requests WHERE id = $1")) return;
    fired = true;
    await db.query("UPDATE rights_requests SET state = 'needs-person', reason = 'correction', outcome = $2::jsonb WHERE id = $1",
      [filed.id, JSON.stringify({ swap: "awaiting", moved: "by-staff" })]);
  } });

  await exchange(swapToken, { origin: ORIGIN });
  assert.equal(fired, true, "the interposition landed on the swap's first read");

  const after = await one("SELECT state, reason, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(after.state, "needs-person", "the moved state stands; the swap does not overwrite it");
  assert.equal(after.reason, "correction");
  assert.deepEqual(after.outcome, { swap: "awaiting", moved: "by-staff" }, "the moved outcome stands, not the swap's stale one");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery@example.org", "no record is re-addressed by a refused swap");
  const notices = await many("SELECT id FROM outbox WHERE kind = 'mail.rights' AND dedupe_key = $1", [`rights:${awaiting.ref}:notice`]);
  assert.equal(notices.length, 0, "no completion notice is queued by a refused swap");
});
