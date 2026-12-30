/* Q-1485 — rights mail/token handling (PR #14, T14-36–T14-40), against a fresh PGlite
 * database and a fake Connect. Every person and address here is made up. No token or
 * secret value is ever printed: tokens are generated in-test and used only as inputs. */

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { freshServer, ORIGIN } from "./helpers.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { many, one, q } from "../netlify/lib/db.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { deliverRightsMail, exchange, processRequest, processPendingRights, completeRequest } from "../netlify/lib/rights.mjs";

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, s) => b64u(crypto.createHmac("sha256", key).update(s).digest());

/* A fake Connect that checks every call's signature the way Connect does and answers the
 * mail action, deduping by dedupe key the way Connect does. */
function fakeConnect() {
  const keyId = "q1485-test-key";
  const secret = "q1485-test-service-secret-made-up-for-this-file";
  const ssoSecret = "q1485-test-sso-secret-made-up-for-this-file-too";
  const seenNonces = new Set();
  const fake = { mailed: [] };
  async function fetch(href, init) {
    const u = new URL(href);
    assert.equal(u.origin, "http://connect.test");
    const h = new Headers(init.headers);
    const ts = h.get("x-public-timestamp"), nonce = h.get("x-public-nonce");
    const base = `${ts}\n${nonce}\nPOST\n/api\n${crypto.createHash("sha256").update(init.body).digest("hex")}`;
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const unknown = () => reply({ ok: false, error: "Unknown action." });
    if (h.get("x-public-key-id") !== keyId) return unknown();
    if (h.get("x-public-signature") !== hmac(secret, base)) return unknown();
    if (Math.abs(Date.now() / 1000 - Number(ts)) > 300 || seenNonces.has(nonce)) return unknown();
    seenNonces.add(nonce);
    const body = JSON.parse(init.body);
    if (body.action === "publicRightsMail") {
      const again = fake.mailed.some((m) => m.dedupeKey === body.dedupeKey);
      if (!again) fake.mailed.push(body);
      return reply({ ok: true, messageId: `m-${fake.mailed.length}`, sent: again ? "already" : "new" });
    }
    return unknown();
  }
  fake.cfg = { url: "http://connect.test", keyId, secret, ssoSecret, fetch, statusCheck: false };
  return fake;
}

afterEach(() => { useConnect(null); delete process.env.RECEIPT_SENDER; });

let seq = 0;
async function seedSubmission(address = "avery@example.org") {
  seq += 1;
  const row = await one(
    `INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous)
     VALUES ($1, 'workshop-request', 1, $2, $3::jsonb, false) RETURNING id, ref`,
    [`WS-Q1485-${seq}`, `idem-q1485-${seq}`, JSON.stringify({ email: address, name: "Avery Example" })]);
  return row;
}

async function seedRequest({ kind = "access", address = "avery@example.org", details = "", state = "processing", outcome = {}, noticeState = "none", noticeCustom = null, createdAt = null } = {}) {
  seq += 1;
  return one(
    `INSERT INTO rights_requests (ref, kind, address, details, state, outcome, notice_state, notice_custom, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, coalesce($9::timestamptz, now())) RETURNING *`,
    [`RR-Q1485-${seq}`, kind, address, details, state, JSON.stringify(outcome), noticeState, noticeCustom, createdAt]);
}

async function seedNoticeRow(request, { template = "notice" } = {}) {
  return one(
    `INSERT INTO outbox (kind, submission_id, dedupe_key, state, payload)
     VALUES ('mail.rights', NULL, $1, 'pending', $2::jsonb) RETURNING *`,
    [`rights:${request.ref}:${template}`, JSON.stringify({ template, to: request.address, subject: "Your records request", text: "Notice body.", requestRef: request.ref })]);
}

test("T14-36: a recovery pass reaches newer requests behind a full page of waiting ones", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  /* Twenty-one corrections waiting on live swap links, all older than one access request. */
  for (let i = 0; i < 21; i++) {
    const at = new Date(Date.now() - (30 - i) * 60_000).toISOString();
    const r = await seedRequest({ kind: "correction", outcome: { swap: "awaiting", newAddress: "avery.new@example.org" }, createdAt: at });
    await q("INSERT INTO rights_tokens (token_hash, purpose, address, request_id, expires_at) VALUES ($1, 'swap', $2, $3, now() + interval '1 day')",
      [sha256(`waiting-token-${i}`), "avery.new@example.org", r.id]);
  }
  const access = await seedRequest({ kind: "access", createdAt: new Date().toISOString() });
  await processPendingRights({ origin: ORIGIN });
  const after = await one("SELECT state FROM rights_requests WHERE id = $1", [access.id]);
  assert.equal(after.state, "done", "the newer access request is processed in the same pass, not starved behind the waiting page");
});

test("T14-37: when recording a sent notice fails, the mail row stays retryable and the retry finishes the request", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const req = await seedRequest({ state: "done", noticeState: "queued" });
  const row = await seedNoticeRow(req);
  /* Inject a failure into the notice-recording update only. */
  await q(`CREATE OR REPLACE FUNCTION q1485_fail_notice() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'injected notice failure'; END; $fn$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER q1485_fail_notice BEFORE UPDATE OF notice_state ON rights_requests FOR EACH ROW EXECUTE FUNCTION q1485_fail_notice()`);
  await deliverRightsMail();
  const stuck = await one("SELECT state FROM outbox WHERE id = $1", [row.id]);
  assert.notEqual(stuck.state, "sent", "a row whose notice was never recorded is not left marked sent");
  const midReq = await one("SELECT notice_state FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(midReq.notice_state, "queued");
  await q("DROP TRIGGER q1485_fail_notice ON rights_requests");
  await q("UPDATE outbox SET next_at = now() - interval '1 minute' WHERE id = $1", [row.id]);
  await deliverRightsMail();
  const doneRow = await one("SELECT state FROM outbox WHERE id = $1", [row.id]);
  assert.equal(doneRow.state, "sent");
  assert.equal(fake.mailed.length, 1, "the retry does not mail a second copy (Connect dedupes by key)");
  const doneReq = await one("SELECT notice_state, address FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(doneReq.notice_state, "sent");
  assert.equal(doneReq.address, null, "the finished request gives up its address on the retry");
});

test("T14-38: a swap link is not spent when the swap it authorises fails, and the retry completes it", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seedSubmission();
  const req = await seedRequest({ kind: "correction", outcome: { swap: "awaiting", newAddress: "avery.new@example.org" } });
  const raw = b64u(crypto.randomBytes(24));
  await q("INSERT INTO rights_tokens (token_hash, purpose, address, request_id, expires_at) VALUES ($1, 'swap', $2, $3, now() + interval '1 day')",
    [sha256(raw), "avery.new@example.org", req.id]);
  /* Inject a failure into the request-completion update inside the swap. */
  await q(`CREATE OR REPLACE FUNCTION q1485_fail_req() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'injected swap failure'; END; $fn$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER q1485_fail_req BEFORE UPDATE ON rights_requests FOR EACH ROW EXECUTE FUNCTION q1485_fail_req()`);
  await assert.rejects(() => exchange(raw, { origin: ORIGIN }), "the failed swap surfaces as an error");
  const token = await one("SELECT used_at FROM rights_tokens WHERE token_hash = $1", [sha256(raw)]);
  assert.equal(token.used_at, null, "the link is not spent by an operation that did not complete");
  await q("DROP TRIGGER q1485_fail_req ON rights_requests");
  const out = await exchange(raw, { origin: ORIGIN });
  assert.equal(out?.kind, "swap", "the same link retries successfully");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery.new@example.org");
  const done = await one("SELECT state FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(done.state, "done");
});

test("P19-25: a swap whose completion fails leaves the records under the old address, and the retry changes them once", async () => {
  await freshServer();
  useConnect(null);
  const sub = await seedSubmission();
  const req = await seedRequest({ kind: "correction", outcome: { swap: "awaiting", newAddress: "avery.new@example.org" } });
  const raw = b64u(crypto.randomBytes(24));
  await q("INSERT INTO rights_tokens (token_hash, purpose, address, request_id, expires_at) VALUES ($1, 'swap', $2, $3, now() + interval '1 day')",
    [sha256(raw), "avery.new@example.org", req.id]);
  await q(`CREATE OR REPLACE FUNCTION q1485_fail_req2() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'injected swap completion failure'; END; $fn$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER q1485_fail_req2 BEFORE UPDATE ON rights_requests FOR EACH ROW EXECUTE FUNCTION q1485_fail_req2()`);
  await assert.rejects(() => exchange(raw, { origin: ORIGIN }), /injected swap completion failure/);
  const mid = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(mid.email, "avery@example.org", "the address change rolled back with the failed completion");
  await q("DROP TRIGGER q1485_fail_req2 ON rights_requests");
  const out = await exchange(raw, { origin: ORIGIN });
  assert.equal(out?.kind, "swap");
  const after = await one("SELECT answers FROM submissions WHERE id = $1", [sub.id]);
  assert.equal(after.answers.email, "avery.new@example.org");
  const done = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(done.state, "done");
  assert.equal(done.outcome.changed, 1, "the retry records the change it actually made, not zero");
});

test("P19-52: a swap leaves a record an earlier correction already moved, and does not count it", async () => {
  await freshServer();
  useConnect(null);
  const moved = await seedSubmission();
  const kept = await seedSubmission();
  const req = await seedRequest({ kind: "correction", outcome: { swap: "awaiting", newAddress: "avery.new@example.org" } });
  /* An earlier correction for the same address lands first on one record. */
  await q("UPDATE submissions SET answers = jsonb_set(answers, '{email}', '\"avery.other@example.org\"') WHERE id = $1", [moved.id]);
  const raw = b64u(crypto.randomBytes(24));
  await q("INSERT INTO rights_tokens (token_hash, purpose, address, request_id, expires_at) VALUES ($1, 'swap', $2, $3, now() + interval '1 day')",
    [sha256(raw), "avery.new@example.org", req.id]);
  const out = await exchange(raw, { origin: ORIGIN });
  assert.equal(out?.kind, "swap");
  const movedAfter = (await one("SELECT answers FROM submissions WHERE id = $1", [moved.id])).answers;
  assert.equal(movedAfter.email, "avery.other@example.org", "the earlier correction's address stands");
  const keptAfter = (await one("SELECT answers FROM submissions WHERE id = $1", [kept.id])).answers;
  assert.equal(keptAfter.email, "avery.new@example.org", "the record still carrying the old address is corrected");
  const done = await one("SELECT outcome FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(done.outcome.changed, 1, "only the record this swap actually changed is counted");
  /* The committing update itself carries the ownership predicate, so a record whose
   * address moves between this swap's read and its write is left alone, not overwritten
   * back — the race a sequential test cannot interleave on one connection. */
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const src = fs.readFileSync(path.join(root, "netlify/lib/rights.mjs"), "utf8");
  const swapFn = src.slice(src.indexOf("async function applySwap"), src.indexOf("/* The backstop pass"));
  assert.match(swapFn, /UPDATE submissions SET answers = \$2::jsonb WHERE id = \$1\s+AND EXISTS \(SELECT 1 FROM jsonb_each_text\(answers\) e WHERE e\.key = ANY\(\$3::text\[\]\) AND lower\(e\.value\) = \$4\)/, "the swap's update re-checks that the record still carries the original address");
});

test("T14-38: a verify link is not spent when creating its session fails, and the retry succeeds", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  const raw = b64u(crypto.randomBytes(24));
  await q("INSERT INTO rights_tokens (token_hash, purpose, address, expires_at) VALUES ($1, 'verify', $2, now() + interval '1 day')",
    [sha256(raw), "avery@example.org"]);
  await q(`CREATE OR REPLACE FUNCTION q1485_fail_sess() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'injected session failure'; END; $fn$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER q1485_fail_sess BEFORE INSERT ON rights_sessions FOR EACH ROW EXECUTE FUNCTION q1485_fail_sess()`);
  await assert.rejects(() => exchange(raw, { origin: ORIGIN }));
  const token = await one("SELECT used_at FROM rights_tokens WHERE token_hash = $1", [sha256(raw)]);
  assert.equal(token.used_at, null, "the link is not spent by a session that was never created");
  await q("DROP TRIGGER q1485_fail_sess ON rights_sessions");
  const out = await exchange(raw, { origin: ORIGIN });
  assert.equal(out?.kind, "verify", "the same link retries successfully");
  assert.ok(out.session, "the retry returns a session");
});

test("T14-39: a mail run landing between the copy queueing and the request transition cannot lose the sent state", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  await seedSubmission();
  const req = await seedRequest({ kind: "access" });
  /* A concurrent delivery run, triggered at the moment the queued copy spoils the
   * next-due note (queueMail's last step): it sends the copy and records the notice
   * while processRequest is still between queueing and transitioning. */
  const base = memoryStore();
  let armed = false;
  useStore({
    kind: "memory",
    async get(k) { return base.get(k); },
    async set(k, v) {
      await base.set(k, v);
      if (armed && k === "notes/outbox-next") { armed = false; await deliverRightsMail(); }
    },
  });
  armed = true;
  await processRequest(req.id, { origin: ORIGIN });
  const after = await one("SELECT state, notice_state, address FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(after.state, "done");
  assert.equal(after.notice_state, "sent", "the sent acknowledgement is not overwritten back to queued");
  assert.equal(after.address, null, "the finished request gives up its address");
  assert.equal(fake.mailed.filter((m) => m.template === "public.rights.copy").length, 1, "the copy was mailed exactly once");
});

test("T14-40: finishing a request clears the address from its free-text fields as well as its address column", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const req = await seedRequest({
    state: "done", noticeState: "queued",
    details: "Please write to avery@example.org about my records.",
    noticeCustom: "We wrote to avery@example.org today.",
    outcome: { newAddress: "avery.new@example.org", submissions: 1 },
  });
  await seedNoticeRow(req);
  await deliverRightsMail();
  const after = await one("SELECT address, details, notice_custom, outcome FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(after.address, null);
  assert.ok(!String(after.details || "").includes("avery@example.org"), "the person's own words no longer hold the address");
  assert.ok(!String(after.notice_custom || "").includes("avery@example.org"), "the director's notice words no longer hold the address");
  assert.equal(after.outcome.newAddress, undefined, "the outcome's new address is still removed, as before");
});

test("P19-4: a director's completion queues its notice in the same transaction as the completion", async () => {
  await freshServer();
  useConnect(null);
  const req = await seedRequest({ kind: "deletion", state: "needs-person" });
  /* Inject a failure into the completion update: before the fix the notice insert had
   * already committed on its own, leaving a sendable notice for a request that was never
   * completed; inside one transaction the failure rolls the notice back with it. */
  await q(`CREATE OR REPLACE FUNCTION q1485_fail_complete() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION 'injected completion failure'; END; $fn$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER q1485_fail_complete BEFORE UPDATE ON rights_requests FOR EACH ROW EXECUTE FUNCTION q1485_fail_complete()`);
  await assert.rejects(() => completeRequest(req.id, { sub: "u-test-0001" }, {}), /injected completion failure/);
  const mid = await one("SELECT state FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(mid.state, "needs-person", "the failed completion leaves the request waiting");
  const orphan = await one("SELECT count(*)::int AS n FROM outbox WHERE kind = 'mail.rights' AND dedupe_key = $1", [`rights:${req.ref}:notice`]);
  assert.equal(orphan.n, 0, "no notice row survives a completion that did not commit");
  await q("DROP TRIGGER q1485_fail_complete ON rights_requests");
  const done = await completeRequest(req.id, { sub: "u-test-0001" }, {});
  assert.equal(done.state, "done");
  const rows = await many("SELECT id FROM outbox WHERE kind = 'mail.rights' AND dedupe_key = $1", [`rights:${req.ref}:notice`]);
  assert.equal(rows.length, 1, "the retry queues exactly one notice");
});

test("Q-2482: a rights mail row parked in stuck is claimed only by a forced run", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const req = await seedRequest({ state: "done", noticeState: "queued" });
  const row = await seedNoticeRow(req);
  await q("UPDATE outbox SET state = 'stuck', attempts = 5, next_at = now() + interval '1 hour' WHERE id = $1", [row.id]);
  const plain = await deliverRightsMail();
  assert.equal(plain.sent, 0, "an ordinary run does not claim a stuck row");
  assert.equal((await one("SELECT state FROM outbox WHERE id = $1", [row.id])).state, "stuck");
  const forced = await deliverRightsMail({ force: true });
  assert.equal(forced.sent, 1, "a forced run claims the stuck row");
  assert.equal((await one("SELECT state FROM outbox WHERE id = $1", [row.id])).state, "sent");
  assert.equal(fake.mailed.length, 1, "the stuck row is mailed exactly once");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const deliver = fs.readFileSync(path.join(root, "netlify/lib/deliver.mjs"), "utf8");
  const forcedBlock = deliver.slice(deliver.indexOf("const receiptsR"), deliver.indexOf("const parts"));
  assert.match(forcedBlock, /deliverRightsMail\(\{ limit, force: true \}\)/, "the outbox forced run (Try again) includes rights mail");
});
