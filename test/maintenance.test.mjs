/* Maintenance mode (netlify/lib/maintenance.mjs), end to end: the record and its two
   levels, the held page, the API gate, the timer, and the staff switch. The proof the
   build stands on: with maintenance on, a visitor's page request, a public API call
   and the outbox timer each make zero database statements — counted on the adapter,
   not inferred. People here are fictional, and Connect is the same kind of fake
   test/staff.test.mjs signs in against. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { handlePage } from "../netlify/lib/pages.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useAdapter } from "../netlify/lib/db.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { maintenanceNow, setMaintenance, maySet, isOwner } from "../netlify/lib/maintenance.mjs";
import outbox from "../netlify/functions/outbox.mjs";

const CONNECT = "https://connect.test";
const ip = (n = 1) => ({ ip: `203.0.113.${n}` });

/* A fresh server whose database counts its own statements, and whose published
   store this file holds, so a test can write the record and the revision itself. */
async function given() {
  const db = await freshServer();
  const counter = { n: 0 };
  useAdapter({
    kind: db.kind,
    query: async (...a) => { counter.n++; return db.query(...a); },
    transaction: (fn) => db.transaction(async (t) => fn({ query: async (...a) => { counter.n++; return t.query(...a); } })),
    ...(db.exec ? { exec: async (...a) => { counter.n++; return db.exec(...a); } } : {}),
    end: () => db.end(),
  });
  const store = memoryStore();
  useStore(store);
  return { counter, store };
}

/* ------------------------------------------------------------------ fake Connect */

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, s) => b64u(crypto.createHmac("sha256", key).update(s).digest());
const sortedJson = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));

function fakeConnect({ scopes = ["forms.read:*", "site.edit", "site.publish"], name = "Robin Example", sub = "u-test-0001" } = {}) {
  const keyId = "test-key-1";
  const secret = "test-service-secret-made-up-for-this-file-only";
  const ssoSecret = "test-sso-secret-made-up-for-this-file-only-too";
  const codes = new Map();
  const seenNonces = new Set();
  const fake = {
    scopes, name, sub,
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
      if (!c || c.used || body.client !== "badgersupports-public" || body.redirect !== c.redirect) return unknown();
      if (b64u(crypto.createHash("sha256").update(body.verifier).digest()) !== c.challenge) return unknown();
      c.used = true;
      const now = Math.floor(Date.now() / 1000);
      const assertion = { v: 1, iss: CONNECT, aud: "badgersupports-public", iat: now, exp: now + 120, nonce: c.nonce, sub: fake.sub, name: fake.name, active: true, scopes: fake.scopes };
      return reply({ ok: true, assertion, sig: hmac(ssoSecret, sortedJson(assertion)) });
    }
    return unknown();
  }
  fake.cfg = { url: CONNECT, keyId, secret, ssoSecret, fetch, statusCheck: false };
  return fake;
}

const cookieValue = (res, name) => {
  const c = res.headers.getSetCookie().find((x) => x.startsWith(`${name}=`));
  return c === undefined ? undefined : c.slice(name.length + 1).split(";")[0];
};
const get = (pathname, { cookie, json = true } = {}) => new Request(ORIGIN + pathname, {
  headers: { ...(json ? { accept: "application/json" } : { accept: "text/html" }), ...(cookie ? { cookie } : {}) },
});

async function signIn(fake) {
  useConnect(fake.cfg);
  const start = await handle(get("/api/auth/start?return=%2Fstaff%2F", { json: false }), ip());
  assert.equal(start.status, 302);
  const state = cookieValue(start, "bss_auth");
  const { code, state: sentState } = fake.approve(start.headers.get("location"));
  const back = await handle(get(`/api/auth/callback?state=${sentState}&code=${code}`, { cookie: `bss_auth=${state}`, json: false }), ip());
  const session = cookieValue(back, "bss_staff");
  assert.ok(session, "sign-in leaves a session cookie");
  return `bss_staff=${session}; bss_staff_hint=1`;
}

const OWNER = "u-owner-0001";
const asOwner = () => { process.env.PUBLIC_OWNER_SUB = OWNER; };
const noOwner = () => { delete process.env.PUBLIC_OWNER_SUB; };

/* ------------------------------------------------------------------ the record */

test("the record: off by default, the shared shape when set, and the level rules", async () => {
  await given();
  assert.deepEqual(await maintenanceNow(), { level: "off", setBy: "", setAt: "" });
  const rec = await setMaintenance("standard", "u-test-0001", { now: new Date("2026-12-09T12:00:00Z") });
  assert.deepEqual(rec, { level: "standard", setBy: "u-test-0001", setAt: "2026-12-09T12:00:00.000Z" });
  assert.deepEqual(await maintenanceNow(), rec, "what was written is what stands");

  const publisher = { sub: "u-test-0001", scopes: ["site.publish"] };
  const reader = { sub: "u-test-0002", scopes: ["forms.read:*"] };
  const owner = { sub: OWNER, scopes: ["site.publish"] };
  asOwner();
  try {
    assert.equal(isOwner(owner), true);
    assert.equal(isOwner(publisher), false);
    assert.equal(maySet(publisher, { level: "off" }, "standard"), true, "a publisher sets standard");
    assert.equal(maySet(publisher, { level: "standard" }, "off"), true, "a publisher lifts standard");
    assert.equal(maySet(publisher, { level: "off" }, "locked"), true, "a publisher may set locked");
    assert.equal(maySet(publisher, { level: "locked" }, "off"), false, "a publisher cannot lift locked");
    assert.equal(maySet(publisher, { level: "locked" }, "standard"), false, "nor step it down");
    assert.equal(maySet(owner, { level: "locked" }, "off"), true, "the owner lifts locked");
    assert.equal(maySet(reader, { level: "off" }, "standard"), false, "reading is not switching");
  } finally { noOwner(); }
  assert.equal(maySet(owner, { level: "locked" }, "off"), false, "with PUBLIC_OWNER_SUB unset, nobody lifts locked (fail closed)");
});

/* ------------------------------------------------------------------ the held site */

test("a held page request is the maintenance page, at zero database statements", async () => {
  const { counter } = await given();
  await setMaintenance("standard", "u-test-0001");
  counter.n = 0;
  const res = await handlePage(get("/", { json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.equal(counter.n, 0, "no database statement was made");
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.text();
  assert.match(body, /<h1>Down for maintenance<\/h1>/);
  assert.match(body, /This site is down for maintenance\. Please check back soon\./);
  assert.match(body, /You can reach us at <a href="mailto:hello@badgersupports\.org">hello@badgersupports\.org<\/a>/);
  assert.match(body, /href="\/api\/auth\/start\?return=%2Fstaff%2F"/, "the brand row is the admin door");
  assert.doesNotMatch(body, />Admin sign in</, "nothing on the page labels the door (the name is aria-only)");
  assert.match(body, /aria-label="Admin sign in"/);
});

test("a held public API call answers 503 at zero database statements; sign-in and health stay open", async () => {
  const { counter } = await given();
  await setMaintenance("locked", OWNER);
  counter.n = 0;
  const mood = await handle(get("/api/mood"), ip());
  assert.equal(mood.status, 503);
  assert.deepEqual(await mood.json(), { ok: false, error: "maintenance" });
  const submit = await handle(post("/api/forms/workshop-request/submit", { _form: "workshop-request" }), ip());
  assert.equal(submit.status, 503, "a submission is held like everything else");
  assert.equal(counter.n, 0, "no database statement was made");
  const health = await handle(get("/api/health"), ip());
  assert.equal(health.status, 200, "the health check keeps answering");
  assert.equal(counter.n, 0);
});

test("the outbox timer returns at once while held, at zero database statements", async () => {
  const { counter } = await given();
  await setMaintenance("standard", "u-test-0001");
  counter.n = 0;
  const res = await outbox();
  assert.equal(res.status, 200);
  assert.equal(counter.n, 0, "the timer never woke the database");
});

test("sign-in still works while held, and a live staff session bypasses the held page", async () => {
  const { counter } = await given();
  await setMaintenance("standard", "u-test-0001");
  const fake = fakeConnect();
  const cookie = await signIn(fake); // the auth routes are exempt, so this runs as normal
  counter.n = 0;
  const held = await handlePage(get("/", { json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.equal(held.status, 503, "a visitor is still held");
  const through = await handlePage(get("/", { cookie, json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.notEqual(through.status, 503, "a signed-in session draws the site as normal");
  assert.ok(counter.n > 0, "the bypass is the session check, and only for a cookie that was sent");
});

test("a malformed record reads as held; a store outage reads as off, as the site's store always has", async () => {
  const { store } = await given();
  await store.set("notes/maintenance", { level: "sideways", setBy: 42 });
  assert.equal((await maintenanceNow()).level, "standard", "a malformed record holds the site — bad data never ends a hold");
  const page = await handlePage(get("/", { json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.equal(page.status, 503, "and the page is the maintenance page, on the build's words alone");

  useStore({ get: async () => { throw new Error("store down"); }, set: async () => {} });
  assert.equal((await maintenanceNow()).level, "off", "a store outage reads as off: an outage never takes the site down (published.test's standing rule), and no record can change while the store is down");
});

test("a forged staff cookie gains nothing and costs only its own session lookup", async () => {
  const { counter } = await given();
  useConnect(fakeConnect().cfg);
  await setMaintenance("standard", "u-test-0001");
  counter.n = 0;
  const forged = `bss_staff=${"A".repeat(43)}`;
  const res = await handlePage(get("/", { cookie: forged, json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.equal(res.status, 503, "a cookie that names no live session is still held");
  assert.equal(counter.n, 1, "the one statement is the session lookup the presented cookie asked for");
});

/* ------------------------------------------------------------------ the switch */

test("the staff switch: who may set and lift each level, and what everyone can see", async () => {
  await given();
  asOwner();
  try {
    const anon = await handle(get("/api/staff/maintenance"), ip());
    assert.equal(anon.status, 401, "no session, no state");

    const reader = fakeConnect({ scopes: ["forms.read:*"], sub: "u-test-0002" });
    const readerCookie = await signIn(reader);
    const seen = await handle(get("/api/staff/maintenance", { cookie: readerCookie }), ip());
    assert.equal(seen.status, 200, "anyone signed in can see the state");
    assert.equal((await seen.json()).canControl, false);
    const readerTry = await handle(post("/api/staff/maintenance", { level: "standard" }, { headers: { cookie: readerCookie } }), ip());
    assert.equal(readerTry.status, 403);
    assert.equal((await readerTry.json()).error, "staff.forbidden");

    const publisher = fakeConnect();
    const pubCookie = await signIn(publisher);
    const me = await (await handle(get("/api/staff/me", { cookie: pubCookie }), ip())).json();
    assert.equal(me.canMaintain, true, "the console offers the view to a publisher");

    const bad = await handle(post("/api/staff/maintenance", { level: "sideways" }, { headers: { cookie: pubCookie } }), ip());
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, "maintenance.level");

    const on = await handle(post("/api/staff/maintenance", { level: "standard" }, { headers: { cookie: pubCookie } }), ip());
    assert.equal(on.status, 200);
    assert.equal((await on.json()).maintenance.level, "standard");
    assert.equal((await maintenanceNow()).setBy, "u-test-0001", "the record names who set it, by person id");

    const lock = await handle(post("/api/staff/maintenance", { level: "locked" }, { headers: { cookie: pubCookie } }), ip());
    assert.equal(lock.status, 200);
    const lift = await handle(post("/api/staff/maintenance", { level: "off" }, { headers: { cookie: pubCookie } }), ip());
    assert.equal(lift.status, 403, "a publisher cannot lift a locked hold");
    assert.equal((await lift.json()).error, "maintenance.locked");
    assert.equal((await maintenanceNow()).level, "locked", "the hold stands");

    const ownerFake = fakeConnect({ sub: OWNER, name: "Owner Example" });
    const ownerCookie = await signIn(ownerFake);
    const state = await (await handle(get("/api/staff/maintenance", { cookie: ownerCookie }), ip())).json();
    assert.equal(state.isOwner, true);
    assert.equal(state.maintenance.level, "locked");
    assert.equal(state.maintenance.setByName, "Robin Example", "who set it is shown by name where a session knows it");
    const off = await handle(post("/api/staff/maintenance", { level: "off" }, { headers: { cookie: ownerCookie } }), ip());
    assert.equal(off.status, 200, "the owner lifts it");
    assert.equal((await maintenanceNow()).level, "off");
  } finally { noOwner(); }
});

/* ------------------------------------------------------------------ the words */

test("the page's words are the text table's, and a published edit of them wins", async () => {
  const { store } = await given();
  await setMaintenance("standard", "u-test-0001");
  await store.set("current", {
    schema: "bss.revision/1", n: 1, at: "2026-12-09T12:00:00.000Z", by: "Robin", stamp: 0,
    edits: { "text:maintenance.title": "Closed for updates" },
  });
  const res = await handlePage(get("/", { json: false }), { today: "2026-12-09", now: Date.parse("2026-12-09T12:00:00Z") });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /<h1>Closed for updates<\/h1>/, "the edited word is the one served, with no deploy");
});
