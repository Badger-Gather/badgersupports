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

  const out = await exchange(swapToken, { origin: ORIGIN });
  assert.equal(fired, true, "the interposition landed on the swap's first read");
  assert.deepEqual(out, { kind: "blocked" }, "the answer names the block: the swap did not happen");
  const tokenRow = await one("SELECT used_at FROM rights_tokens WHERE request_id = $1 AND purpose = 'swap'", [filed.id]);
  assert.equal(tokenRow.used_at, null, "and the swap link is not spent on a swap that never applied");

  const after = await one("SELECT state, reason, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(after.state, "needs-person", "the moved state stands; the swap does not overwrite it");
  assert.equal(after.reason, "correction");
  assert.deepEqual(after.outcome, { swap: "awaiting", moved: "by-staff" }, "the moved outcome stands, not the swap's stale one");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery@example.org", "no record is re-addressed by a refused swap");
  const notices = await many("SELECT id FROM outbox WHERE kind = 'mail.rights' AND dedupe_key = $1", [`rights:${awaiting.ref}:notice`]);
  assert.equal(notices.length, 0, "no completion notice is queued by a refused swap");
});

test("a swap blocked by a live claim spends nothing, and the same link completes the swap once the claim clears", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const filed = await fileRequest(await sessionFor("avery@example.org"),
    { kind: "correction", details: "Please use avery.new@example.org instead." });
  await processRequest(filed.id, { origin: ORIGIN });
  const awaiting = await one("SELECT state, ref FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(awaiting.state, "processing");
  const swapRows = await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'swap' ORDER BY id DESC");
  const swapToken = /#t=([A-Za-z0-9_-]+)/.exec(swapRows[0].payload.text)[1];

  /* A sender holds one of the submission's own deliveries under a live claim — the
     receipt a worker claimed, whose send reads the answers as they stand: the swap must
     not move the records out from under it. The link is not spent and the request is
     not completed — and not escalated as though the visitor had never confirmed. */
  await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'test-claim' WHERE submission_id = $1 AND kind IN ('connect.ingest', 'sheets.backup', 'mail.receipt', 'mail.notify')", [sub.id]);
  const claimed = await one("SELECT count(*)::int AS n FROM outbox WHERE submission_id = $1 AND claim_until > now() AND state NOT IN ('sent', 'cancelled')", [sub.id]);
  assert.ok(claimed.n >= 1, "the claim stands on a live delivery of the submission");
  const blocked = await exchange(swapToken, { origin: ORIGIN });
  assert.deepEqual(blocked, { kind: "blocked" }, "the answer names the block, not a change that never happened");
  const tokenRow = await one("SELECT used_at FROM rights_tokens WHERE request_id = $1 AND purpose = 'swap'", [filed.id]);
  assert.equal(tokenRow.used_at, null, "the link is not spent");
  const held = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(held.state, "processing", "the request waits, uncompleted");
  assert.equal(held.outcome.swap, "awaiting", "and unescalated: the visitor did confirm");

  /* The claim clears; the same link, followed again, completes the swap and is spent. */
  await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL WHERE submission_id = $1", [sub.id]);
  const done = await exchange(swapToken, { origin: ORIGIN });
  assert.deepEqual(done, { kind: "swap" });
  const spent = await one("SELECT used_at FROM rights_tokens WHERE request_id = $1 AND purpose = 'swap'", [filed.id]);
  assert.ok(spent.used_at, "the link is spent by the swap that applied");
  assert.equal((await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id])).state, "done");
  assert.equal((await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers.email, "avery.new@example.org");
});
