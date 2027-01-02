/* Records requests on the public site (netlify/lib/rights.mjs, rights-page.mjs, and the router's
   rights routes), end to end against a fresh PGlite database and a fake Connect. The fake checks
   every call's signature the way Connect does and answers its sign-in, ingest and mail actions;
   nothing here reaches Connect, Google or any mail service. Avery Example and every answer are
   made up. */

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { handlePage } from "../netlify/lib/pages.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { serverContent, useContent } from "../netlify/lib/content.mjs";
import { many, one, q } from "../netlify/lib/db.mjs";
import { deliverOnce, deliveriesSettled } from "../netlify/lib/deliver.mjs";
import { startRequest, exchange, fileRequest, processRequest, deliverRightsMail, RIGHTS_PATH } from "../netlify/lib/rights.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONNECT = "http://connect.test";
const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (fn, tries = 60) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(25); } throw new Error("the expected state never arrived"); };

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, s) => b64u(crypto.createHmac("sha256", key).update(s).digest());
const sortedJson = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));

/* A fake Connect: sign-in notes signed like Connect's, one stored copy per ingest ref, one
   message per mail dedupe key (receipts, notices and rights mail alike). */
function fakeConnect({ scopes = ["forms.read:*", "site.edit", "site.publish"] } = {}) {
  const keyId = "rights-test-key";
  const secret = "rights-test-service-secret-made-up-for-this-file";
  const ssoSecret = "rights-test-sso-secret-made-up-for-this-file-too";
  const codes = new Map(), seenNonces = new Set();
  const fake = {
    scopes, stored: new Map(), mailed: [],
    approve(location) {
      const u = new URL(location);
      const f = new URLSearchParams(u.hash.slice(1));
      const code = b64u(crypto.randomBytes(24));
      codes.set(code, { client: f.get("client"), challenge: f.get("challenge"), redirect: f.get("redirect"), nonce: f.get("nonce"), used: false });
      return { code, state: f.get("state") };
    },
  };
  async function fetch(href, init) {
    const u = new URL(href);
    assert.equal(u.origin, CONNECT);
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
    if (body.action === "publicSsoToken") {
      const c = codes.get(body.code);
      if (!c || c.used || body.client !== c.client || body.redirect !== c.redirect) return unknown();
      if (b64u(crypto.createHash("sha256").update(body.verifier).digest()) !== c.challenge) return unknown();
      c.used = true;
      const now = Math.floor(Date.now() / 1000);
      const assertion = { v: 1, iss: CONNECT, aud: "badgersupports-public", iat: now, exp: now + 120, nonce: c.nonce, sub: "u-test-0001", name: "Robin Example", active: true, scopes: fake.scopes };
      return reply({ ok: true, assertion, sig: hmac(ssoSecret, sortedJson(assertion)) });
    }
    if (body.action === "publicSsoStatus") {
      if (body.client !== "badgersupports-public" || typeof body.sub !== "string" || typeof body.nonce !== "string") return unknown();
      const now = Math.floor(Date.now() / 1000);
      const on = body.sub === "u-test-0001";
      const assertion = { v: 1, iss: CONNECT, aud: "badgersupports-public", iat: now, exp: now + 120, nonce: body.nonce, sub: body.sub, name: on ? "Robin Example" : "", active: on, scopes: on ? fake.scopes : [] };
      return reply({ ok: true, assertion, sig: hmac(ssoSecret, sortedJson(assertion)) });
    }
    if (body.action === "publicFormIngest") {
      const stored = fake.stored.has(body.ref) ? "already" : "new";
      fake.stored.set(body.ref, body);
      return reply({ ok: true, ref: body.ref, stored });
    }
    if (body.action === "publicReceipt" || body.action === "publicNotify" || body.action === "publicRightsMail") {
      const again = fake.mailed.some((m) => m.dedupeKey === body.dedupeKey);
      if (!again) fake.mailed.push(body);
      return reply({ ok: true, messageId: `m-${fake.mailed.length}`, sent: again ? "already" : "new" });
    }
    return unknown();
  }
  fake.cfg = { url: CONNECT, keyId, secret, ssoSecret, fetch, statusCheck: false };
  return fake;
}

const get = (pathname, { cookie, json = true } = {}) => new Request(ORIGIN + pathname, { headers: { ...(json ? { accept: "application/json" } : { accept: "text/html" }), ...(cookie ? { cookie } : {}) } });
const cookieValue = (res, name) => {
  const c = res.headers.getSetCookie().find((x) => x.startsWith(`${name}=`));
  return c ? c.slice(name.length + 1, c.indexOf(";")) : null;
};
async function signIn(fake) {
  const start = await handle(get("/api/auth/start?return=/staff/", { json: false }), ip());
  const location = start.headers.get("location");
  const { code, state } = fake.approve(location);
  const stateCookie = cookieValue(start, "bss_auth");
  const back = await handle(get(`/api/auth/callback?state=${state}&code=${code}`, { cookie: `bss_auth=${stateCookie}`, json: false }), ip());
  const session = cookieValue(back, "bss_staff");
  assert.ok(session, "sign-in returns a staff session");
  return `bss_staff=${session}`;
}

afterEach(() => { useConnect(null); delete process.env.RECEIPT_SENDER; });

/* One workshop submission from Avery, with its outbox rows waiting (Connect not yet set up). */
async function seedSubmission(over = {}) {
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(over)), ip(7));
  assert.equal(res.status, 200);
  await deliveriesSettled();
  const sub = await one("SELECT id, ref FROM submissions ORDER BY id DESC LIMIT 1");
  assert.ok(sub, "the seed submission is stored");
  return sub;
}

/* The token a link mail carries. While mail is held it stands in the outbox row's payload;
   once a sender exists the row is sent and its payload cut back, and the token stands in the
   copy the fake Connect was handed instead. */
const linkTokenFor = async (address, fake = null) => {
  if (fake) {
    const mail = await until(async () => fake.mailed.find((m) => m.template === "public.rights.link" && m.to === address) || null);
    return /#t=([A-Za-z0-9_-]+)/.exec(mail.text)[1];
  }
  const row = await until(async () => (await many("SELECT payload FROM outbox WHERE kind = 'mail.rights' AND payload->>'template' = 'link' AND payload->>'to' = $1 ORDER BY id DESC", [address]))[0] || null);
  const m = /#t=([A-Za-z0-9_-]+)/.exec(row.payload.text);
  assert.ok(m, "the link mail carries its token in the address fragment");
  return m[1];
};

/* Start at the page's own API and trade the emailed link in, through the router. */
async function verifiedCookie(address, fake = null) {
  const res = await handle(post("/api/rights/start", { email: address }), ip(3));
  assert.equal(res.status, 200);
  const token = await linkTokenFor(address, fake);
  const swap = await handle(post("/api/rights/exchange", { token }), ip(3));
  assert.equal(swap.status, 200);
  const cookie = cookieValue(swap, "__Host-bss_rights");
  assert.ok(cookie, "the exchange sets the request session cookie");
  return { cookie: `__Host-bss_rights=${cookie}`, token };
}

test("the start answer is identical whether or not the address has records, and only a matching address is mailed", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  const withRecords = await handle(post("/api/rights/start", { email: "avery@example.org" }), ip(1));
  const without = await handle(post("/api/rights/start", { email: "nobody@example.org" }), ip(2));
  assert.equal(withRecords.status, 200);
  assert.equal(without.status, 200);
  assert.deepEqual(await withRecords.json(), await without.json());
  await until(async () => (await one("SELECT count(*)::int AS n FROM outbox WHERE kind = 'mail.rights'")).n === 1);
  await sleep(150);
  const rows = await many("SELECT payload->>'to' AS to FROM outbox WHERE kind = 'mail.rights'");
  assert.deepEqual(rows.map((r) => r.to), ["avery@example.org"], "a link goes only to the address with records");
});

test("an address typed into someone else's free-text answer is not that person's record", async () => {
  await freshServer();
  useConnect(null);
  /* Avery's own email answer is avery@example.org; the group notes name a third party's
   * address as the whole answer. The third party must get no link and no records. */
  await seedSubmission({ group_notes: "victim@example.org" });
  const res = await handle(post("/api/rights/start", { email: "victim@example.org" }), ip(5));
  assert.equal(res.status, 200);
  await sleep(200);
  const n = await one("SELECT count(*)::int AS n FROM outbox WHERE kind = 'mail.rights'");
  assert.equal(n.n, 0, "no link is mailed for an address that is only a free-text mention");
});

test("an address is sent at most three links a day", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  for (let i = 0; i < 4; i++) await startRequest("avery@example.org", { origin: ORIGIN });
  const n = await one("SELECT count(*)::int AS n FROM outbox WHERE kind = 'mail.rights'");
  assert.equal(n.n, 3);
});

test("filing without a verified session is refused, and a spent session cannot file twice", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  const refused = await handle(post("/api/rights/file", { kind: "access", details: "" }), ip(4));
  assert.equal(refused.status, 401);
  const { cookie } = await verifiedCookie("avery@example.org");
  const filed = await handle(post("/api/rights/file", { kind: "access", details: "" }, { headers: { cookie } }), ip(4));
  assert.equal(filed.status, 200);
  const again = await handle(post("/api/rights/file", { kind: "access", details: "" }, { headers: { cookie } }), ip(4));
  assert.equal(again.status, 401, "filing spends the session");
  const used = await exchange((await linkTokenFor("avery@example.org")).replace(/.$/, "x"), { origin: ORIGIN }).catch(() => null);
  assert.equal(used, null, "a link that was never issued trades for nothing");
});

test("a link trades once: the second trade of the same link fails", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  const { token } = await verifiedCookie("avery@example.org");
  const second = await handle(post("/api/rights/exchange", { token }), ip(3));
  assert.equal(second.status, 400);
});

test("deletion purges the site's own stores, cancels waiting deliveries, and the notice follows", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(null);
  const sub = await seedSubmission();
  await q("INSERT INTO uploads (file_id, form_key, question, name, type, bytes, sha256, data, submission_id) VALUES ('f-rights-1', 'workshop-request', 'notes', 'notes.pdf', 'application/pdf', 4, 'x', '\\x01020304', $1)", [sub.id]);
  const other = await seedSubmission({ email: "someone-else@example.org", name: "Someone Else" });
  const { cookie } = await verifiedCookie("avery@example.org");
  const filed = await handle(post("/api/rights/file", { kind: "deletion", details: "" }, { headers: { cookie } }), ip(4));
  assert.equal(filed.status, 200);
  const req = await until(async () => await one("SELECT * FROM rights_requests WHERE state = 'done'"));
  assert.equal(req.notice_state, "queued");
  assert.equal(await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id]).then((r) => r.n), 0, "the submission is deleted");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [other.id])).n, 1, "another person's submission stands");
  assert.equal((await one("SELECT count(*)::int AS n FROM uploads WHERE submission_id = $1", [sub.id])).n, 0, "its uploaded file is deleted");
  assert.equal((await one("SELECT count(*)::int AS n FROM outbox WHERE submission_id = $1 AND state <> 'cancelled'", [sub.id])).n, 0, "its waiting deliveries are cancelled");
  /* The notice goes out once a verified sender exists, and the stored address is then scrubbed. */
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const sent = await deliverRightsMail();
  assert.ok(sent.sent >= 1);
  const notice = fake.mailed.find((m) => m.action === "publicRightsMail" && m.template === "public.rights.notice");
  assert.ok(notice, "the deletion notice was sent through Connect");
  assert.equal(notice.to, "avery@example.org");
  const after = await one("SELECT address, address_hash FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(after.address, null, "once the notice is sent the request keeps no address");
  assert.ok(after.address_hash, "only its fingerprint stands");
});

test("a deletion whose copy already reached Connect waits for a person, whose finish sends the notice", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const sub = await seedSubmission();
  await deliverOnce(); /* the ingest copy is now in Connect */
  await until(async () => (await one("SELECT state FROM outbox WHERE submission_id = $1 AND kind = 'connect.ingest'", [sub.id])).state === "sent");
  const { cookie } = await verifiedCookie("avery@example.org", fake);
  const filed = await handle(post("/api/rights/file", { kind: "deletion", details: "" }, { headers: { cookie } }), ip(4));
  assert.equal(filed.status, 200);
  const req = await until(async () => await one("SELECT * FROM rights_requests WHERE state = 'needs-person'"));
  assert.equal(req.reason, "delivered");
  assert.deepEqual(req.outcome.deliveredRefs, [sub.ref]);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions WHERE id = $1", [sub.id])).n, 0, "the site's own copies are purged; the delivered copy is what waits for a person");
  /* The staff surface: refused without the scope, listed with it, finished with custom words. */
  const staff = await signIn(fake);
  const list = await handle(get("/api/staff/rights", { cookie: staff }), ip());
  assert.equal(list.status, 200);
  const listed = (await list.json()).waiting;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].address, "avery@example.org");
  const done = await handle(post("/api/staff/rights/complete", { id: req.id, customNotice: "Your records were deleted from this website. The copy already held in our internal system was deleted by hand today." }, { headers: { cookie: staff } }), ip());
  assert.equal(done.status, 200);
  const finished = await one("SELECT state, handled_by FROM rights_requests WHERE id = $1", [req.id]);
  assert.equal(finished.state, "done");
  assert.equal(finished.handled_by, "u-test-0001");
  await deliverRightsMail();
  const notice = fake.mailed.find((m) => m.template === "public.rights.notice");
  assert.ok(notice, "the finish queues the notice");
  assert.match(notice.text, /deleted by hand today/, "the director's own words replace the standard notice body");
});

test("the staff rights routes refuse a session without the publish scope", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["forms.read:*"] });
  useConnect(fake.cfg);
  const anon = await handle(get("/api/staff/rights"), ip());
  assert.equal(anon.status, 401);
  const staff = await signIn(fake);
  const refused = await handle(get("/api/staff/rights", { cookie: staff }), ip());
  assert.equal(refused.status, 403);
});

test("access assembles the copy and mails it to the verified address; the page shows nothing of it", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  await seedSubmission();
  await seedSubmission({ group_notes: "A second made-up request." });
  const session = await exchange(await (async () => { await startRequest("avery@example.org", { origin: ORIGIN }); return linkTokenFor("avery@example.org", fake); })(), { origin: ORIGIN });
  const filed = await fileRequest(session.session, { kind: "access", details: "" });
  const replyKeys = Object.keys(filed).sort();
  assert.deepEqual(replyKeys, ["id", "ref"], "filing answers with a reference and nothing about the records");
  await processRequest(filed.id, { origin: ORIGIN });
  const req = await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "done");
  await deliverRightsMail();
  const copy = fake.mailed.find((m) => m.template === "public.rights.copy");
  assert.ok(copy, "the copy was mailed");
  assert.equal(copy.to, "avery@example.org");
  assert.match(copy.text, /Request a Workshop/, "the copy names the form");
  assert.match(copy.text, /First workshop for the group\./, "the copy carries the person's answers");
  assert.match(copy.text, /A second made-up request\./, "every submission for the address is in the copy");
});

test("a correction with a new address in the details swaps it after the new address confirms", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const sub = await seedSubmission();
  await startRequest("avery@example.org", { origin: ORIGIN });
  const session = await exchange(await linkTokenFor("avery@example.org", fake), { origin: ORIGIN });
  const filed = await fileRequest(session.session, { kind: "correction", details: "Please use avery.new@example.org instead." });
  await processRequest(filed.id, { origin: ORIGIN });
  const req = await one("SELECT state, outcome FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "processing");
  assert.equal(req.outcome.swap, "awaiting");
  const swapMailSent = fake.mailed.find((m) => m.template === "public.rights.swap");
  assert.ok(swapMailSent, "the confirmation mail was sent");
  assert.equal(swapMailSent.to, "avery.new@example.org", "the confirmation link goes to the new address");
  const swapToken = /#t=([A-Za-z0-9_-]+)/.exec(swapMailSent.text)[1];
  const out = await exchange(swapToken, { origin: ORIGIN });
  assert.equal(out.kind, "swap");
  const answers = (await one("SELECT answers FROM submissions WHERE id = $1", [sub.id])).answers;
  assert.equal(answers.email, "avery.new@example.org", "the address is corrected in the stored answers");
  const done = await one("SELECT state FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(done.state, "done");
  await deliverRightsMail();
  const notice = fake.mailed.find((m) => m.template === "public.rights.notice");
  assert.ok(notice, "the correction notice was sent");
  assert.equal(notice.to, "avery@example.org", "the notice goes to the address that was verified, not the new one");
});

test("a correction with no new address waits for a person", async () => {
  await freshServer();
  useConnect(null);
  await seedSubmission();
  await startRequest("avery@example.org", { origin: ORIGIN });
  const session = await exchange(await linkTokenFor("avery@example.org"), { origin: ORIGIN });
  const filed = await fileRequest(session.session, { kind: "correction", details: "My name is spelled wrong." });
  await processRequest(filed.id, { origin: ORIGIN });
  const req = await one("SELECT state, reason FROM rights_requests WHERE id = $1", [filed.id]);
  assert.equal(req.state, "needs-person");
  assert.equal(req.reason, "correction");
});

test("the page draws at its unadvertised address, is never indexed, and the address appears nowhere else in the source", async () => {
  await freshServer();
  const c = serverContent();
  useContent({ ...c, assets: { ...c.assets, js: { ...c.assets.js, "rights.js": "/r.js" } } });
  const res = await handlePage(new Request(`${ORIGIN}${RIGHTS_PATH}/`), ip());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-robots-tag") || "", /noindex/);
  const body = await res.text();
  assert.match(body, /Request Your Records/);
  assert.match(body, /Your email address/, "the start step's words are drawn");
  const segment = RIGHTS_PATH.split("/").filter(Boolean)[0];
  const skip = new Set(["rights.mjs", "rights-requests.test.mjs"]);
  const hits = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist" || entry.name === "local") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!skip.has(entry.name) && fs.readFileSync(full, "utf8").includes(segment)) hits.push(path.relative(ROOT, full));
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, [], `the unadvertised segment appears only in rights.mjs (found: ${hits.join(", ")})`);
});

test("the records copy lead and closing line name what the copy actually carries (Q-1445)", () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "text.json"), "utf8"));
  const texts = doc.texts || doc.entries || doc;
  const entry = (key) => {
    const find = (o) => {
      if (!o || typeof o !== "object") return null;
      if (o[key] && typeof o[key] === "object" && typeof o[key].text === "string") return o[key].text;
      for (const v of Object.values(o)) { const r = find(v); if (r !== null) return r; }
      return null;
    };
    return find(texts);
  };
  const intro = entry("rights.mail.copy.intro");
  const end = entry("rights.mail.copy.end");
  assert.ok(intro && end, "both copy lines exist");
  assert.doesNotMatch(intro, /everything this website holds/, "the lead must not promise the files themselves, which are not attached");
  assert.doesNotMatch(end, /everything this website holds/, "the closing line must not promise the files themselves, which are not attached");
  assert.match(intro, /listed by name/, "the lead says files are listed by name");
  assert.match(intro, /not attached/, "the lead says the files themselves are not attached");
  assert.match(end, /listed by name only/, "the closing line repeats that files are names only");
});
test("Q-1395: the rights page script deadlines its calls, confirms only with a reference, and retries a failed exchange", () => {
  const src = fs.readFileSync(new URL("../src/client/rights.js", import.meta.url), "utf8");
  assert.match(src, /import \{ deadline \} from "\.\/fetch-timeout\.js"/);
  assert.match(src, /body: JSON\.stringify\(body\), signal: limit\.signal/, "the posts run under the deadline");
  assert.match(src, /"\/api\/rights\/session", \{ headers: \{ accept: "application\/json" \}, signal: limit\.signal \}/, "the session read runs under the deadline");
  assert.match(src, /if \(!r\.body\.ref\) \{ fail\(\[t\("rights\.error\.failed"\)\]\); return; \}/, "no confirmation without a readable reference");
  assert.match(src, /else if \(r && r\.status === 400 && r\.body\.error === "rights\.session"\) \{\s*show\("expired"\)/, "only the exchange's own invalid-token refusal is the expired state; a temporary failure is retried, not called expired");
  assert.match(src, /const j = await r\.json\(\)\.catch\(\(\) => null\);\s*if \(j === null\) return \{ status: 0, body: \{\} \};/, "an unreadable body is a failed call, not an empty answer (P18-22)");
  assert.match(src, /state = "exchanging";\s*const r = await post\("\/api\/rights\/exchange"/, "the start controls cannot complete over a pending exchange (P18-52)");
  assert.match(src, /#t=\$\{match\[1\]\}/, "a network failure restores the token so a reload retries the exchange");
  assert.match(src, /show\("start"\);\s*\n\s*fail\(\[withReference\(t\("rights\.error\.failed"\), r\)\]\)/, "and reports the failed try instead of calling the link expired");
});
