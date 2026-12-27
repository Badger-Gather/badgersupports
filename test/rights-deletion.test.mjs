/* Rights deletion completeness (netlify/lib/rights.mjs, the deletion branch of processRequest):
   T14-MF9 / DS-20 (the purge and the outcome commit together, under a claim on the request),
   T14-MF10 / DS-19 (the delivery claim check and the delivered snapshot are taken under the
   same locks the purge holds, so no delivery can start in between), and DS-18 (a queued
   access copy — a mail.rights row naming no submission — is cancelled and scrubbed, and a
   claimed one makes the request wait). Against a fresh PGlite database; nobody here is a
   real person. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { many, one, q, useAdapter } from "../netlify/lib/db.mjs";
import { startRequest, exchange, fileRequest, processRequest, completeRequest } from "../netlify/lib/rights.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });

async function seed(over = {}) {
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(over)), ip(7));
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

const file = async (kind, address) => fileRequest(await sessionFor(address), { kind, details: "" });

const copyRow = (address) => one(
  "SELECT state, payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'copy' AND payload->>'to' = $1", [address]);

/* Wrap the installed adapter so a test can inject a failure or an interposition at an exact
   query, in and out of transactions alike (the db-awake-guard.test.mjs pattern). */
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

test("DS-18: a queued access copy is cancelled and scrubbed by a deletion for the same address, and only that address's copy", async () => {
  await freshServer();
  useConnect(null);
  await seed();
  await seed({ email: "someone-else@example.org", name: "Someone Else" });
  const acc = await file("access", "avery@example.org");
  await processRequest(acc.id, { origin: ORIGIN });
  const otherAcc = await file("access", "someone-else@example.org");
  await processRequest(otherAcc.id, { origin: ORIGIN });
  const before = await copyRow("avery@example.org");
  assert.equal(before.state, "held");
  assert.match(before.payload.text, /First workshop/, "the queued copy holds the answers before deletion");

  const del = await file("deletion", "avery@example.org");
  await processRequest(del.id, { origin: ORIGIN });
  const req = await one("SELECT state FROM rights_requests WHERE id = $1", [del.id]);
  assert.equal(req.state, "done");
  const after = await one("SELECT state, payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'requestRef' = $1", [(await one("SELECT ref FROM rights_requests WHERE id = $1", [acc.id])).ref]);
  assert.equal(after.state, "cancelled", "the unsent copy is cancelled, so it can never be delivered after erasure");
  assert.equal(after.payload.text, undefined, "the cancelled copy keeps no answers text");
  assert.deepEqual(Object.keys(after.payload).sort(), ["requestRef", "template"], "the payload is cut back to the template and reference, as a sent row's is");
  const other = await copyRow("someone-else@example.org");
  assert.equal(other.state, "held", "another person's queued copy is untouched");
  assert.match(other.payload.text, /First workshop/);
});

test("DS-18: an access copy a sender has claimed makes the deletion wait, untouched, until the claim lapses", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const acc = await file("access", "avery@example.org");
  await processRequest(acc.id, { origin: ORIGIN });
  await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'copy-claim' WHERE kind = 'mail.rights' AND payload->>'template' = 'copy'");

  const del = await file("deletion", "avery@example.org");
  const waited = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(waited.state, "processing", "the request waits while a copy is in a sender's hands");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 1, "nothing is purged while it waits");
  const heldCopy = await copyRow("avery@example.org");
  assert.equal(heldCopy.state, "held");
  assert.match(heldCopy.payload.text, /First workshop/, "the claimed copy is not scrubbed out from under its sender");

  await q("UPDATE outbox SET claim_until = NULL, claim_token = NULL WHERE kind = 'mail.rights' AND payload->>'template' = 'copy'");
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "done");
  const after = await one("SELECT state, payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'copy'");
  assert.equal(after.state, "cancelled");
  assert.equal(after.payload.text, undefined);
});

test("T14-MF10 / DS-19: a claimed delivery makes the deletion wait; when it lands sent, the request waits for a person with its reference", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'worker-1' WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const del = await file("deletion", "avery@example.org");
  const waited = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(waited.state, "processing");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 1);

  /* The worker finishes and records the delivery against its claim. */
  await q("UPDATE outbox SET state = 'sent', sent_at = now(), claim_until = NULL, claim_token = NULL WHERE submission_id = $1 AND kind = 'connect.ingest' AND claim_token = 'worker-1'", [sub.id]);
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "needs-person");
  assert.deepEqual(done.outcome.deliveredRefs, [sub.ref], "the delivered copy is preserved for staff erasure");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0, "the site's own copies are purged");
});

test("P19-51: a delivery attempted but never recorded sent makes the deletion wait for a person, with the reference kept as unknown", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  /* The worker tried, and the attempt was recorded as a failure: the copy may or may not
   * have reached Connect — a timeout after acceptance records the same failure as a
   * refusal — so absence of a 'sent' row must not be read as proof nothing left. */
  await q("UPDATE outbox SET state = 'failed', attempts = 1 WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const del = await file("deletion", "avery@example.org");
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "needs-person", "an unknown-outcome delivery is a person's work, not a completed erasure");
  assert.deepEqual(done.outcome.deliveredRefs, [], "nothing is claimed delivered");
  assert.deepEqual(done.outcome.unknownRefs, [sub.ref], "the reference is kept as unknown-outcome for the person to check");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0, "the site's own copies are still purged");
});

test("P19-51: a delivery never attempted does not hold a deletion", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const row = await one("SELECT state, attempts FROM outbox WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  assert.equal(row.attempts, 0, "the seeded ingest row was never attempted");
  const del = await file("deletion", "avery@example.org");
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "done", "a copy that never left this site is purged with its submission");
  assert.equal(done.outcome.purged, 1);
});

test("T14-MF10 / DS-19: no delivery can be interposed between the delivered snapshot and the purge", async () => {
  const db = await freshServer();
  useConnect(null);
  const sub = await seed();
  const del = await file("deletion", "avery@example.org");
  /* Interpose the way a delivery worker landing mid-deletion would: the moment the deletion
   * reads which copies were sent, mark the ingest row sent — but only if that read happens
   * outside the deletion's transaction. On PGlite's single connection a second worker cannot
   * run inside another transaction's locks, so an interposition that can only fire outside
   * the transaction is the faithful shape of the race: before the fix the snapshot stood
   * outside, the interposition fired, and the request completed as done with the delivered
   * copy unrecorded. */
  let fired = false;
  wrapAdapter(db, { onQuery: async ({ text, inTx }) => {
    if (fired || inTx || !text.includes("o.state = 'sent'")) return;
    fired = true;
    await db.query("UPDATE outbox SET state = 'sent', sent_at = now() WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  } });
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(fired, false, "the delivered snapshot is taken inside the purge transaction, under its locks");
  assert.equal(done.state, "done");
  assert.equal(done.outcome.purged, 1);
});

test("T14-MF9 / DS-20: if the outcome update fails, the purge rolls back with it and a retry keeps the delivered outcome", async () => {
  const db = await freshServer();
  useConnect(null);
  const sub = await seed();
  await q("UPDATE outbox SET state = 'sent', sent_at = now() WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const del = await file("deletion", "avery@example.org");
  let armed = true;
  wrapAdapter(db, { onQuery: async ({ text }) => {
    if (armed && text.includes("SET state = 'needs-person'")) { armed = false; throw new Error("injected outcome failure"); }
  } });
  await assert.rejects(() => processRequest(del.id, { origin: ORIGIN }), /injected outcome failure/);
  const mid = await one("SELECT state FROM rights_requests WHERE id = $1", [del.id]);
  assert.equal(mid.state, "processing", "the request is not left half-done");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 1, "the purge rolled back with the failed outcome");
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "needs-person", "the retry still finds the delivered copy and waits for a person");
  assert.deepEqual(done.outcome.deliveredRefs, [sub.ref]);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0);
});

test("P19-3: the access copy is assembled under the address lock, inside the transaction that queues it", async () => {
  const db = await freshServer();
  useConnect(null);
  const sub = await seed();
  const acc = await file("access", "avery@example.org");
  /* Interpose the way a deletion purge landing mid-assembly would: the moment the copy's
   * submissions read happens outside a transaction, purge the submission directly. On
   * PGlite's single connection a purge cannot run inside another transaction's lock, so
   * an interposition that can only fire outside the transaction is the faithful shape of
   * the race: before the fix the assembly stood outside, the interposition fired, and a
   * copy of just-erased records was queued after the deletion. */
  let fired = false;
  wrapAdapter(db, { onQuery: async ({ text, inTx }) => {
    if (fired || inTx || !text.includes("jsonb_each_text")) return;
    fired = true;
    await db.query("DELETE FROM submissions WHERE id = $1", [sub.id]);
  } });
  const done = await processRequest(acc.id, { origin: ORIGIN });
  assert.equal(fired, false, "the copy's reads happen inside the access transaction, under the address lock");
  assert.equal(done.state, "done");
  const copy = await copyRow("avery@example.org");
  assert.ok(copy, "the copy is still queued");
  assert.match(copy.payload.text, /First workshop/, "the copy carries the answers it was assembled from");
});

test("T14-MF9 / DS-20: two processors running the same deletion at once land one outcome and one notice", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const del = await file("deletion", "avery@example.org");
  const [a, b] = await Promise.all([
    processRequest(del.id, { origin: ORIGIN }).catch((e) => ({ error: e.message })),
    processRequest(del.id, { origin: ORIGIN }).catch((e) => ({ error: e.message })),
  ]);
  const req = await one("SELECT state, outcome, ref FROM rights_requests WHERE id = $1", [del.id]);
  assert.equal(req.state, "done", `one outcome lands (a: ${JSON.stringify(a)}, b: ${JSON.stringify(b)})`);
  assert.equal(req.outcome.purged, 1);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0);
  const notices = await many("SELECT id FROM outbox WHERE kind = 'mail.rights' AND dedupe_key = $1", [`rights:${req.ref}:notice`]);
  assert.equal(notices.length, 1, "exactly one notice is queued");
});

const trackingRows = async (address) => ({
  tokens: (await one("SELECT count(*)::int AS n FROM rights_tokens WHERE address = $1", [address])).n,
  sessions: (await one("SELECT count(*)::int AS n FROM rights_sessions WHERE address = $1", [address])).n,
});

test("P29-9: a completed deletion removes the address from the token and session records, including an unspent token", async () => {
  await freshServer();
  useConnect(null);
  await seed();
  const del = await file("deletion", "avery@example.org");
  /* A second verify link for the same address, asked for and never spent: its token row
   * names the address and would otherwise outlive the erasure by days. */
  await startRequest("avery@example.org", { origin: ORIGIN });
  const before = await trackingRows("avery@example.org");
  assert.ok(before.tokens >= 2, "the spent and unspent token rows both name the address before completion");
  assert.ok(before.sessions >= 1, "the filing session names the address before completion");

  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "done");
  assert.deepEqual(await trackingRows("avery@example.org"), { tokens: 0, sessions: 0 },
    "no token or session row keeps the address once the deletion is done");
});

test("P29-9: a deletion a director finishes from needs-person removes the tracking records at completion, not before", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  await q("UPDATE outbox SET state = 'failed', attempts = 1 WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const del = await file("deletion", "avery@example.org");
  const waiting = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(waiting.state, "needs-person");
  const whileWaiting = await trackingRows("avery@example.org");
  assert.ok(whileWaiting.tokens >= 1 && whileWaiting.sessions >= 1,
    "the tracking records stand while the request still waits — the person may need the link again");

  const done = await completeRequest(del.id, { sub: "u-test-0001" }, {});
  assert.equal(done.state, "done");
  assert.deepEqual(await trackingRows("avery@example.org"), { tokens: 0, sessions: 0 },
    "finishing the deletion removes the address from the token and session records");
});

test("P29-9: an access completion leaves the tracking records alone", async () => {
  await freshServer();
  useConnect(null);
  await seed();
  const acc = await file("access", "avery@example.org");
  const before = await trackingRows("avery@example.org");
  assert.ok(before.tokens >= 1 && before.sessions >= 1, "the filing token and session name the address before completion");
  const done = await processRequest(acc.id, { origin: ORIGIN });
  assert.equal(done.state, "done");
  assert.deepEqual(await trackingRows("avery@example.org"), before,
    "an access completion removes no token or session row — only a deletion purges");
});

test("P29-9: a correction a director finishes leaves the tracking records alone", async () => {
  await freshServer();
  useConnect(null);
  await seed();
  const cor = await file("correction", "avery@example.org");
  const waiting = await processRequest(cor.id, { origin: ORIGIN });
  assert.equal(waiting.state, "needs-person", "a correction naming no new address waits for a person");
  const before = await trackingRows("avery@example.org");
  assert.ok(before.tokens >= 1 && before.sessions >= 1, "the filing token and session name the address before completion");
  const done = await completeRequest(cor.id, { sub: "u-test-0001" }, {});
  assert.equal(done.state, "done");
  assert.deepEqual(await trackingRows("avery@example.org"), before,
    "finishing a correction removes no token or session row — the purge is for deletions only");
});
