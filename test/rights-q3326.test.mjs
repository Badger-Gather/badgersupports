/* Rights deliveries reconciliation (netlify/lib/rights.mjs): Q-3326 — (1) applySwap
   reconciles an already-queued access copy, whose payload is a snapshot of the
   pre-correction answers addressed to the old address: an unclaimed unsent copy is
   cancelled and scrubbed with the swap, and a copy under a live claim blocks the
   swap untouched. (2) The deletion claim check counts live-claimed mail.receipt
   and mail.notify sends, so their outbox rows are not deleted mid-send.
   Against a fresh PGlite database; Avery Example and every answer are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { many, one, q } from "../netlify/lib/db.mjs";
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

const copyRow = (address) => one(
  "SELECT state, payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1", [address]);

async function swapTokenForCorrection() {
  const rows = await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'swap' ORDER BY id DESC");
  return /#t=([A-Za-z0-9_-]+)/.exec(rows[0].payload.text)[1];
}

async function fileCorrection() {
  const filed = await fileRequest(await sessionFor("avery@example.org"),
    { kind: "correction", details: "Please use avery.new@example.org instead." });
  await processRequest(filed.id, { origin: ORIGIN });
  const awaiting = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(awaiting.state, "processing");
  assert.equal(awaiting.outcome.swap, "awaiting");
  return filed;
}

test("Q-3326: a queued access copy is cancelled and scrubbed by the swap, so it cannot send pre-correction answers to the old address", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const acc = await fileRequest(await sessionFor("avery@example.org"), { kind: "access", details: "" });
  await processRequest(acc.id, { origin: ORIGIN });
  const before = await copyRow("avery@example.org");
  assert.equal(before.state, "held");
  assert.match(before.payload.text, /First workshop/, "the queued copy holds the pre-correction answers");

  const filed = await fileCorrection();
  await exchange(await swapTokenForCorrection(), { origin: ORIGIN });

  const req = await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "done", "the correction itself completes");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery.new@example.org");
  const after = await one("SELECT state, payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'requestRef' = $1",
    [(await one("SELECT ref FROM rights_requests WHERE id = $1", [acc.id])).ref]);
  assert.equal(after.state, "cancelled", "the unsent copy is cancelled, so it can never be delivered after the correction");
  assert.equal(after.payload.text, undefined, "the cancelled copy keeps no answers text");
  assert.equal(after.payload.to, undefined, "the cancelled copy keeps no old address");
  assert.deepEqual(Object.keys(after.payload).sort(), ["requestRef", "template"]);
});

test("Q-3326: an access copy under a live claim blocks the swap untouched", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const acc = await fileRequest(await sessionFor("avery@example.org"), { kind: "access", details: "" });
  await processRequest(acc.id, { origin: ORIGIN });
  await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'copy-claim' WHERE kind = 'mail.rights' AND payload->>'template' = 'copy'");

  const filed = await fileCorrection();
  await exchange(await swapTokenForCorrection(), { origin: ORIGIN });

  const req = await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "processing", "the correction waits while a copy is in a sender's hands");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery@example.org", "no record is re-addressed by a blocked swap");
  const held = await copyRow("avery@example.org");
  assert.equal(held.state, "held");
  assert.match(held.payload.text, /First workshop/, "the claimed copy is not scrubbed out from under its sender");
});

test("Q-3326: a deletion waits on live-claimed receipt and notify sends, and their rows are not deleted mid-send", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  for (const kind of ["mail.receipt", "mail.notify"]) {
    await q(
      `INSERT INTO outbox (kind, submission_id, dedupe_key, state, payload)
       VALUES ($1, $2, $3, 'pending', '{}'::jsonb)
       ON CONFLICT (dedupe_key) DO UPDATE SET state = 'pending'`,
      [kind, sub.id, `${kind}:${sub.ref}`]);
    await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'mail-claim' WHERE submission_id = $1 AND kind = $2", [sub.id, kind]);
  }

  const del = await fileRequest(await sessionFor("avery@example.org"), { kind: "deletion", details: "" });
  const waited = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(waited.state, "processing", "the deletion waits while receipt/notify sends are claimed");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 1, "nothing is purged while it waits");
  for (const kind of ["mail.receipt", "mail.notify"]) {
    const row = await one("SELECT id FROM outbox WHERE submission_id = $1 AND kind = $2", [sub.id, kind]);
    assert.ok(row, `${kind} row still exists — not deleted mid-send`);
  }

  await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL WHERE submission_id = $1 AND kind IN ('mail.receipt', 'mail.notify')", [sub.id]);
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "done", "once the claims clear, the deletion completes");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0);
  for (const kind of ["mail.receipt", "mail.notify"]) {
    const row = await one("SELECT id FROM outbox WHERE submission_id = $1 AND kind = $2", [sub.id, kind]);
    assert.equal(row, null, `${kind} row is purged with its submission, unclaimed`);
  }
});
