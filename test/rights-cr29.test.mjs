/* Rights records-request integrity (netlify/lib/rights.mjs, netlify/lib/deliver.mjs):
   a claim counts a delivery as started, identity matching follows each submission's own
   form definition, a correction swap takes the address lock and blocks on live delivery
   claims and rewrites only email-typed fields, correction transitions are guarded on the
   request still processing, deletion deletes re-check ownership, the access-copy fallback
   carries non-string answers, and a filed reference is recoverable from its spent session.
   Against a fresh PGlite database; Avery Example and every answer are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { many, one, q, useAdapter } from "../netlify/lib/db.mjs";
import { deliverOnce, deliveriesSettled } from "../netlify/lib/deliver.mjs";
import { startRequest, exchange, fileRequest, processRequest, submissionsForAddress, composeCopy, filedRefForSession } from "../netlify/lib/rights.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function seed(over = {}) {
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(over)), ip(7));
  assert.equal(res.status, 200);
  await deliveriesSettled();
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

async function fileCorrection(details = "Please use avery.new@example.org instead.") {
  const filed = await fileRequest(await sessionFor("avery@example.org"), { kind: "correction", details });
  await processRequest(filed.id, { origin: ORIGIN });
  const awaiting = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(awaiting.outcome.swap, "awaiting");
  const rows = await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'swap' ORDER BY id DESC");
  return { filed, swapToken: /#t=([A-Za-z0-9_-]+)/.exec(rows[0].payload.text)[1] };
}

/* Wrap the installed adapter so a test can interpose at an exact query, in and out of
   transactions alike (the rights-deletion.test.mjs pattern), keeping the transaction's
   own runner so an interposition can also land inside a transaction. */
function wrapAdapter(db) {
  const state = { inTx: false, txQuery: null, onQuery: null };
  const wrap = (fn) => async (text, params) => {
    const out = await fn(text, params);
    if (state.onQuery) await state.onQuery({ text, params, inTx: state.inTx, txQuery: state.txQuery, db });
    return out;
  };
  useAdapter({
    kind: db.kind,
    query: wrap(db.query),
    transaction: (fn) => {
      state.inTx = true;
      return db.transaction(async (t) => {
        const wq = wrap(t.query);
        state.txQuery = wq;
        return fn({ query: wq });
      }).finally(() => { state.inTx = false; state.txQuery = null; });
    },
    exec: db.exec, end: db.end,
  });
  return state;
}

test("a claim counts the delivery as started before any outcome is recorded, and a recorded success clears the count", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  const slow = {
    url: "https://connect.example.test", keyId: "k", secret: "s".repeat(40),
    fetch: async (_url, init) => { await sleep(400); const body = JSON.parse(init.body); return { json: async () => ({ ok: true, ref: body.ref, stored: "new" }) }; },
  };
  useConnect(slow);
  const run = deliverOnce();
  let mid = null;
  for (let i = 0; i < 50 && !mid; i++) {
    const row = await one("SELECT state, attempts, claim_token FROM outbox WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
    if (row.claim_token) mid = row; else await sleep(50);
  }
  assert.ok(mid, "the row is claimed while the send is in flight");
  assert.equal(mid.state, "pending", "no outcome is recorded yet");
  assert.equal(mid.attempts, 1, "the claim itself counts the start, so a worker stopping here leaves a started marker");
  await run;
  const done = await one("SELECT state, attempts FROM outbox WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  assert.equal(done.state, "sent");
  assert.equal(done.attempts, 0, "a recorded success clears the count of unresolved starts");
  useConnect(null);
});

test("a deletion treats a started-but-unrecorded delivery (a claim token still standing, no attempts) as an unknown outcome", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  /* A worker claimed the row and stopped before recording anything: the claim token
   * stands and its time has run out — the shape a claim made before claims counted
   * attempts leaves behind. */
  await q("UPDATE outbox SET claim_until = now() - interval '1 second', claim_token = 'stopped-worker' WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const del = await fileRequest(await sessionFor("avery@example.org"), { kind: "deletion", details: "" });
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "needs-person", "a copy may have left, so the erasure waits for a person");
  assert.deepEqual(done.outcome.unknownRefs, [sub.ref]);
});

test("identity matching follows each submission's own form definition, not a site-wide key set", async () => {
  await freshServer();
  useConnect(null);
  const def = {
    key: "other-form", version: 1, title: "Other Form",
    sections: [{ id: "s1", title: "About", questions: [
      { id: "email", type: "short", label: "Anything" },
      { id: "contact_email", type: "email", label: "Your email" },
    ] }],
  };
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('other-form', 1, $1::jsonb, 'test')", [JSON.stringify(def)]);
  const ins = (ref, answers) => q(
    "INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous) VALUES ($1, 'other-form', 1, $2, $3::jsonb, false)",
    [ref, `idem-${ref}`, JSON.stringify(answers)]);
  await ins("OTH-TEXT-ONLY", { email: "avery@example.org" });
  await ins("OTH-EMAIL-Q", { contact_email: "avery@example.org", email: "someone else's words" });
  const matched = await submissionsForAddress("avery@example.org");
  assert.deepEqual(matched.map((s) => s.ref), ["OTH-EMAIL-Q"],
    "an address typed into another form's text question does not make the submission the address's record");
});

test("the access-copy fallback carries non-string answers when no definition can be resolved", async () => {
  await freshServer();
  useConnect(null);
  await q("INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous) VALUES ('GON-0001', 'gone-form', 9, 'idem-gone', $1::jsonb, false)",
    [JSON.stringify({ email: "avery@example.org", topics: ["Stress", "Sleep"], attendees: 25, projection: true })]);
  const copy = await composeCopy("avery@example.org");
  assert.equal(copy.count, 1);
  assert.match(copy.text, /topics: Stress, Sleep/, "array answers are joined into the copy");
  assert.match(copy.text, /attendees: 25/, "number answers are stringified into the copy");
  assert.match(copy.text, /projection: true/, "boolean answers are stringified into the copy");
});

test("a swap rewrites only the submission's email-typed fields; an address repeated in a text answer is left alone", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed({ group_notes: "avery@example.org" });
  const { filed, swapToken } = await fileCorrection();
  await exchange(swapToken, { origin: ORIGIN });
  const req = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "done");
  assert.equal(req.outcome.changed, 1, "only the email field counts as changed");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery.new@example.org");
  assert.equal(answers.group_notes, "avery@example.org", "the free-text answer that repeats the address is the person's words, not the record's address");
});

test("a swap blocks on a live claim of any delivery kind, not only a claimed access copy", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seed();
  await q("UPDATE outbox SET claim_until = now() + interval '120 seconds', claim_token = 'ingest-worker' WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id]);
  const { filed, swapToken } = await fileCorrection();
  await exchange(swapToken, { origin: ORIGIN });
  const req = await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "processing", "the correction waits while an ingest claim is live");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery@example.org", "no record is re-addressed under a live claim");
});

test("the swapExpired transition does not overwrite a request another path completed", async () => {
  const db = await freshServer();
  useConnect(null);
  await seed();
  const { filed } = await fileCorrection();
  await q("UPDATE rights_tokens SET expires_at = now() - interval '1 minute' WHERE request_id = $1 AND purpose = 'swap'", [filed.id]);
  const state = wrapAdapter(db);
  let fired = false;
  state.onQuery = async ({ text, inTx, db: raw }) => {
    if (fired || inTx || !text.includes("FROM rights_tokens WHERE request_id")) return;
    fired = true;
    await raw.query("UPDATE rights_requests SET state = 'done', outcome = $2::jsonb WHERE id = $1",
      [filed.id, JSON.stringify({ swap: "done", changed: 1 })]);
  };
  const after = await processRequest(filed.id, { origin: ORIGIN });
  assert.equal(fired, true);
  assert.equal(after.state, "done", "the completed state stands");
  assert.equal(after.outcome.swap, "done", "the completed outcome is not overwritten with the expired one");
});

test("the swap-awaiting outcome does not overwrite a request another path completed", async () => {
  const db = await freshServer();
  useConnect(null);
  await seed();
  const filed = await fileRequest(await sessionFor("avery@example.org"),
    { kind: "correction", details: "Please use avery.new@example.org instead." });
  const state = wrapAdapter(db);
  let fired = false;
  state.onQuery = async ({ text, inTx, db: raw }) => {
    if (fired || inTx || !text.includes("INSERT INTO rights_tokens")) return;
    fired = true;
    await raw.query("UPDATE rights_requests SET state = 'done', outcome = $2::jsonb WHERE id = $1",
      [filed.id, JSON.stringify({ swap: "done", changed: 1 })]);
  };
  const after = await processRequest(filed.id, { origin: ORIGIN });
  assert.equal(fired, true);
  assert.equal(after.state, "done", "the completed state stands");
  assert.equal(after.outcome.swap, "done", "the awaiting outcome is not written over the completed one");
});

test("a deletion's deletes skip a record re-addressed after the selection, at the point of deletion", async () => {
  const db = await freshServer();
  useConnect(null);
  const sub = await seed();
  const del = await fileRequest(await sessionFor("avery@example.org"), { kind: "deletion", details: "" });
  const state = wrapAdapter(db);
  let fired = false;
  state.onQuery = async ({ text, inTx, txQuery }) => {
    if (fired || !inTx || !txQuery || !text.includes("claim_token IS NOT NULL")) return;
    fired = true;
    /* A correction's re-addressing, landing inside this transaction after the
     * selection read: the record now belongs to the new address. */
    await txQuery("UPDATE submissions SET answers = jsonb_set(answers, '{email}', '\"avery.new@example.org\"') WHERE id = $1", [sub.id]);
  };
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(fired, true);
  assert.equal(done.state, "done");
  assert.equal(done.outcome.purged, 0, "nothing was purged: the only record no longer belongs to the address");
  const kept = await one("SELECT answers FROM submissions WHERE id = $1", [sub.id]);
  assert.ok(kept, "the re-addressed record survives the deletion");
  assert.equal(kept.answers.email, "avery.new@example.org");
});

test("a deletion purges a record selected under an archived form's own email question, at the point of deletion too", async () => {
  await freshServer();
  useConnect(null);
  /* The form exists only as an archived definition, and its email question
   * (contact_email) appears in no shipped form: the selection matches the record
   * under its own form's key, and the point-of-deletion re-check must recognise
   * the same ownership — a site-wide key set would exclude the record there and
   * leave it behind a completed deletion. startRequest needs a shipped-form
   * record under the address to mail the link, so one stands beside it. */
  const keeper = await seed();
  const def = {
    key: "other-form", version: 1, title: "Other Form",
    sections: [{ id: "s1", title: "About", questions: [
      { id: "email", type: "short", label: "Anything" },
      { id: "contact_email", type: "email", label: "Your email" },
    ] }],
  };
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('other-form', 1, $1::jsonb, 'test')", [JSON.stringify(def)]);
  const archived = await one(
    `INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous)
     VALUES ('OTH-DEL-1', 'other-form', 1, 'idem-oth-del-1', $1::jsonb, false) RETURNING id`,
    [JSON.stringify({ contact_email: "avery@example.org", email: "words in a text box" })]);
  await q("INSERT INTO submission_events (submission_id, actor, kind, detail) VALUES ($1, 'system', 'received', '{}'::jsonb)", [archived.id]);

  const del = await fileRequest(await sessionFor("avery@example.org"), { kind: "deletion", details: "" });
  const done = await processRequest(del.id, { origin: ORIGIN });
  assert.equal(done.state, "done");
  assert.equal(done.outcome.purged, 2, "both records under the address are purged, the archived-form one included");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [archived.id])).n, 0,
    "the archived-form record is deleted, not left behind the completion notice");
  assert.equal((await one("SELECT count(*)::int AS n FROM submission_events WHERE submission_id = $1", [archived.id])).n, 0,
    "its history is deleted with it");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [keeper.id])).n, 0);
});

test("the reference of a filed request is recoverable from its spent session, through the session route", async () => {
  await freshServer();
  useConnect(null);
  await seed();
  const session = await sessionFor("avery@example.org");
  const filed = await fileRequest(session, { kind: "access", details: "" });
  assert.equal(await filedRefForSession(session), filed.ref, "the spent session still names its filing's reference");
  assert.equal(await filedRefForSession("not-a-session"), null);
  const res = await handle(new Request(`${ORIGIN}/api/rights/session`, { headers: { accept: "application/json", cookie: `__Host-bss_rights=${session}` } }), ip(9));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.verified, false, "a spent session does not verify a new filing");
  assert.equal(body.filedRef, filed.ref, "the session answer carries the filed reference for recovery");
});
