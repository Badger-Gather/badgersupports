/* Staff sign-in through Connect, submissions carried to Connect, and the edit button, end to end
   through the router against a fresh PGlite database.

   Connect is played by a fake that checks every call's signature with its own code (not
   connect.mjs), the way Connect's public-service.mjs does, and answers like Connect: a signed
   note for a sign-in code it issued, one stored copy per submission ref. The secrets are test
   values made up here; nobody in this file is a real person. */

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import * as router from "../netlify/lib/router.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect, resetQuoteCache } from "../netlify/lib/connect.mjs";
import { deliverDue, deliveriesSettled, MAX_ATTEMPTS } from "../netlify/lib/deliver.mjs";
import { serverContent, useContent } from "../netlify/lib/content.mjs";
import { netlifyLocation } from "../ops/dev-server.mjs";
import { many, one, q, migrate } from "../netlify/lib/db.mjs";
import { readEditsFile, readEditsFloors } from "../src/shared/edits.mjs";
import { build, loadContent } from "../ops/build.mjs";
import { currentRevision, useStore, memoryStore, usePurger, noteGet } from "../netlify/lib/published.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";
import { currentForm, setSwitch } from "../netlify/lib/intake.mjs";
import { saveFormSettings } from "../netlify/lib/form-settings.mjs";
import { useStaffClientDir } from "../netlify/lib/staff-client.mjs";
import { servedForms } from "../src/shared/form-window.mjs";
import { layStructure, emptyStructure } from "../src/shared/structure.mjs";
import * as structureModule from "../src/shared/structure.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONNECT = "http://connect.test";
const ip = (n = 1) => ({ ip: `203.0.113.${n}` });

afterEach(() => useConnect(null));

/* ------------------------------------------------------------------ a fake Connect */

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, s) => b64u(crypto.createHmac("sha256", key).update(s).digest());

/* Connect's canonical JSON for a flat note: keys sorted, nothing else to it. */
const sortedJson = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));

function fakeConnect({ scopes = ["forms.read:*", "site.edit", "site.publish"], name = "Robin Example", statusCheck = false } = {}) {
  const keyId = "test-key-1";
  const secret = "test-service-secret-made-up-for-this-file-only";
  const ssoSecret = "test-sso-secret-made-up-for-this-file-only-too";
  const codes = new Map();
  const seenNonces = new Set();
  const fake = {
    scopes, name,
    active: true,     // switched off in Connect when false
    sso: "ok",        // ok | refuse | badsig | wrongnonce | down
    ingest: "ok",     // ok | refuse | down
    status: "ok",     // ok | refuse | badsig | replay | down: publicSsoStatus, Connect's status action
    statusCalls: 0,
    firstStatus: null,
    received: [],
    stored: new Map(),
    verifiers: [],
    method: null,     // "google" or "password" on the sign-in note; null sends none, as Connect did before GOOGLE-SIGNIN
    authTime: null,   // seconds from now for the note's auth_time; null sends none, as Connect does until its H-C5 work lands
    googleOn: true,   // Connect's Google route: switched off, a status check about a Google-opened session says inactive
    statusMethods: [],
    quotes: [],       // publicSigninQuotes: Connect's one shared list, [] when its Show switch is off
    quoteCalls: 0,
    delivery: {},       // publicDeliveryDetail: per-ref detail the fake Connect answers with
    deliveryDown: false,
    /* Connect's sign-in page: the director signs in, and Connect hands back a one-time code. The page is
       served at this address with or without a query; what Connect takes direction from is the fragment.
       The one query value it may be handed is a return path on the site that sent it (P-3: Public
       settles the value itself rather than passing a visitor's through) — anything else fails here. */
    approve(location) {
      const u = new URL(location);
      assert.equal(`${u.origin}${u.pathname}`, `${CONNECT}/public-sso.html`, `sign-in goes to Connect's page, not ${location}`);
      for (const k of u.searchParams.keys()) assert.equal(k, "return", "nothing but a return path rides in the query");
      if (u.searchParams.has("return")) assert.match(u.searchParams.get("return"), /^\/(?!\/)/, "and the return is a path on the site that sent it");
      const f = new URLSearchParams(u.hash.slice(1));
      const code = b64u(crypto.randomBytes(24));
      codes.set(code, { client: f.get("client"), challenge: f.get("challenge"), redirect: f.get("redirect"), nonce: f.get("nonce"), used: false });
      return { code, state: f.get("state"), fragment: f };
    },
  };

  async function fetch(href, init) {
    if (fake.sso === "down" && JSON.parse(init.body).action === "publicSsoToken") throw new TypeError("fetch failed");
    if (fake.ingest === "down" && JSON.parse(init.body).action === "publicFormIngest") throw new TypeError("fetch failed");
    if (fake.status === "down" && JSON.parse(init.body).action === "publicSsoStatus") throw new TypeError("fetch failed");
    const u = new URL(href);
    assert.equal(u.origin, CONNECT);
    assert.equal(u.pathname, "/api");
    assert.equal(init.method, "POST");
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
      if (fake.sso === "refuse") return unknown();
      const c = codes.get(body.code);
      if (!c || c.used || c.client !== "badgersupports-public" || body.client !== c.client || body.redirect !== c.redirect) return unknown();
      if (b64u(crypto.createHash("sha256").update(body.verifier).digest()) !== c.challenge) return unknown();
      c.used = true;
      fake.verifiers.push(body.verifier);
      const now = Math.floor(Date.now() / 1000);
      const assertion = {
        v: 1, iss: CONNECT, aud: "badgersupports-public", iat: now, exp: now + 120,
        nonce: fake.sso === "wrongnonce" ? "someone-elses-nonce" : c.nonce,
        sub: "u-test-0001", name: fake.name, active: true, scopes: fake.scopes,
        ...(fake.method ? { method: fake.method } : {}),
        ...(fake.authTime != null ? { auth_time: now + fake.authTime } : {}),
      };
      const sig = fake.sso === "badsig" ? hmac("not-the-shared-secret", sortedJson(assertion)) : hmac(ssoSecret, sortedJson(assertion));
      return reply({ ok: true, assertion, sig });
    }

    if (body.action === "publicFormIngest") {
      if (fake.ingest === "refuse") return unknown();
      fake.received.push(body);
      const stored = fake.stored.has(body.ref) ? "already" : "new";
      fake.stored.set(body.ref, body);
      return reply({ ok: true, ref: body.ref, stored });
    }

    /* Connect's status action (docs/ARCHITECTURE.md, "Staying signed in"): a fresh note for one
       person, signed like a sign-in note, with active false and no scopes once they are switched off. */
    if (body.action === "publicDeliveryDetail") {
      if (fake.deliveryDown) return unknown();
      return reply({ ok: true, form: body.form, answers: (body.refs || []).map((ref) => (fake.delivery || {})[ref] || { ref, held: fake.stored.has(ref) }) });
    }

    if (body.action === "publicSsoStatus") {
      fake.statusCalls += 1;
      if (fake.status === "refuse") return unknown();
      if (fake.status === "replay" && fake.firstStatus) return reply(fake.firstStatus);
      if (body.client !== "badgersupports-public" || typeof body.sub !== "string" || typeof body.nonce !== "string") return unknown();
      const now = Math.floor(Date.now() / 1000);
      fake.statusMethods.push(body.method);
      const on = fake.active && body.sub === "u-test-0001" && (body.method !== "google" || fake.googleOn);
      const assertion = {
        v: 1, iss: CONNECT, aud: "badgersupports-public", iat: now, exp: now + 120, nonce: body.nonce,
        sub: body.sub, name: on ? fake.name : "", active: on, scopes: on ? fake.scopes : [],
        ...(body.method === "google" ? { method: "google" } : {}),
      };
      const out = { ok: true, assertion, sig: hmac(fake.status === "badsig" ? "not-the-shared-secret" : ssoSecret, sortedJson(assertion)) };
      fake.firstStatus ??= out;
      return reply(out);
    }
    /* Connect GOOGLE-SIGNIN: the one shared list of sign-in quotes, for this client's own key only. */
    if (body.action === "publicSigninQuotes") {
      fake.quoteCalls += 1;
      if (fake.quotes === "down") throw new TypeError("fetch failed");
      return reply({ ok: true, quotes: fake.quotes });
    }
    return unknown();
  }

  fake.cfg = { url: CONNECT, keyId, secret, ssoSecret, fetch, statusCheck };
  return fake;
}

/* ------------------------------------------------------------------ a browser, roughly */

const setCookies = (res) => res.headers.getSetCookie();
const cookieValue = (res, name) => {
  const c = setCookies(res).find((x) => x.startsWith(`${name}=`));
  return c === undefined ? undefined : c.slice(name.length + 1).split(";")[0];
};

function get(pathname, { cookie, origin = ORIGIN, json = true } = {}) {
  return new Request(origin + pathname, { headers: { ...(json ? { accept: "application/json" } : { accept: "text/html" }), ...(cookie ? { cookie } : {}) } });
}

/* Start, sign in at the fake Connect, come back. Returns the callback reply and the cookie jar. */
async function signIn(fake, { returnTo = "/staff/" } = {}) {
  const start = await handle(get(`/api/auth/start?return=${encodeURIComponent(returnTo)}`, { json: false }), ip());
  assert.equal(start.status, 302);
  const state = cookieValue(start, "bss_auth");
  const { code, state: sentState } = fake.approve(start.headers.get("location"));
  assert.equal(sentState, state, "the state in the fragment is the one in the cookie");
  const back = await handle(get(`/api/auth/callback?state=${sentState}&code=${code}`, { cookie: `bss_auth=${state}`, json: false }), ip());
  const session = cookieValue(back, "bss_staff");
  return { start, back, state, code, cookie: session ? `bss_staff=${session}; bss_staff_hint=1` : "" };
}

const staffPost = (pathname, body, cookie, opts = {}) => post(pathname, body, { headers: { cookie }, ...opts });

/* ------------------------------------------------------------------ sign-in */

test("a director signs in through Connect, and the staff page knows who they are", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);

  const { start, back, state, cookie } = await signIn(fake);
  const loc = start.headers.get("location");
  const f = new URLSearchParams(loc.split("#")[1]);
  assert.equal(f.get("client"), "badgersupports-public");
  assert.equal(f.get("redirect"), `${ORIGIN}/api/auth/callback`);
  assert.ok(f.get("challenge") && f.get("nonce"));
  assert.ok(!/[?&](state|code|challenge|nonce)=/.test(loc.split("#")[0]), "no state, code or challenge is in the query string, where servers log it");
  assert.equal(new URLSearchParams(loc.split("#")[0].split("?")[1] || "").get("return"), "/staff/", "the one query value is the return path, as returnPath() settled it");
  const authCookie = setCookies(start).find((c) => c.startsWith("bss_auth="));
  assert.match(authCookie, /HttpOnly/);
  assert.match(authCookie, /SameSite=Lax/);
  assert.match(authCookie, /Max-Age=600/);
  assert.equal(start.headers.get("cache-control"), "no-store");
  assert.ok(state.length >= 32);

  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "/staff/");
  const jar = setCookies(back);
  assert.match(jar.find((c) => c.startsWith("bss_staff=")), /HttpOnly.*Max-Age=43200/, "the cookie lasts the session's twelve hours (H-P1)");
  const hint = jar.find((c) => c.startsWith("bss_staff_hint="));
  assert.ok(hint.startsWith("bss_staff_hint=1;") && !/HttpOnly/.test(hint), "the hint is readable by the page and says only 1");
  assert.match(jar.find((c) => c.startsWith("bss_auth=")), /Max-Age=0/, "the start cookie is spent");
  assert.equal(fake.verifiers.length, 1);
  assert.ok(!loc.includes(fake.verifiers[0]), "the verifier never went near the browser");

  const me = await handle(get("/api/staff/me", { cookie }), ip());
  assert.equal(me.status, 200);
  assert.equal(me.headers.get("cache-control"), "no-store");
  const body = await me.json();
  assert.equal(body.name, "Robin Example");
  assert.equal(body.canEdit, true);
  assert.equal(body.canPublish, true);
  assert.equal(body.canRead, true);
  assert.equal(body.connectUrl, CONNECT);
  assert.equal(body.waiting, 0);
  assert.equal(typeof body.text["edit.button"], "string");
  const row = await one("SELECT sub, name, scopes FROM staff_sessions");
  assert.deepEqual({ ...row }, { sub: "u-test-0001", name: "Robin Example", scopes: ["forms.read:*", "site.edit", "site.publish"] });

  // The staff page asks first whether anyone is signed in, and is always answered.
  const status = await handle(get("/api/auth/status", { cookie }), ip());
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { ok: true, signedIn: true, configured: true });
  assert.deepEqual(await (await handle(get("/api/auth/status"), ip())).json(), { ok: true, signedIn: false, configured: true });

  // Signing out ends this site's session, and the hint goes with it.
  const out = await handle(staffPost("/api/auth/signout", {}, cookie, { json: false }), ip());
  assert.equal(out.status, 303);
  assert.equal(out.headers.get("location"), "/staff/");
  assert.match(setCookies(out).find((c) => c.startsWith("bss_staff_hint=")), /Max-Age=0/);
  const after = await handle(get("/api/staff/me", { cookie }), ip());
  assert.equal(after.status, 401);
  const { reference: afterRef, ...afterRest } = await after.json();
  assert.match(afterRef, /^E101 \u00b7 [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/, "the refusal carries its error reference");
  assert.deepEqual(afterRest, { ok: false, error: "auth.required", configured: true });
});

test("on https the cookies are __Host- cookies, sent only over https", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const start = await handle(get("/api/auth/start", { origin: "https://site.test", json: false }), ip());
  const c = setCookies(start).find((x) => x.startsWith("__Host-bss_auth="));
  assert.ok(c, "the start cookie is a __Host- cookie");
  assert.match(c, /Secure/);
  assert.match(c, /SameSite=None/, "the state cookie is sent on Connect's cross-site form POST return (H-C3)");
  assert.match(c, /Path=\//);
  assert.ok(!/Domain=/i.test(c));
  assert.equal(new URLSearchParams(start.headers.get("location").split("#")[1]).get("redirect"), "https://site.test/api/auth/callback");
});

/* The rig's redirects arrive as Netlify sends them: the request's query goes onto a function's redirect that has none of
   its own, so the callback's code and state reach the page after it (src/render/layout.mjs takes them off there). */
/* The console's code is not public reading (source-exposure audit, F-1): the API serves it only
   to a signed-in staff session, and the console's words ride the /api/staff/me answer. */
test("the staff console's code is served only to a signed-in session, with its words", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const out = path.join(ROOT, "local", "test-staff-client");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20" });
  useStaffClientDir(path.join(out, "_server", "staff-client"));

  const anon = await handle(get("/api/staff/client/staff.js", { json: false }), ip());
  assert.equal(anon.status, 401, "no session, no console");

  const { cookie } = await signIn(fake);
  const code = await handle(get("/api/staff/client/staff.js", { cookie, json: false }), ip());
  assert.equal(code.status, 200);
  assert.match(code.headers.get("content-type"), /^text\/javascript/);
  assert.equal(code.headers.get("cache-control"), "no-store");
  assert.match(await code.text(), /export/, "the console module itself");
  for (const name of ["edit.js", "text.js"]) {
    assert.equal((await handle(get(`/api/staff/client/${name}`, { cookie, json: false }), ip())).status, 200, name);
  }
  assert.equal((await handle(get("/api/staff/client/nope.js", { cookie, json: false }), ip())).status, 404, "nothing else is served");

  const me = await (await handle(get("/api/staff/me", { cookie }), ip())).json();
  assert.equal(typeof me.staffText?.["staff.signOut"], "string", "the console's words ride the sign-in answer");
});

test("the rig sends a function's redirect as Netlify does", () => {
  assert.equal(netlifyLocation("?probe=item15&x=1", 303, "/staff/"), "/staff/?probe=item15&x=1");
  assert.equal(netlifyLocation("?code=c&state=s", 302, "/staff/"), "/staff/?code=c&state=s");
  assert.equal(netlifyLocation("?code=c&state=s", 301, "/resources/?topic=health"), "/resources/?topic=health");
  assert.equal(netlifyLocation("?return=%2F", 302, "https://connect.example.test/public-sso.html#state=s"), "https://connect.example.test/public-sso.html?return=%2F#state=s");
  assert.equal(netlifyLocation("", 302, "/staff/"), "/staff/");
  assert.equal(netlifyLocation("?a=1", 200, "/staff/"), "/staff/");
});

test("a sign-in start works once, only in the browser that began it, and not for long", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);

  const start = await handle(get("/api/auth/start", { json: false }), ip());
  const state = cookieValue(start, "bss_auth");
  const { code } = fake.approve(start.headers.get("location"));

  // Another browser carrying the same link has no start cookie.
  const elsewhere = await handle(get(`/api/auth/callback?state=${state}&code=${code}`, { json: false }), ip());
  assert.equal(elsewhere.status, 400);
  assert.match(await elsewhere.text(), /Unable to sign in/);

  const ok = await handle(get(`/api/auth/callback?state=${state}&code=${code}`, { cookie: `bss_auth=${state}`, json: false }), ip());
  assert.equal(ok.status, 302);
  const replay = await handle(get(`/api/auth/callback?state=${state}&code=${code}`, { cookie: `bss_auth=${state}`, json: false }), ip());
  assert.equal(replay.status, 400);
  assert.match(await replay.text(), /ran out/);
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 1);

  // A start left for more than ten minutes is gone.
  const late = await handle(get("/api/auth/start", { json: false }), ip());
  const lateState = cookieValue(late, "bss_auth");
  const lateCode = fake.approve(late.headers.get("location")).code;
  await q("UPDATE auth_starts SET expires_at = now() - interval '1 second' WHERE used_at IS NULL");
  const stale = await handle(get(`/api/auth/callback?state=${lateState}&code=${lateCode}`, { cookie: `bss_auth=${lateState}`, json: false }), ip());
  assert.equal(stale.status, 400);

  // Where to land afterwards is a path on this site, never another site.
  const away = await handle(get(`/api/auth/start?return=${encodeURIComponent("//elsewhere.test/")}`, { json: false }), ip());
  assert.equal(away.status, 302);
  assert.equal((await one("SELECT return_to FROM auth_starts ORDER BY created_at DESC, return_to LIMIT 1")).return_to, "/staff/");
});

/* Connect's door returns by form POST (H-C3): the code and the state ride in the body, sent from
   Connect's own origin, and the state cookie is the guard — a state that does not match discards
   the code untraded, so the same code still signs in when it returns with the matching state. */
test("the callback takes Connect's form POST return, and a wrong state discards the code untraded", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);

  const start = await handle(get("/api/auth/start", { json: false }), ip());
  assert.equal(start.status, 302);
  const state = cookieValue(start, "bss_auth");
  const { code, state: sentState } = fake.approve(start.headers.get("location"));
  assert.equal(sentState, state);

  const postBack = (fields, cookie) => handle(post("/api/auth/callback", fields, {
    json: false, origin: CONNECT, headers: { ...(cookie ? { cookie } : {}), "sec-fetch-site": "same-site" },
  }), ip());

  const wrong = await postBack({ state: "not-the-state-in-the-cookie", code }, `bss_auth=${state}`);
  assert.equal(wrong.status, 400);
  assert.equal(fake.verifiers.length, 0, "a mismatched state never reaches the trade");
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 0);

  const noBrowser = await postBack({ state, code });
  assert.equal(noBrowser.status, 400);
  assert.equal(fake.verifiers.length, 0);

  const back = await postBack({ state, code }, `bss_auth=${state}`);
  assert.equal(back.status, 303, "a POST is answered with a redirect the browser follows by GET");
  assert.equal(back.headers.get("location"), "/staff/");
  assert.ok(!back.headers.get("location").includes(code), "the code is in no address");
  const session = cookieValue(back, "bss_staff");
  assert.ok(session);
  assert.equal(fake.verifiers.length, 1);
  const me = await handle(get("/api/staff/me", { cookie: `bss_staff=${session}; bss_staff_hint=1` }), ip());
  assert.equal(me.status, 200);

  // The return is form-encoded or it is not the return: a JSON body is refused before any trade.
  const start2 = await handle(get("/api/auth/start", { json: false }), ip());
  const state2 = cookieValue(start2, "bss_auth");
  const code2 = fake.approve(start2.headers.get("location")).code;
  const asJson = await handle(post("/api/auth/callback", { state: state2, code: code2 }, { headers: { cookie: `bss_auth=${state2}` } }), ip());
  assert.equal(asJson.status, 415);
  assert.equal(fake.verifiers.length, 1);

  // POST is dispatched for the callback only: the start stays GET-only.
  const startPost = await handle(post("/api/auth/start", {}, { json: false }), ip());
  assert.equal(startPost.status, 405);
});

test("on https the form POST return signs in, the state cookie clears as it was set, and the session cookie keeps Lax", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);

  const start = await handle(get("/api/auth/start", { origin: "https://site.test", json: false }), ip());
  assert.equal(start.status, 302);
  const state = cookieValue(start, "__Host-bss_auth");
  const { code, state: sentState } = fake.approve(start.headers.get("location"));
  assert.equal(sentState, state);

  // The shared post() builds http requests only, so the https return is built as a browser sends it.
  const back = await handle(new Request("https://site.test/api/auth/callback", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: CONNECT, cookie: `__Host-bss_auth=${state}`, "sec-fetch-site": "same-site" },
    body: new URLSearchParams({ state, code }).toString(),
  }), ip());
  assert.equal(back.status, 303);
  assert.equal(back.headers.get("location"), "/staff/");

  const cleared = setCookies(back).find((c) => c.startsWith("__Host-bss_auth="));
  assert.ok(cleared, "the state cookie is cleared on the callback");
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /SameSite=None/, "the clear matches the set, or a browser keeps the state cookie");

  const sessionCookie = setCookies(back).find((c) => c.startsWith("__Host-bss_staff="));
  assert.ok(sessionCookie, "the session cookie is set on the https callback");
  assert.match(sessionCookie, /SameSite=Lax/, "the session cookie keeps Lax — only the state cookie rides the POST return");

  const me = await handle(get("/api/staff/me", { origin: "https://site.test", cookie: `__Host-bss_staff=${cookieValue(back, "__Host-bss_staff")}; bss_staff_hint=1` }), ip());
  assert.equal(me.status, 200);
});

/* The address Connect receives is the function's Location as the platform delivers it: Netlify keeps
   a request's query on a redirect whose address has none of its own (netlifyLocation, applied here as
   the rig applies it). Before this fix the start's address had no query, so a visitor's ?return= rode
   on to Connect exactly as sent; now the address carries the return as returnPath() settled it. */
test("the address that reaches Connect carries the return as this site settled it, never as it was sent", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const delivered = (res, search) => netlifyLocation(search, res.status, res.headers.get("location"));
  const hostile = [
    "https://elsewhere.test/landing",
    "//elsewhere.test/landing",
    "/" + "x".repeat(400),
    "/staff/\r\nLocation: https://elsewhere.test/",
    "javascript:alert(1)",
  ];
  for (const value of hostile) {
    const search = `?return=${encodeURIComponent(value)}`;
    const start = await handle(get(`/api/auth/start${search}`, { json: false }), ip());
    assert.equal(start.status, 302);
    const onward = delivered(start, search);
    assert.ok(!onward.includes("elsewhere.test"), `nothing of the sent value reaches Connect: ${JSON.stringify(value.slice(0, 40))}`);
    assert.ok(!onward.includes(encodeURIComponent(value)), "and not its encoded form either");
    const u = new URL(onward);
    assert.deepEqual([...u.searchParams.keys()], ["return"], "the return is the only thing in the query");
    assert.equal(u.searchParams.get("return"), "/staff/", "and it is the settled path on this site");
  }
  // A good return is carried as itself.
  const search = `?return=${encodeURIComponent("/forms/workshop-request/")}`;
  const start = await handle(get(`/api/auth/start${search}`, { json: false }), ip());
  assert.equal(new URL(delivered(start, search)).searchParams.get("return"), "/forms/workshop-request/");
});

test("Connect saying no, a note that does not check out, or Connect not answering, signs nobody in", async () => {
  await freshServer();
  for (const [mode, status, words] of [["refuse", 403, /did not confirm/], ["badsig", 403, /did not confirm/], ["wrongnonce", 403, /did not confirm/], ["down", 502, /./]]) {
    const fake = fakeConnect();
    fake.sso = mode;
    useConnect(fake.cfg);
    const { back } = await signIn(fake);
    assert.equal(back.status, status, mode);
    assert.match(await back.text(), words, mode);
    assert.equal(cookieValue(back, "bss_staff"), undefined, `${mode}: no session cookie`);
  }
  // Connect knows them but gives them nothing to do here.
  const none = fakeConnect({ scopes: [] });
  useConnect(none.cfg);
  assert.equal((await signIn(none)).back.status, 403);
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 0);
});

test("with Connect not set up, signing in says so, and answers wait rather than vanish", async () => {
  const keep = ["CONNECT_URL", "PUBLIC_SITE_SERVICE_KEY_ID", "PUBLIC_SITE_SERVICE_SECRET", "PUBLIC_SSO_SECRET"].map((k) => [k, process.env[k]]);
  for (const [k] of keep) delete process.env[k];
  try {
    await freshServer();
    useConnect(null);
    const start = await handle(get("/api/auth/start", { json: false }), ip());
    assert.equal(start.status, 503);
    const said = await start.text();
    assert.match(said, /not set up/);
    assert.match(said, /<a href="\/staff\/">/);
    // Sent from another page: the way back still carries it, and an address off the site is dropped.
    const from = await (await handle(get(`/api/auth/start?return=${encodeURIComponent("/forms/workshop-request/")}`, { json: false }), ip())).text();
    assert.match(from, /<a href="\/staff\/\?return=%2Fforms%2Fworkshop-request%2F">/);
    const away = await (await handle(get(`/api/auth/start?return=${encodeURIComponent("//elsewhere.test/")}`, { json: false }), ip())).text();
    assert.match(away, /<a href="\/staff\/">/);
    const me = await handle(get("/api/staff/me"), ip());
    assert.equal(me.status, 401);
    const { reference: meRef, ...meRest } = await me.json();
    assert.match(meRef, /^E101 \u00b7 [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/, "the refusal carries its error reference");
    assert.deepEqual(meRest, { ok: false, error: "auth.required", configured: false });
    assert.deepEqual(await (await handle(get("/api/auth/status"), ip())).json(), { ok: true, signedIn: false, configured: false });
    const sent = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0101-aaaa" })), ip());
    assert.equal(sent.status, 200);
    await deliveriesSettled();
    assert.equal((await one("SELECT state FROM outbox WHERE kind = 'connect.ingest'")).state, "pending");
  } finally {
    for (const [k, v] of keep) if (v !== undefined) process.env[k] = v;
  }
});

test("a director reads only the forms Connect lets them read, edits only with site.edit, and downloads only with site.publish", async () => {
  await freshServer();
  const reader = fakeConnect({ scopes: ["forms.read:workshop-request"] });
  useConnect(reader.cfg);
  const { cookie } = await signIn(reader);
  const me = await (await handle(get("/api/staff/me", { cookie }), ip())).json();
  assert.equal(me.canRead, true);
  assert.equal(me.canEdit, false);
  assert.equal(me.canPublish, false);
  const forms = await (await handle(get("/api/staff/forms", { cookie }), ip())).json();
  assert.deepEqual(forms.forms.map((f) => f.key), ["workshop-request"]);
  for (const [req, label] of [
    [get("/api/staff/edit/source?page=pg-home", { cookie }), "the edit button's words"],
    [get("/api/staff/edit/history?target=text:page.skip", { cookie }), "the versions of some words"],
    [get("/api/staff/edits", { cookie }), "the edits file"],
    [staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to Content", value: "Skip ahead" }, cookie), "saving an edit"],
  ]) {
    const res = await handle(req, ip());
    assert.equal(res.status, 403, label);
    assert.equal((await res.json()).error, "staff.forbidden", label);
  }
  // The answers table's route is retired: answers are read in Connect, so the path is simply gone.
  const retired = await handle(get("/api/staff/forms/programming-feedback/submissions", { cookie }), ip());
  assert.equal(retired.status, 404, "the retired answers route");
  assert.equal((await retired.json()).error, "not.found", "the retired answers route");

  const editor = fakeConnect({ scopes: ["site.edit"] });
  useConnect(editor.cfg);
  const e = await signIn(editor);
  const list = await (await handle(get("/api/staff/forms", { cookie: e.cookie }), ip())).json();
  assert.equal(list.forms.length, 14);
  assert.ok(list.forms.every(f => f.canEdit && !f.canRead && !f.canSwitch && f.total === 0 && f.latest === null), "a wording editor gets form settings without answers or intake controls");
  assert.equal((await handle(staffPost("/api/staff/outbox/retry", {}, e.cookie), ip())).status, 403);
  const em = await (await handle(get("/api/staff/me", { cookie: e.cookie }), ip())).json();
  assert.deepEqual([em.canEdit, em.canPublish, em.waiting], [true, false, 0], "an editor still sees how many changes wait");
  for (const p of ["/api/staff/edits", "/api/staff/edits?download=1"]) {
    const res = await handle(get(p, { cookie: e.cookie }), ip());
    assert.equal(res.status, 403, `an editor without site.publish: ${p}`);
  }

  // Publishing without editing: the file, never the edit button. Connect set to hide first names
  // sends an empty name, and the page says only "Signed in".
  const publisher = fakeConnect({ scopes: ["site.publish"], name: "" });
  useConnect(publisher.cfg);
  const pb = await signIn(publisher);
  const pm = await (await handle(get("/api/staff/me", { cookie: pb.cookie }), ip())).json();
  assert.deepEqual([pm.name, pm.canEdit, pm.canPublish, pm.canRead], ["", false, true, false]);
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie: pb.cookie }), ip())).status, 200);
  assert.equal((await handle(get("/api/staff/edit/source?page=pg-home", { cookie: pb.cookie }), ip())).status, 403);
  assert.equal((await handle(get("/api/staff/edit/history?target=text:page.skip", { cookie: pb.cookie }), ip())).status, 403);
  assert.equal((await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to Content", value: "Skip ahead" }, pb.cookie), ip())).status, 403);

  // A made-up session is nobody, and a post from another site is refused before anything else.
  assert.equal((await handle(get("/api/staff/me", { cookie: `bss_staff=${"A".repeat(43)}` }), ip())).status, 401);
  const forged = await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to Content", value: "Skip ahead" }, e.cookie, { origin: "http://elsewhere.test" }), ip());
  assert.equal(forged.status, 403);
  assert.equal((await forged.json()).error, "origin.refused");
});

/* ------------------------------------------------------------------ how long Connect's word lasts */

/* Moves every session's sign-in, and its last word from Connect, this many minutes into the past. */
const age = (minutes) => q(`UPDATE staff_sessions SET created_at = created_at - $1::int * interval '1 minute',
                                   checked_at = coalesce(checked_at, created_at) - $1::int * interval '1 minute'`, [minutes]);
/* Moves a session's authentication into the past with its sign-in and its last word from
   Connect — the state a real session is actually in some minutes after signing in, since
   the authentication never comes after the session it opened (auth_at <= created_at <=
   checked_at in every row finishSignIn writes). age() alone leaves auth_at at the moment
   of the test, a state no session can be in; a test of the publish gate's timing uses
   this, so the state it proves against is one production can hold. */
const ageAll = (minutes) => q(`UPDATE staff_sessions SET created_at = created_at - $1::int * interval '1 minute',
                                   checked_at = coalesce(checked_at, created_at) - $1::int * interval '1 minute',
                                   auth_at = coalesce(auth_at, created_at) - $1::int * interval '1 minute'`, [minutes]);
const meFor = async (cookie) => {
  const r = await handle(get("/api/staff/me", { cookie }), ip());
  return r.status === 200 ? r.json() : r.status;
};
/* The forms list is the staff page's read surface now: its per-form canRead flags and totals
   carry the read-freshness and scope rules the retired answers route used to be probed with. */
const formsList = async (cookie) => {
  const r = await handle(get("/api/staff/forms", { cookie }), ip());
  return r.status === 200 ? r.json() : r.status;
};
const readOf = async (cookie, key = "workshop-request") => (await formsList(cookie)).forms.find((f) => f.key === key);
const refusal = async (res) => [res.status, (await res.json()).error];
const SKIP = { target: "text:page.skip", expected: "Skip to Content", value: "Skip ahead" };

test("with no status check from Connect, reading answers needs a sign-in within the hour, and words last the working day", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  assert.equal((await readOf(cookie)).canRead, true, "a fresh sign-in reads the forms list with its counts");
  await age(59);
  assert.equal((await meFor(cookie)).canRead, true, "59 minutes after signing in, answers can still be read");

  await age(2);
  const later = await meFor(cookie);
  assert.deepEqual([later.canRead, later.readAgain, later.canEdit, later.canPublish], [false, true, true, true], "an hour on, reading stops and the page says to sign in again");
  assert.deepEqual([(await readOf(cookie)).canRead, (await readOf(cookie)).total], [false, 0], "an hour on, the forms list shows no counts either");
  assert.deepEqual(await refusal(await handle(staffPost("/api/staff/outbox/retry", {}, cookie), ip())), [403, "auth.again"]);
  const wordingOnly = (await (await handle(get("/api/staff/forms", { cookie }), ip())).json()).forms;
  assert.ok(wordingOnly.length === 14 && wordingOnly.every(f => !f.canRead && f.canEdit && f.total === 0 && f.latest === null), "wording settings remain available without answer access");
  assert.equal((await handle(staffPost("/api/staff/edit/save", SKIP, cookie), ip())).status, 200, "changing words still works");
  assert.equal(fake.statusCalls, 0, "nothing asked Connect — reading and changing words never do");

  const again = await signIn(fake);
  assert.equal((await meFor(again.cookie)).canRead, true, "signing in again gives reading back");
  assert.equal((await readOf(again.cookie)).canRead, true, "and the forms list reads again too");

  /* Five minutes into that session — its sign-in, its last word from Connect and the
     authentication behind it all five minutes old together, a state a real session can
     be in — the publish file is given, and giving it asks Connect once first (PF-5). */
  await ageAll(5);
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie: again.cookie }), ip())).status, 200, "and so does the publish file");
  assert.equal(fake.statusCalls, 1, "a publish-level act asks Connect once, even with the standing check off (PF-5)");

  // A reader of one form is told to sign in again for that form, and never for another.
  const reader = fakeConnect({ scopes: ["forms.read:workshop-request"] });
  useConnect(reader.cfg);
  const r = await signIn(reader);
  await age(61);
  const rm = await meFor(r.cookie);
  assert.deepEqual([rm.canRead, rm.readAgain, rm.canEdit], [false, true, false]);
  assert.equal(await readOf(r.cookie), undefined, "with reading lapsed and nothing else held, the one form leaves the reader's list entirely");

  // Someone who never read answers is not asked to sign in again to read them.
  const editor = fakeConnect({ scopes: ["site.edit"] });
  useConnect(editor.cfg);
  const e = await signIn(editor);
  await age(61);
  const em = await meFor(e.cookie);
  assert.deepEqual([em.canRead, em.readAgain, em.canEdit], [false, false, true]);
});

test("with Connect's status check on, a session is checked again after ten minutes: fewer scopes take effect, and switched off ends it", async () => {
  await freshServer();
  const fake = fakeConnect({ statusCheck: true });
  useConnect(fake.cfg);
  let { cookie } = await signIn(fake);
  assert.equal((await meFor(cookie)).canRead, true);
  assert.equal(fake.statusCalls, 0, "a new note is not checked again at once");

  fake.scopes = ["site.edit"];
  await age(9);
  assert.equal((await meFor(cookie)).canPublish, true, "nine minutes on, the note still stands");
  assert.equal(fake.statusCalls, 0);
  await age(2);
  const narrowed = await meFor(cookie);
  assert.deepEqual([narrowed.canRead, narrowed.canEdit, narrowed.canPublish, narrowed.readAgain], [false, true, false, false], "Connect took reading and publishing away");
  assert.equal(fake.statusCalls, 1);
  assert.deepEqual([(await readOf(cookie)).canRead, (await readOf(cookie)).total], [false, 0], "the forms list follows Connect's narrower word");
  assert.equal((await meFor(cookie)).canEdit, true);
  assert.equal(fake.statusCalls, 1, "checked once, then trusted for ten minutes");

  fake.scopes = ["forms.read:*", "site.edit", "site.publish"];
  await age(11);
  assert.deepEqual([(await meFor(cookie)).canRead, fake.statusCalls], [false, 2], "a check never adds access; signing in again does");

  // Every form narrowed to one leaves that one.
  ({ cookie } = await signIn(fake));
  fake.scopes = ["forms.read:workshop-request", "site.edit", "site.publish"];
  await age(11);
  const narrowedForms = (await (await handle(get("/api/staff/forms", { cookie }), ip())).json()).forms;
  assert.deepEqual(narrowedForms.filter(f => f.canRead).map(f => f.key), ["workshop-request"]);
  assert.ok(narrowedForms.filter(f => !f.canRead).every(f => f.canEdit && f.total === 0 && f.latest === null), "wording access cannot restore answer access");

  // Switched off in Connect: the next check ends the session here.
  fake.active = false;
  await age(11);
  assert.equal(await meFor(cookie), 401);
  assert.equal(await formsList(cookie), 401, "the forms list is refused with the session gone");
  assert.equal((await handle(staffPost("/api/staff/edit/save", SKIP, cookie), ip())).status, 401);
  assert.equal((await (await handle(get("/api/auth/status", { cookie }), ip())).json()).signedIn, false);
  const id = cookie.match(/bss_staff=([^;]+)/)[1];
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions WHERE id_hash = $1", [crypto.createHash("sha256").update(id).digest("hex")])).n, 0, "the session row is gone");
});

test("a Google-opened Connect session is kept as one, the status check says so, and Connect switching Google off ends it here", async () => {
  await freshServer();
  const fake = fakeConnect({ statusCheck: true });
  fake.method = "google";
  useConnect(fake.cfg);
  const g = await signIn(fake);
  assert.equal((await meFor(g.cookie)).canRead, true);
  assert.deepEqual((await many("SELECT method FROM staff_sessions")).map((x) => x.method), ["google"]);

  // A password sign-in beside it, and a note from a Connect that sends no method, are password ones.
  fake.method = null;
  const p = await signIn(fake);
  assert.deepEqual((await many("SELECT method FROM staff_sessions ORDER BY method")).map((x) => x.method), ["google", "password"]);

  await age(11);
  assert.equal((await meFor(g.cookie)).canRead, true);
  assert.equal((await meFor(p.cookie)).canRead, true);
  assert.deepEqual([...fake.statusMethods].sort(), ["google", "password"], "each check asks about the route its own session came by");

  // Connect's Google route switched off: the Google-opened session ends at its next check, the password one does not.
  fake.googleOn = false;
  await age(11);
  assert.equal(await meFor(g.cookie), 401, "the Google-opened session ends");
  assert.equal(await formsList(g.cookie), 401, "and its forms list with it");
  assert.equal((await meFor(p.cookie)).canRead, true, "the password one carries on");
  assert.deepEqual((await many("SELECT method FROM staff_sessions")).map((x) => x.method), ["password"], "only the Google row is gone");

  // Without the status check, a method alone changes nothing about how long a session lasts.
  await freshServer();
  const quiet = fakeConnect();
  quiet.method = "google";
  useConnect(quiet.cfg);
  const q1 = await signIn(quiet);
  quiet.googleOn = false;
  await age(30);
  assert.equal((await meFor(q1.cookie)).canEdit, true, "with CONNECT_SESSION_STATUS off, Connect is not asked");
  assert.equal(quiet.statusCalls, 0);
});

test("the staff page's quote comes from Connect's one list, read at most every five minutes, and is none when there is nothing to show", async (t) => {
  await freshServer();
  resetQuoteCache();
  const quotesNow = async () => {
    const r = await handle(get("/api/signin-quotes"), ip());
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    return (await r.json()).quotes;
  };
  assert.deepEqual(await quotesNow(), [], "Connect not set up: no quote");

  const fake = fakeConnect();
  fake.quotes = ["Be kind; everyone you meet is fighting a hard battle.", "x".repeat(301), 7];
  useConnect(fake.cfg);
  resetQuoteCache();
  assert.deepEqual(await quotesNow(), ["Be kind; everyone you meet is fighting a hard battle."], "only plain lines within the limit");
  fake.quotes = [];
  assert.deepEqual(await quotesNow(), ["Be kind; everyone you meet is fighting a hard battle."], "kept for five minutes");
  assert.equal(fake.quoteCalls, 1);
  resetQuoteCache();
  assert.deepEqual(await quotesNow(), [], "Show switched off in Connect: no quote");
  fake.quotes = "down";
  resetQuoteCache();
  assert.deepEqual(await quotesNow(), [], "Connect not answering: no quote, and nothing is refused");
  const asked = fake.quoteCalls;
  fake.quotes = ["Back again."];
  assert.deepEqual(await quotesNow(), [], "a failure is kept for a minute, so Connect is not asked on every page");
  assert.equal(fake.quoteCalls, asked);

  // The page itself: it must answer, no help is folded under the button, and its quote line
  // stands in the page's own markup, empty until the browser fills it.
  await pagesSite(t);
  const page = await visit("/staff/");
  assert.equal(page.status, 200, "the staff page answers");
  const body = await page.text();
  assert.doesNotMatch(body, /About Signing In|data-staff-help/, "no help is folded under the sign-in button");
  assert.match(body, /data-staff-quote hidden/, "the page carries its quote line, hidden and empty until the browser fills it");
});

test("with the status check on, Connect not answering keeps a session as it was for half an hour, then nothing works until it answers", async () => {
  for (const mode of ["down", "refuse", "badsig", "replay"]) {
    await freshServer();
    const fake = fakeConnect({ statusCheck: true });
    useConnect(fake.cfg);
    const { cookie } = await signIn(fake);
    await age(11);
    assert.equal((await meFor(cookie)).canRead, true, `${mode}: a first check, which a replay will resend`);

    fake.status = mode;
    fake.scopes = ["site.edit"];
    await age(11);
    const kept = await meFor(cookie);
    assert.deepEqual([kept.canRead, kept.canPublish], [true, true], `${mode}: eleven minutes after Connect's last answer, kept as it was`);

    await age(20);
    assert.equal(await meFor(cookie), 401, `${mode}: half an hour on, refused`);
    assert.equal(await formsList(cookie), 401, mode);
    assert.equal((await handle(staffPost("/api/staff/outbox/retry", {}, cookie), ip())).status, 401, mode);
    assert.equal((await handle(staffPost("/api/staff/edit/save", SKIP, cookie), ip())).status, 401, mode);
    assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 1, `${mode}: an outage is not a sign-out`);

    fake.status = "ok";
    const back = await meFor(cookie);
    assert.deepEqual([back.canRead, back.canEdit, back.canPublish], [false, true, false], `${mode}: Connect answering again brings the session back, as Connect now says`);
  }
});

test("a session ends after thirty minutes unused, and use starts the count again (H-P1)", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const idle = (minutes) => q("UPDATE staff_sessions SET seen_at = seen_at - $1::int * interval '1 minute'", [minutes]);
  await idle(29);
  assert.equal((await meFor(cookie)).canEdit, true, "twenty-nine minutes unused: still signed in");
  await idle(29);
  assert.equal((await meFor(cookie)).canEdit, true, "the call between was itself a use, so the count started again");
  await idle(31);
  assert.equal(await meFor(cookie), 401, "thirty-one minutes unused: the session is over, however much of its twelve hours is left");
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 0, "the row is gone, not merely refused");
});

test("publishing asks for an authentication within ten minutes, and the staff page says so (H-P1)", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  assert.equal((await meFor(cookie)).publishAgain, false);
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie }), ip())).status, 200, "just signed in: the publish file downloads");
  await q("UPDATE staff_sessions SET auth_at = auth_at - interval '11 minutes'");
  assert.equal((await meFor(cookie)).publishAgain, true, "the page says a fresh sign-in is needed to publish");
  assert.deepEqual(await refusal(await handle(get("/api/staff/edits?download=1", { cookie }), ip())), [403, "auth.fresh"]);
  assert.equal((await handle(staffPost("/api/staff/edit/save", SKIP, cookie), ip())).status, 200, "changing words is not publishing: it still works");
});

test("the ten minutes are measured from the note's auth_time when Connect sends it (H-P1)", async () => {
  await freshServer();
  const fake = fakeConnect();
  fake.authTime = -11 * 60; // the person proved themselves to Connect eleven minutes before the handoff
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  assert.deepEqual(await refusal(await handle(get("/api/staff/edits?download=1", { cookie }), ip())), [403, "auth.fresh"],
    "signed in here a moment ago, but the authentication behind it is eleven minutes old");
});

test("a publish-level act asks Connect even with the standing check off (PF-5)", async () => {
  await freshServer();
  const fake = fakeConnect(); // statusCheck off: nothing else in this test asks Connect
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie }), ip())).status, 200);
  assert.equal(fake.statusCalls, 0, "a new note is not checked again at once");

  /* Five minutes on — the session, its last word from Connect and its authentication all
     five minutes old together (ageAll), a state a real session can be in and one a
     publish can still succeed from — the publish asks Connect first, and Connect's word
     governs. The ask has to be reachable from here: an ask set at the freshness window's
     own length could only fire on a publish the freshness rule had already refused. */
  fake.scopes = ["site.edit"]; // Connect takes publishing away
  await ageAll(5);
  assert.deepEqual(await refusal(await handle(get("/api/staff/edits?download=1", { cookie }), ip())), [403, "staff.forbidden"], "the publish-time word governs, not the hours-old note");
  assert.equal(fake.statusCalls, 1);

  // Switched off in Connect entirely: a fresh session (the one above no longer holds
  // publishing at all, and is refused on that ground alone) ends at its first publish.
  fake.scopes = ["forms.read:*", "site.edit", "site.publish"];
  const fresh = await signIn(fake);
  fake.active = false; // and switched off in Connect after signing in
  await ageAll(5);
  assert.deepEqual(await refusal(await handle(get("/api/staff/edits?download=1", { cookie: fresh.cookie }), ip())), [401, "auth.again"], "switched off: the session ends at the publish, not at the end of its twelve hours");
  assert.equal(await meFor(fresh.cookie), 401);
});

test("when Connect cannot answer at publish time, a recent authentication carries the publish and an old one does not (PF-5, H-P1)", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  fake.status = "down";
  await ageAll(5); // five minutes since Connect's last word, so the publish asks — and hears nothing
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie }), ip())).status, 200, "the authentication behind the session is still fresh, so the publish goes ahead");
  await q("UPDATE staff_sessions SET auth_at = auth_at - interval '11 minutes'");
  assert.deepEqual(await refusal(await handle(get("/api/staff/edits?download=1", { cookie }), ip())), [403, "auth.fresh"], "with the authentication old too, the publish waits for a fresh sign-in");
});

/* A save publishes at once, so the targets that change what visitors can reach — the
   site's shared parts, a live block's switch, a ribbons block's fields — are the publish
   scope's (docs/DECISIONS.md), and an account holding only site.edit is refused them,
   while its ordinary words still save and a publisher's saves go through. */
test("a save that changes what visitors can reach takes publishing, not just editing", async () => {
  await freshServer();
  const editor = fakeConnect({ scopes: ["site.edit"] });
  useConnect(editor.cfg);
  const e = await signIn(editor);
  const source = await (await handle(get("/api/staff/edit/source?page=pg-ribbons", { cookie: e.cookie }), ip())).json();
  const ribbonWord = source.entries.find((x) => x.target === "page:pg-ribbons:b-rb-causes/meanings/teal_purple/causes/0");
  assert.ok(ribbonWord, "the ribbons page's source carries a ribbon's own words");
  const banner = source.entries.find((x) => x.target === "site:supportLine/enabled");
  assert.ok(banner, "and the support line's switch");
  assert.equal((await handle(staffPost("/api/staff/edit/save", SKIP, e.cookie), ip())).status, 200, "an editor's ordinary words still save");
  const navLabel = serverContent().editable["site:nav/0/label"];
  assert.equal((await handle(staffPost("/api/staff/edit/save", { target: "site:nav/0/label", expected: navLabel.shown, value: "Who We Are" }, e.cookie), ip())).status, 200,
    "and a menu entry's name: a word, not a destination, so the edit scope's");
  /* The ribbons case reads the block's kind from the shipped pages, which the server
     content carries as its floor (ops/build.mjs); this harness's content carries none,
     so the one shipped page under test is put in, in the build's own shape, for the
     refusals — a refusal publishes nothing — and taken out again after. */
  const kept = serverContent();
  const ribbonsPage = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pages/ribbons.json"), "utf8"));
  useContent({ ...kept, render: { floor: { site: kept.site, pages: [ribbonsPage] } } });
  const reach = [
    ["the support line's switch", { target: "site:supportLine/enabled", expected: banner.current, value: banner.current === "true" ? "false" : "true" }],
    ["a menu link's address", { target: "site:nav/0/href", expected: "https://example.org/before", value: "https://example.org/after" }],
    ["a live block's switch", { target: "page:pg-home:b-home-announce/enabled", expected: "true", value: "false" }],
    ["a ribbon's own words", { target: ribbonWord.target, expected: ribbonWord.current, value: "Words an editor may not publish" }],
  ];
  try {
    for (const [what, body] of reach) {
      assert.deepEqual(await refusal(await handle(staffPost("/api/staff/edit/save", body, e.cookie), ip())), [403, "staff.forbidden"], `an editor alone is refused ${what}`);
    }
  } finally { useContent(kept); }

  const publisher = fakeConnect({ scopes: ["site.edit", "site.publish"] });
  useConnect(publisher.cfg);
  const p = await signIn(publisher);
  assert.equal((await handle(staffPost("/api/staff/edit/save", { target: "site:supportLine/enabled", expected: banner.current, value: banner.current }, p.cookie), ip())).status, 200,
    "a publisher saves the support line's switch (here, unchanged)");
  useContent({ ...serverContent(), render: { floor: { site: serverContent().site, pages: [ribbonsPage] } } });
  try {
    assert.equal((await handle(staffPost("/api/staff/edit/save", { target: ribbonWord.target, expected: ribbonWord.current, value: ribbonWord.current }, p.cookie), ip())).status, 200,
      "and a ribbon's words (here, unchanged)");
  } finally { useContent(kept); }
});

/* The rights pair are publish-level acts like the other five publish routes: the list
   hands over visitors' addresses and words, and completing a request sends a notice
   from the site's verified sender. Both pass the publish gate, and the completion
   takes JSON only, as the other staff mutations do. */
test("the rights list and its completion pass the publish gate, and the completion takes JSON only", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  assert.equal((await handle(get("/api/staff/rights", { cookie }), ip())).status, 200, "a fresh publisher reads the rights list");
  await ageAll(11); // the authentication behind the session is eleven minutes old
  assert.deepEqual(await refusal(await handle(get("/api/staff/rights", { cookie }), ip())), [403, "auth.fresh"],
    "eleven minutes on, the rights list waits for a fresh sign-in, like every other publish-level read of personal records");
  const fresh = await signIn(fake);
  assert.deepEqual(await refusal(await handle(staffPost("/api/staff/rights/complete", { id: "1" }, fresh.cookie, { json: false }), ip())), [415, "body.type"],
    "a form-encoded completion is refused, as the other staff mutations refuse it");
});

/* The step-up's basis: a note carrying auth_time rests on it; a note carrying only the
   handoff's moment is recorded as exactly that, in the session and in the staff page's
   answer — never as a fresh proof of credentials. */
test("the session records what its authentication time rests on, and the staff page's answer names it", async () => {
  await freshServer();
  const withTime = fakeConnect();
  withTime.authTime = -120; // Connect's note carries the proof, two minutes before the handoff
  useConnect(withTime.cfg);
  const a = await signIn(withTime);
  assert.equal((await meFor(a.cookie)).authBasis, "auth_time", "a note with auth_time: the step-up rests on the proof itself");
  assert.equal((await one("SELECT auth_basis FROM staff_sessions ORDER BY created_at DESC LIMIT 1")).auth_basis, "auth_time");

  const handoffOnly = fakeConnect(); // no auth_time, as Connect sends until its H-C5 work lands
  useConnect(handoffOnly.cfg);
  const b = await signIn(handoffOnly);
  assert.equal((await meFor(b.cookie)).authBasis, "iat", "a note with only iat: the answer says the step-up rests on the handoff");
  assert.equal((await one("SELECT auth_basis FROM staff_sessions ORDER BY created_at DESC LIMIT 1")).auth_basis, "iat");
});

test("a note's auth_time is used only when it can be the proof it claims to be", async () => {
  const { verifyAssertion } = await import("../netlify/lib/connect.mjs");
  const cfg = { ssoSecret: "test-sso-secret-made-up-for-this-file-only-too" };
  const nowS = Math.floor(Date.now() / 1000);
  const note = (extra) => {
    const assertion = { v: 1, iss: CONNECT, aud: "badgersupports-public", iat: nowS, exp: nowS + 120, nonce: "",
      sub: "u-test-0001", name: "Robin Example", active: true, scopes: ["site.publish"], ...extra };
    return [assertion, hmac(cfg.ssoSecret, sortedJson(assertion))];
  };
  const [a1, s1] = note({ auth_time: nowS - 300 });
  assert.deepEqual([verifyAssertion(cfg, a1, s1, {}).authTime, verifyAssertion(cfg, a1, s1, {}).authBasis], [nowS - 300, "auth_time"],
    "a proof five minutes before the handoff is the step-up's clock");
  const [a2, s2] = note({});
  assert.deepEqual([verifyAssertion(cfg, a2, s2, {}).authTime, verifyAssertion(cfg, a2, s2, {}).authBasis], [nowS, "iat"],
    "no auth_time: the handoff's own moment, named as such");
  const [a3, s3] = note({ auth_time: nowS + 90 });
  assert.deepEqual([verifyAssertion(cfg, a3, s3, {}).authTime, verifyAssertion(cfg, a3, s3, {}).authBasis], [nowS, "iat"],
    "an auth_time after the note was minted is not evidence: the handoff's moment stands instead");
});

/* ------------------------------------------------------------------ forms into Connect */

test("a submission reaches Connect after its reply, as the words the person chose", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0201-aaaa", projection: "no" })), ip());
  assert.equal(res.status, 200);
  const { ref } = await res.json();
  await deliveriesSettled();

  assert.equal(fake.received.length, 1);
  const got = fake.received[0];
  assert.equal(got.ref, ref);
  assert.equal(got.form, "workshop-request");
  assert.equal(got.formTitle, serverContent().forms["workshop-request"].title);
  assert.equal(got.version, 1);
  assert.equal(got.anonymous, false);
  assert.deepEqual(got.answers.topics, ["Stress management and self-care"], "option words, not ids");
  assert.equal(got.answers.projection, "No");
  assert.equal(got.answers.affiliation, "Example Hall Council");
  assert.ok(got.columns.some((c) => c.id === "topics" && c.label), "Connect is told every column the form can have");
  assert.ok(!Number.isNaN(Date.parse(got.receivedAt)));

  const out = await one("SELECT o.state, o.attempts FROM outbox o JOIN submissions s ON s.id = o.submission_id WHERE s.ref = $1 AND o.kind = 'connect.ingest'", [ref]);
  assert.deepEqual({ ...out }, { state: "sent", attempts: 0 });
  assert.deepEqual((await many("SELECT kind FROM submission_events WHERE kind = 'delivered'")).map((r) => r.kind), ["delivered"]);

  // Pressing Send again is the same submission, and nothing more goes to Connect.
  await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0201-aaaa", projection: "no" })), ip());
  await deliveriesSettled();
  assert.equal(fake.received.length, 1);
});

test("a delivery that fails waits longer each time, shows as failing, and Try again sends it", async () => {
  await freshServer();
  const fake = fakeConnect();
  fake.ingest = "refuse";
  useConnect(fake.cfg);
  const { ref } = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0301-aaaa" })), ip())).json();
  await deliveriesSettled();

  const row = () => one(`SELECT o.state, o.attempts, o.last_error, extract(epoch FROM o.next_at - now())::int AS wait
                           FROM outbox o JOIN submissions s ON s.id = o.submission_id WHERE s.ref = $1 AND o.kind = 'connect.ingest'`, [ref]);
  let r = await row();
  assert.equal(r.state, "failed");
  assert.equal(r.attempts, 1);
  assert.equal(r.last_error, "connect.refused");
  assert.ok(r.wait > 100 && r.wait <= 120, `two minutes, not ${r.wait}s`);
  await deliverDue();
  assert.equal((await row()).attempts, 1, "nothing is sent again before its wait is up");
  await deliverDue({ force: true });
  r = await row();
  assert.equal(r.attempts, 2);
  assert.ok(r.wait > 220 && r.wait <= 240, `four minutes, not ${r.wait}s`);
  // Near the ceiling: the next wait would be sixteen minutes with no cap on it. (What happens AT the
  // ceiling — the row parks, and only a person's Try again claims it — is the outbox suite's own test.)
  await q(`UPDATE outbox SET attempts = ${MAX_ATTEMPTS - 2} WHERE kind = 'connect.ingest'`);
  await deliverDue({ force: true });
  assert.ok((await row()).wait <= 6 * 3600, "never more than six hours");

  // The staff page shows it failing; Try again sends it once Connect takes it.
  const { cookie } = await signIn(fake);
  const forms = await (await handle(get("/api/staff/forms", { cookie }), ip())).json();
  await deliveriesSettled();
  assert.equal(forms.connect, true);
  const wr = forms.forms.find((f) => f.key === "workshop-request");
  assert.equal(wr.total, 1);
  assert.equal(wr.delivery.failed, 1);
  assert.equal(wr.delivery.lastError, "connect.refused");

  fake.ingest = "ok";
  const retry = await handle(staffPost("/api/staff/outbox/retry", {}, cookie), ip());
  assert.equal(retry.status, 200);
  const rb = await retry.json();
  assert.equal(rb.sent, 1);
  assert.equal(rb.failed, 0);
  assert.equal(rb.forms.find((f) => f.key === "workshop-request").delivery.sent, 1);
  assert.equal((await row()).state, "sent");
  assert.ok(fake.stored.has(ref));

  const after = await (await handle(get("/api/staff/forms", { cookie }), ip())).json();
  assert.equal(after.forms.find((f) => f.key === "workshop-request").delivery.sent, 1, "the forms list shows the answer reached Connect");
  assert.deepEqual(fake.stored.get(ref).answers.topics, ["Stress management and self-care"], "and Connect holds the answer itself, where it is read");

  // The receipt list (workflow review P7): form, time and delivery state for the newest
  // submissions, with no answer content anywhere in the reply.
  const receipts = await (await handle(get("/api/staff/forms/workshop-request/receipts", { cookie }), ip())).json();
  assert.equal(receipts.total, 1, "the receipt list counts the form's submissions");
  assert.deepEqual(Object.keys(receipts.items[0]).sort(), ["delivery", "receivedAt", "ref"], "a receipt carries only its reference, its time and its delivery state");
  assert.equal(receipts.items[0].ref, ref);
  assert.equal(receipts.items[0].delivery, "sent");
  assert.ok(!JSON.stringify(receipts).includes("Stress management"), "no answer content appears in the receipt list");
  const receiptsRefused = await handle(get("/api/staff/forms/programming-feedback/receipts", { cookie }), ip());
  assert.equal(receiptsRefused.status, 200, "a reader of every form may read its receipts");
  const noRead = fakeConnect({ scopes: ["forms.switch:workshop-request"] });
  useConnect(noRead.cfg);
  const sw = await signIn(noRead);
  assert.deepEqual(await refusal(await handle(get("/api/staff/forms/workshop-request/receipts", { cookie: sw.cookie }), ip())), [403, "staff.forbidden"], "receipts need the form's read permission, not only its switch");
  useConnect(fake.cfg);

  // Connect not answering at all is a failure like any other, never a lost submission.
  fake.ingest = "down";
  await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0302-bbbb", affiliation: "Another Example Hall" })), ip());
  await deliveriesSettled();
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'connect.ingest' ORDER BY id")).map((x) => x.state), ["sent", "failed"]);
  assert.equal((await one("SELECT last_error FROM outbox WHERE kind = 'connect.ingest' AND state = 'failed'")).last_error, "connect.unreachable");
});

test("opening the staff page sends nothing, and Try again sends only the forms the reader may read", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["forms.read:*"] });
  fake.ingest = "refuse";
  useConnect(fake.cfg);
  const send = async (path, body) => (await (await handle(post(path, body), ip())).json()).ref;
  const workshop = await send("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0401-aaaa" }));
  const feedback = await send("/api/forms/programming-feedback/submit", {
    // craft_activity's choices are generated at build time from the craft nights list
    // (ops/craft-options.mjs); in the fixture build its newest choice is painting_night.
    _form: "programming-feedback", _version: "1", _key: "k-0402-bbbb", category: "craft", craft_activity: "painting_night", craft_enjoyed: "Calm room.",
  });
  await deliveriesSettled();
  // Both failed once and are due again; Connect now takes anything it is sent.
  await q("UPDATE outbox SET next_at = now() WHERE kind = 'connect.ingest'");
  fake.ingest = "ok";
  const rows = async () => Object.fromEntries((await many(
    `SELECT s.form_key, o.state FROM outbox o JOIN submissions s ON s.id = o.submission_id WHERE o.kind = 'connect.ingest'`)).map((r) => [r.form_key, r.state]));
  const as = async (scopes) => { fake.scopes = scopes; return (await signIn(fake)).cookie; };
  const retry = (cookie, opts) => handle(staffPost("/api/staff/outbox/retry", {}, cookie, opts), ip());
  assert.deepEqual(await rows(), { "workshop-request": "failed", "programming-feedback": "failed" });

  // Reading is reading, even for a reader of every form.
  const all = await as(["forms.read:*"]);
  assert.equal((await handle(get("/api/staff/forms", { cookie: all }), ip())).status, 200);
  await deliveriesSettled();
  assert.deepEqual(await rows(), { "workshop-request": "failed", "programming-feedback": "failed" }, "opening the staff page sent something");
  assert.equal(fake.received.length, 0);

  // A reader of a form with nothing waiting sends nothing.
  const other = await retry(await as(["forms.read:email-list"]));
  assert.equal(other.status, 200);
  assert.deepEqual(((b) => [b.sent, b.failed, b.forms.map((f) => f.key)])(await other.json()), [0, 0, ["email-list"]]);
  assert.deepEqual(await rows(), { "workshop-request": "failed", "programming-feedback": "failed" }, "an unrelated reader's Try again sent another form");

  // Editing or publishing words is not reading answers.
  const editor = await retry(await as(["site.edit", "site.publish"]));
  assert.deepEqual([editor.status, (await editor.json()).error], [403, "staff.forbidden"]);

  // Asked directly, without a session or from another site, the server says no and sends nothing.
  const reader = await as(["forms.read:workshop-request"]);
  assert.equal((await retry("")).status, 401);
  assert.equal((await retry(reader, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await retry(reader, { headers: { cookie: reader, "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal(fake.received.length, 0);

  // A reader of one form sends that form's answers and leaves the other's alone.
  const mine = await retry(reader);
  const mb = await mine.json();
  assert.deepEqual([mb.sent, mb.failed, mb.forms.map((f) => f.key)], [1, 0, ["workshop-request"]]);
  assert.deepEqual(await rows(), { "workshop-request": "sent", "programming-feedback": "failed" });
  assert.deepEqual(fake.received.map((b) => b.ref), [workshop]);

  // forms.read:* covers every form, so its Try again sends the rest.
  const rest = await (await retry(all)).json();
  assert.deepEqual([rest.sent, rest.failed], [1, 0]);
  assert.deepEqual(fake.received.map((b) => b.ref), [workshop, feedback]);
});

/* ------------------------------------------------------------------ the edit button */

const HERO = "page:pg-home:b-home-hero/title";

test("the edit button saves words, will not overwrite someone else's unseen, and puts the original back", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["site.edit", "site.publish"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);

  const source = await (await handle(get("/api/staff/edit/source?page=pg-home", { cookie }), ip())).json();
  const hero = source.entries.find((e) => e.target === HERO);
  assert.ok(hero, "the home page's title can be edited");
  assert.equal(hero.waiting, false);
  assert.ok(source.entries.some((e) => e.target === "text:page.skip"), "lines every page shares come too");
  assert.ok(source.entries.some((e) => e.target.startsWith("site:nav/")), "and the menus");
  assert.ok(!source.entries.some((e) => e.target.startsWith("page:pg-about:")), "but not other pages' words");
  assert.equal((await handle(get("/api/staff/edit/source?page=../etc", { cookie }), ip())).status, 400);

  const saved = await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: hero.current, value: "  badger supports, together  " }, cookie), ip());
  assert.equal(saved.status, 200);
  const s = await saved.json();
  assert.equal(s.changed, true);
  assert.equal(s.entry.current, "badger supports, together", "trimmed");
  assert.equal(s.entry.by, "Robin Example");
  // A permitted save publishes (owner, 24 Oct 2026): it is revision 1, and nothing waits.
  assert.equal(s.published?.n, 1, "the save is the published revision");
  assert.equal(s.publishError, null);
  assert.equal(s.entry.waiting, false);
  assert.equal(s.waiting, 0);
  const me = await (await handle(get("/api/staff/me", { cookie }), ip())).json();
  assert.equal(me.waiting, 0);
  assert.equal(me.published.n, 1);
  assert.deepEqual((await currentRevision()).edits, { [HERO]: "badger supports, together" });

  // Someone who opened the box before that save cannot overwrite it without seeing it.
  const stale = await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: hero.current, value: "badger supports!" }, cookie), ip());
  assert.equal(stale.status, 409);
  const { reference: staleRef, ...staleRest } = await stale.json();
  assert.match(staleRef, /^E430 \u00b7 [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/, "the refusal carries its error reference");
  assert.deepEqual(staleRest, { ok: false, error: "edit.conflict", current: "badger supports, together" });

  for (const [value, code] of [["<b>badger</b>", "edit.markup"], ["   ", "edit.empty"], ["https://elsewhere.test/", "edit.value"], ["x".repeat(2001), "edit.long"], [42, "edit.value"]]) {
    const bad = await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: "badger supports, together", value }, cookie), ip());
    assert.equal(bad.status, 422, code);
    assert.equal((await bad.json()).error, code);
  }
  for (const target of ["page:pg-home:b-home-hero/id", "page:pg-home:b-nowhere/title", "text:no.such.key", "nonsense"]) {
    const bad = await handle(staffPost("/api/staff/edit/save", { target, expected: "", value: "words" }, cookie), ip());
    assert.equal(bad.status, 400, target);
    assert.equal((await bad.json()).error, "edit.target", target);
  }

  // Putting the original back is a save like any other, and the row stays.
  const back = await (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: "badger supports, together", value: hero.original }, cookie), ip())).json();
  assert.equal(back.changed, true);
  assert.equal(back.entry.waiting, false);
  assert.equal(back.waiting, 0);
  assert.equal(back.published.n, 2, "putting it back publishes too");
  assert.deepEqual((await currentRevision()).edits, {});
  const rows = await many("SELECT target, value, previous, edited_by FROM content_edits");
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ target: HERO, value: hero.original, previous: "badger supports, together", edited_by: "u-test-0001" }]);
  const file = await (await handle(get("/api/staff/edits", { cookie }), ip())).json();
  assert.deepEqual(file.edits, {}, "an edit equal to the shipped words is not in the file");

  // Each save that changes words publishes the next revision; a save that changes nothing publishes nothing.
  const changed = await (await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to Content", value: "Skip to the page" }, cookie), ip())).json();
  assert.equal(changed.published.n, 3);
  const same = await (await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to the page", value: "Skip to the page" }, cookie), ip())).json();
  assert.equal(same.changed, false);
  assert.equal(same.published, null);
  assert.equal((await currentRevision()).n, 3);
});

test("every saved version is kept, newest first, and Restore saves an earlier one again as the newest", async () => {
  const db = await freshServer();
  const fake = fakeConnect({ scopes: ["site.edit"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const history = (target) => handle(get(`/api/staff/edit/history?target=${encodeURIComponent(target)}`, { cookie }), ip());
  const save = async (expected, value) => (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected, value }, cookie), ip())).json();
  const shipped = serverContent().editable[HERO].shown;

  const none = await history(HERO);
  assert.equal(none.status, 200);
  assert.equal(none.headers.get("cache-control"), "no-store");
  assert.deepEqual(await none.json(), { ok: true, target: HERO, original: shipped, versions: [] });

  await save(shipped, "first words");
  await save("first words", "second words");
  await save("second words", "second words"); // nothing changed, so no new version
  const two = await (await history(HERO)).json();
  assert.deepEqual(two.versions.map((v) => v.value), ["second words", "first words"]);
  assert.ok(two.versions.every((v) => v.by === "Robin Example" && !Number.isNaN(Date.parse(v.at))));
  assert.ok(!JSON.stringify(two).includes("u-test-0001"), "Connect's id for the person stays on the server");

  // Restore is a save of an earlier version's words: the same checks, and it becomes the newest.
  const restored = await save("second words", two.versions[1].value);
  assert.deepEqual([restored.changed, restored.entry.current], [true, "first words"]);
  const stale = await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: "second words", value: "second words" }, cookie), ip());
  assert.equal(stale.status, 409, "a Restore from a box opened before that is refused like any stale save");
  const three = await (await history(HERO)).json();
  assert.deepEqual(three.versions.map((v) => v.value), ["first words", "second words", "first words"]);
  assert.deepEqual(three.versions.slice(1).map((v) => v.id), two.versions.map((v) => v.id), "earlier versions keep their place");

  // The history only grows: every row is exactly as it was written.
  const rows = await many("SELECT value, previous, edited_by FROM content_edit_history WHERE target = $1 ORDER BY id", [HERO]);
  assert.deepEqual(rows.map((r) => [r.value, r.previous, r.edited_by]), [
    ["first words", shipped, "u-test-0001"], ["second words", "first words", "u-test-0001"], ["first words", "second words", "u-test-0001"]]);

  for (const target of ["text:no.such.key", "page:pg-home:b-home-hero/id", "nonsense", ""]) {
    const bad = await history(target);
    assert.equal(bad.status, 400, target);
    assert.equal((await bad.json()).error, "edit.target", target);
  }

  // Words saved before the history existed start it with their latest version, once.
  await q("INSERT INTO content_edits (target, value, previous, edited_by, edited_name) VALUES ($1, $2, $3, $4, $5)",
    ["text:page.skip", "Skip ahead", "Skip to Content", "u-test-0002", "Sam Example"]);
  await migrate(db);
  await migrate(db);
  const kept = await (await history("text:page.skip")).json();
  assert.deepEqual(kept.versions.map((v) => [v.value, v.by]), [["Skip ahead", "Sam Example"]]);
  assert.equal((await many("SELECT 1 FROM content_edit_history WHERE target = $1", [HERO])).length, 3, "and nothing else is copied");
});

test("values that are not words: each kind is checked on the server, saved with history, and published like words", async () => {
  await freshServer();
  /* The session holds publishing as well as editing: three of the cases below are
     publish-level saves (a block's switch and its dates, a menu link's address), which
     an editor alone is now refused before any value is looked at — that refusal is the
     "changes what visitors can reach" test's ground; this one is about the values. */
  const fake = fakeConnect({ scopes: ["site.edit", "site.publish"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const shipped = serverContent().editable;
  const save = async (target, value) => {
    const res = await handle(staffPost("/api/staff/edit/save", { target, expected: shipped[target].shown, value }, cookie), ip());
    return [res.status, await res.json()];
  };
  const cases = [
    ["page:pg-home:b-home-hero/primary/href", "link", "/about/what-we-do/", [["http://elsewhere.example/", "edit.link"], ["javascript:alert(1)", "edit.link"], ["https://user:pw@example.org/", "edit.link"], ["/a page/", "edit.markup"]]],
    ["page:pg-home:b-home-hero/circles/0/media", "media", "m-peer-couch", [["https://elsewhere.example/x.jpg", "edit.media"], ["m-no-such-photo", "edit.media"]]],
    ["page:pg-home:b-home-announce/enabled", "boolean", "false", [["maybe", "edit.choice"]]],
    ["page:pg-home:b-home-announce/endsOn", "date", "2026-12-01", [["2026-02-30", "edit.date"], ["soon", "edit.date"]]],
    ["page:pg-craft-nights:b-cn-recent/show", "choice", "all", [["everything", "edit.choice"]]],
    ["page:pg-craft-nights:b-cn-recent/recent", "number", "3", [["-1", "edit.number"], ["4.5", "edit.number"], ["1000", "edit.number"]]],
    ["site:nav/0/children/0/href", "link", "https://example.org/about", [["ftp://example.org/", "edit.link"]]],
  ];
  for (const [target, kind, good, bad] of cases) {
    assert.equal(shipped[target]?.kind, kind, `${target} is a ${kind}`);
    const source = await (await handle(get(`/api/staff/edit/source?page=${target.split(":")[1].startsWith("pg-") ? target.split(":")[1] : "pg-home"}`, { cookie }), ip())).json();
    assert.equal(source.entries.find((e) => e.target === target)?.kind, kind, `the edit box is told ${target} is a ${kind}`);
    for (const [value, code] of bad) {
      const [status, body] = await save(target, value);
      assert.deepEqual([status, body.error], [422, code], `${target} refuses ${value}`);
    }
    const [status, body] = await save(target, good);
    assert.equal(status, 200, target);
    assert.equal(body.entry.current, good);
    assert.ok(body.published?.n >= 1, `${target} is published`);
  }
  const revision = await currentRevision();
  assert.deepEqual(Object.keys(revision.edits).sort(), cases.map((c) => c[0]).sort());
  // A line filled in where it shows can be changed too, with a placeholder dropped or kept —
  // placeholders are optional everywhere (ruling, 28 November 2026), so both saves land.
  assert.equal(shipped["text:strip.count"]?.shown, "{{n}} of {{total}}");
  const [droppedStatus, droppedBody] = await save("text:strip.count", "{{n}} photos");
  assert.equal(droppedStatus, 200);
  assert.equal(droppedBody.entry.current, "{{n}} photos");
  shipped["text:strip.count"].shown = "{{n}} photos"; // the next save starts from what is there now
  assert.equal((await save("text:strip.count", "Photo {{n}} of {{total}}"))[0], 200);
  // History and Restore are the same as for words.
  const hist = await (await handle(get(`/api/staff/edit/history?target=${encodeURIComponent(cases[0][0])}`, { cookie }), ip())).json();
  assert.deepEqual(hist.versions.map((v) => v.value), ["/about/what-we-do/"]);
});

test("a save whose revision cannot be written is kept and says so, and Refresh now publishes it", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["site.edit"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const hero = serverContent().editable[HERO];
  let down = true;
  const store = memoryStore();
  useStore({ kind: "flaky", get: (k) => (down ? Promise.reject(new Error("store down")) : store.get(k)), set: (k, v) => (down ? Promise.reject(new Error("store down")) : store.set(k, v)) });
  const was = console.error;
  console.error = () => {};
  try {
    const s = await (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: hero.shown, value: "badger supports, kept" }, cookie), ip())).json();
    assert.equal(s.changed, true);
    assert.equal(s.published, null);
    assert.equal(s.publishError, "publish.unavailable");
    assert.equal(s.entry.current, "badger supports, kept", "the words are kept");
    assert.equal(s.entry.waiting, true, "and are not on the site yet");
    const me = await (await handle(get("/api/staff/me", { cookie }), ip())).json();
    assert.equal(me.publishError, "publish.unavailable", "the staff page is told why");
    down = false;
    const r = await handle(staffPost("/api/staff/refresh", {}, cookie), ip());
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.published.n, 1);
    assert.equal(body.publishError, undefined);
    assert.deepEqual((await store.get("current")).edits, { [HERO]: "badger supports, kept" });
  } finally { console.error = was; }
});

test("Refresh now: editors and publishers only, from this site, JSON, bounded, and it clears the pages, the feeds and the Resources data", async () => {
  await freshServer();
  const cleared = [];
  usePurger(async (tags) => { cleared.push(...tags); });
  try {
    const as = async (opts) => { const f = fakeConnect(opts); useConnect(f.cfg); return signIn(f); };
    const reader = await as({ scopes: ["forms.read:*"] });
    const editor = await as({ scopes: ["site.edit"] });
    const publisher = await as({ scopes: ["site.publish"], name: "Avery Example" });
    const refresh = (cookie, opts) => handle(staffPost("/api/staff/refresh", {}, cookie, opts), ip());

    assert.equal((await handle(post("/api/staff/refresh", {}), ip())).status, 401, "signed out");
    const denied = await refresh(reader.cookie);
    assert.equal(denied.status, 403, "reading answers is not editing; no title grants it");
    assert.equal((await denied.json()).error, "staff.forbidden");
    assert.equal((await refresh(editor.cookie, { origin: "https://elsewhere.example" })).status, 403, "a page elsewhere cannot send it");
    assert.equal((await refresh(editor.cookie, { json: false })).status, 415, "a plain form post cannot either");
    assert.deepEqual(cleared, [], "nothing was cleared by a refused ask");

    const ok = await refresh(editor.cookie);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(cleared, ["page", "events", "resources-data"]);
    const first = await noteGet("events-forgotten");
    assert.ok(first?.token, "item 9 (b): it leaves a note every running copy reads before using Connect's list it holds");
    const refused = await refresh(publisher.cookie);
    assert.equal(refused.status, 429, "one a minute for the whole site");
    assert.equal((await refused.json()).lastRefreshedAt, undefined,
      "Q-3332: a site-throttle refusal carries no other refresh's completion timestamp");
    await q("DELETE FROM rate_limits WHERE bucket = 'refresh:site'");
    assert.equal((await refresh(publisher.cookie)).status, 200, "site.publish may refresh too");
    assert.notEqual((await noteGet("events-forgotten")).token, first.token, "each Refresh now leaves a new note");
    // The fake Connect gives each account the same Connect id (u-test-0001), so these count as one person's:
    // three so far, the refused one included.
    for (let i = 0; i < 2; i++) { await q("DELETE FROM rate_limits WHERE bucket = 'refresh:site'"); assert.equal((await refresh(editor.cookie)).status, 200); }
    await q("DELETE FROM rate_limits WHERE bucket = 'refresh:site'");
    assert.equal((await refresh(editor.cookie)).status, 200, "the sixth in the hour");
    await q("DELETE FROM rate_limits WHERE bucket = 'refresh:site'");
    assert.equal((await refresh(editor.cookie)).status, 429, "and no seventh");
  } finally { usePurger(null); }
});

test("item 8: a save clears its page and the event answer that page's script reads back; a shared word clears them all", async () => {
  await freshServer();
  const cleared = [];
  usePurger(async (tags) => { cleared.push(tags); });
  try {
    const fake = fakeConnect({ scopes: ["site.edit"] });
    useConnect(fake.cfg);
    const { cookie } = await signIn(fake);
    const WEEK = "page:pg-home:b-home-week/title";
    const source = await (await handle(get("/api/staff/edit/source?page=pg-home", { cookie }), ip())).json();
    const week = source.entries.find((e) => e.target === WEEK);
    assert.ok(week, "a word in the home page's event block can be edited");
    const saved = await (await handle(staffPost("/api/staff/edit/save", { target: WEEK, expected: week.current, value: "This Week, Saved" }, cookie), ip())).json();
    assert.equal(saved.published?.n, 1);
    assert.deepEqual(cleared, [["page:pg-home", "events:pg-home"]], "the page, and its event blocks the script swaps in");
    const skip = await (await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to Content", value: "Skip to the page" }, cookie), ip())).json();
    assert.equal(skip.published?.n, 2);
    assert.deepEqual(cleared[1], ["page", "events"], "a line every page shares clears every page and every feed");
  } finally { usePurger(null); }
});

test("the download is the file a publish lays over the site, and the built pages show the new words", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["site.edit", "site.publish"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const shipped = serverContent().editable;
  for (const [target, value] of [[HERO, "badger supports, together"], ["text:page.skip", "Skip to the page"], ["site:nav/0/label", "What we run"]]) {
    const res = await handle(staffPost("/api/staff/edit/save", { target, expected: shipped[target].shown, value }, cookie), ip());
    assert.equal(res.status, 200, target);
  }

  const dl = await handle(get("/api/staff/edits?download=1", { cookie }), ip());
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get("content-disposition"), 'attachment; filename="edits.json"');
  assert.equal(dl.headers.get("cache-control"), "no-store");
  const file = JSON.parse(await dl.text());
  assert.equal(file.schema, "bss.edits/1");
  assert.deepEqual(file.edits, { [HERO]: "badger supports, together", "site:nav/0/label": "What we run", "text:page.skip": "Skip to the page" });
  // The file records the floor each edit was saved against: the words the files held when it was saved.
  assert.deepEqual(file.floors, { [HERO]: shipped[HERO].shown, "site:nav/0/label": shipped["site:nav/0/label"].shown, "text:page.skip": shipped["text:page.skip"].shown });

  // The build reads it as content/edits.json would be read.
  const edits = readEditsFile(file);
  const c = loadContent({ edits, editsFloors: readEditsFloors(file) });
  assert.deepEqual([...c.edits.applied].sort(), Object.keys(file.edits).sort());
  assert.deepEqual(c.edits.skipped, []);
  assert.equal(c.pages.find((p) => p.id === "pg-home").blocks.find((b) => b.id === "b-home-hero").title, "badger supports, together");
  assert.equal(c.text["page.skip"], "Skip to the page");
  assert.equal(c.site.nav[0].label, "What we run");
  assert.deepEqual(c.editable[HERO], { ...c.editable[HERO], shown: "badger supports, together", floor: shipped[HERO].shown });

  const out = path.join(ROOT, "local/test-build-edits");
  await build({ out, serverDir: path.join(ROOT, "local/test-build-edits-server"), media: false, today: "2026-10-20", edits });
  const home = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(home, /badger supports, together/);
  assert.match(home, /Skip to the page/);
  assert.match(home, /What we run/);

  // Once that publish is live, nothing waits, and the next download still carries the words.
  useContent({ ...serverContent(), editable: c.editable, text: c.text, site: c.site });
  const me = await (await handle(get("/api/staff/me", { cookie }), ip())).json();
  assert.equal(me.waiting, 0);
  const again = await (await handle(get("/api/staff/edits", { cookie }), ip())).json();
  assert.deepEqual(again.edits, file.edits);
  // And putting one back after the publish carries the undo in the next file.
  await handle(staffPost("/api/staff/edit/save", { target: "text:page.skip", expected: "Skip to the page", value: "Skip to Content" }, cookie), ip());
  const undo = await (await handle(get("/api/staff/edits", { cookie }), ip())).json();
  assert.equal(undo.edits["text:page.skip"], undefined);
  assert.equal(undo.waiting, 0, "the save published the undo (owner, 24 Oct 2026: a permitted save publishes)");
});

/* ------------------------------------------------------------------ §12, against the local rig (fixture) */

test("§12 staff-only caching: every private, sign-in and form answer is no-store and carries nothing for the CDN", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip(7));
  const shipped = serverContent().editable;
  const asked = [
    get("/api/staff/me", { cookie }), get("/api/staff/forms", { cookie }),
    get("/api/staff/forms/workshop-request/receipts", { cookie }), get("/api/staff/forms/workshop-request/delivery", { cookie }),
    get("/api/staff/edit/source?page=pg-home", { cookie }), get(`/api/staff/edit/history?target=${encodeURIComponent(HERO)}`, { cookie }),
    get("/api/staff/edits", { cookie }), get("/api/staff/edits?download=1", { cookie }), get("/api/staff/nowhere", { cookie }),
    get("/api/staff/me"), get("/api/auth/status", { cookie }), get("/api/auth/start", { json: false }), get("/api/auth/callback?state=x&code=y", { json: false }),
    staffPost("/api/staff/edit/save", { target: HERO, expected: shipped[HERO].shown, value: "badger supports, cached nowhere" }, cookie),
    staffPost("/api/staff/outbox/retry", {}, cookie), staffPost("/api/staff/refresh", {}, cookie),
    post("/api/forms/workshop-request/submit", workshopAnswers({ group_notes: "A second request." })), post("/api/auth/signout", {}, { headers: { cookie } }),
  ];
  for (const req of asked) {
    const res = await handle(req, ip(8));
    const where = `${req.method} ${new URL(req.url).pathname}${new URL(req.url).search} (${res.status})`;
    if (/\/(receipts|delivery)$/.test(new URL(req.url).pathname)) assert.equal(res.status, 200, `${where}: a successful answer, whose headers are the ones checked`);
    assert.equal(res.headers.get("cache-control"), "no-store", where);
    for (const h of ["netlify-cdn-cache-control", "cdn-cache-control", "netlify-cache-tag", "netlify-vary"]) assert.equal(res.headers.get(h), null, `${where}: ${h}`);
  }
});

test("§12 analytics leakage: a page the API draws is not counted and not for search engines", async () => {
  await freshServer();
  const pages = [
    await handle(post("/api/forms/workshop-request/submit", { ...workshopAnswers(), email: "not an email" }, { json: false }), ip(9)),
    await handle(get("/api/auth/callback?state=x&code=y", { json: false }), ip(9)),
    await handle(get("/api/calendar/connect-nothing.ics", { json: false }), ip(9)),
    await handle(post("/api/mood", { mood: "great" }, { json: false }), ip(9)),
  ];
  for (const res of pages) {
    const body = await res.text();
    assert.match(res.headers.get("content-type"), /^text\/html/);
    assert.match(body, /data-analytics="none"/, `${res.status}: not counted`);
    assert.match(body, /<meta name="robots" content="noindex">/, `${res.status}: not for search engines`);
  }
});

test("§12 editor to public page: a save is on the page the next visitor gets, and Restore puts it back", async () => {
  await freshServer();
  const out = path.join(ROOT, "local/test-build-editor-to-page");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", edits: {} });
  const content = JSON.parse(fs.readFileSync(path.join(out, "_server/server.json"), "utf8"));
  useContent(content);
  useDist(out);
  const fake = fakeConnect({ scopes: ["site.edit"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const visitor = async () => (await handlePage(new Request(`${ORIGIN}/`), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") })).text();
  const before = await visitor();
  assert.equal(before, fs.readFileSync(path.join(out, "index.html"), "utf8"));
  const shown = content.editable[HERO].shown;
  const s = await (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: shown, value: "Made-up words for the visitor" }, cookie), ip())).json();
  assert.equal(s.published.n, 1);
  const after = await visitor();
  assert.match(after, /Made-up words for the visitor/);
  assert.doesNotMatch(after, /Robin Example|u-test-0001/, "nothing about the editor reaches the page");
  const back = await (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: "Made-up words for the visitor", value: shown }, cookie), ip())).json();
  assert.equal(back.published.n, 2);
  assert.equal(await visitor(), before, "putting the words back gives the build's page byte for byte");
});

/* ------------------------------------------------------------------ the form switch (item 17) */

test("item 17: the switch opens and closes a form with no deploy, Open needs a second yes, and only forms.switch may use it", async () => {
  await freshServer();
  const out = path.join(ROOT, "local/test-build-form-switch");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", edits: {} });
  useContent(JSON.parse(fs.readFileSync(path.join(out, "_server/server.json"), "utf8")));
  useDist(out);
  const cleared = [];
  usePurger(async (tags) => { cleared.push(...tags); });
  try {
    const as = async (opts) => { const f = fakeConnect(opts); useConnect(f.cfg); return signIn(f); };
    const reader = await as({ scopes: ["forms.read:*"] });
    const other = await as({ scopes: ["forms.switch:workshop-request"] });
    const switcher = await as({ scopes: ["forms.switch:*"], name: "Avery Example" });
    const flip = (cookie, key, body, opts) => handle(staffPost(`/api/staff/forms/${key}/switch`, body, cookie, opts), ip());
    const visitor = async (p) => (await handlePage(new Request(`${ORIGIN}${p}`), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") })).text();
    const FORM = "resource-problem", PAGE = "/forms/resource-problem/";
    const built = await visitor(PAGE);
    /* Each render mints its own form nonce (PF-8), so the nonce is set aside before the
       byte-for-byte comparison; everything else must match the build exactly. */
    const noNonce = (html) => html.replace(/name="_nonce" value="[^"]*"/g, 'name="_nonce" value="per-render"');
    assert.equal(noNonce(built), noNonce(fs.readFileSync(path.join(out, "forms/resource-problem/index.html"), "utf8")), "no switch row: the build's page byte for byte");
    assert.doesNotMatch(built, /data-form-closed/, "shipped open");
    await setSwitch(FORM, "closed", "fixture");
    assert.match(await visitor(PAGE), /data-form-closed="resource-problem"/, "a director closed it");

    assert.equal((await handle(post(`/api/staff/forms/${FORM}/switch`, { state: "open", confirm: FORM }), ip())).status, 401, "signed out");
    assert.deepEqual(await refusal(await flip(reader.cookie, FORM, { state: "open", confirm: FORM })), [403, "staff.forbidden"], "reading answers is not switching");
    assert.deepEqual(await refusal(await flip(other.cookie, FORM, { state: "open", confirm: FORM })), [403, "staff.forbidden"], "another form's switch");
    assert.equal((await flip(switcher.cookie, FORM, { state: "open", confirm: FORM }, { origin: "https://elsewhere.example" })).status, 403, "a page elsewhere");
    assert.equal((await flip(switcher.cookie, FORM, { state: "open", confirm: FORM }, { json: false })).status, 415, "a plain form post");
    assert.deepEqual(await refusal(await flip(switcher.cookie, FORM, { state: "open" })), [409, "switch.confirm"], "Open with no second yes");
    assert.deepEqual(await refusal(await flip(switcher.cookie, FORM, { state: "open", confirm: "workshop-request" })), [409, "switch.confirm"], "a yes for another form");
    assert.deepEqual(await refusal(await flip(switcher.cookie, FORM, { state: "on" })), [400, "switch.state"]);
    assert.deepEqual(await refusal(await flip(switcher.cookie, "no-such-form", { state: "closed" })), [404, "form.unknown"]);
    assert.deepEqual((await many("SELECT form_key, state FROM form_state")).map((r) => [r.form_key, r.state]), [[FORM, "closed"]], "nothing refused was written");
    assert.deepEqual(cleared, [], "and nothing was cleared");

    const opened = await flip(switcher.cookie, FORM, { state: "open", confirm: FORM });
    assert.equal(opened.status, 200);
    assert.equal(opened.headers.get("cache-control"), "no-store");
    assert.deepEqual(await opened.json(), { ok: true, key: FORM, state: "open" });
    assert.deepEqual({ ...(await one("SELECT state, changed_by FROM form_state WHERE form_key = $1", [FORM])) }, { state: "open", changed_by: "u-test-0001" });
    assert.deepEqual(cleared.sort(), [`form:${FORM}`, "page:pg-form-resource-problem"], "its page and its state answer, nothing else");
    const open = await visitor(PAGE);
    assert.doesNotMatch(open, /data-form-closed/);
    assert.match(open, /<button type="submit" class="btn" data-submit>/, "the next visitor gets the form");
    assert.doesNotMatch(open, /Avery Example|u-test-0001/, "nothing about the director reaches the page");
    const state = await handle(new Request(`${ORIGIN}/api/forms/${FORM}/state`), ip());
    assert.equal((await state.json()).state, "open");
    assert.equal(state.headers.get("netlify-cache-tag"), `form:${FORM}`, "the state answer can be cleared by its own tag");

    const list = await (await handle(get("/api/staff/forms", { cookie: switcher.cookie }), ip())).json();
    const card = list.forms.find((f) => f.key === FORM);
    assert.deepEqual([card.state, card.canSwitch, card.canRead, card.total], ["open", true, false, 0], "a switcher sees the switch, not the answers");
    const me = await (await handle(get("/api/staff/me", { cookie: switcher.cookie }), ip())).json();
    assert.deepEqual([me.canSwitch, me.canRead], [true, false]);
    const rlist = await (await handle(get("/api/staff/forms", { cookie: reader.cookie }), ip())).json();
    assert.equal(rlist.forms.find((f) => f.key === FORM).canSwitch, false);

    cleared.length = 0;
    const closed = await flip(switcher.cookie, FORM, { state: "closed" });
    assert.deepEqual(await closed.json(), { ok: true, key: FORM, state: "closed" }, "Close needs no second yes");
    assert.deepEqual(cleared.sort(), [`form:${FORM}`, "page:pg-form-resource-problem"]);
    assert.match(await visitor(PAGE), /data-form-closed="resource-problem"/);

    // A door to a form shows its state on the pages that carry the door: the home page's doors
    // carry the closed tag, and Get Involved's opening stops offering the paid path.
    await flip(switcher.cookie, "staff-application", { state: "closed" });
    cleared.length = 0;
    const doors = async () => {
      const [home, gi] = [await visitor("/"), await visitor("/join/get-involved/")];
      const chips = (home.match(/chip--closed/g) || []).length;
      const paidOffered = /track=paid/.test(gi) || gi.includes("volunteer and paid roles");
      return [chips, paidOffered ? 0 : 1];
    };
    const shut = await doors();
    assert.ok(shut.every((n) => n > 0), "the staff application's door says Applications Closed");
    assert.equal((await flip(switcher.cookie, "staff-application", { state: "open", confirm: "staff-application" })).status, 200);
    assert.deepEqual(cleared.sort(), ["form:staff-application", "page:pg-form-apply", "page:pg-get-involved", "page:pg-home"]);
    assert.deepEqual(await doors(), shut.map((n) => n - 1), "open: the doors drop the tag");
    await flip(switcher.cookie, "staff-application", { state: "closed" });
    assert.deepEqual(await doors(), shut);
  } finally { usePurger(null); }
});

test("item 17: a switch the CDN could not clear still holds, and the reply says the pages may lag", async () => {
  await freshServer();
  usePurger(async () => { throw Object.assign(new Error("down"), { code: "purge.unavailable" }); });
  try {
    const f = fakeConnect({ scopes: ["forms.switch:workshop-request"] });
    useConnect(f.cfg);
    const { cookie } = await signIn(f);
    const r = await handle(staffPost("/api/staff/forms/workshop-request/switch", { state: "closed" }, cookie), ip());
    assert.deepEqual(await r.json(), { ok: true, key: "workshop-request", state: "closed", purgeError: "purge.unavailable" });
    assert.equal((await currentForm("workshop-request")).state, "closed", "the server refuses a send at once");
  } finally { usePurger(null); }
});

test("item 17: a form serves its shipped state until the switch decides; then the switch alone says open or closed", async () => {
  await freshServer();
  useContent({ ...serverContent(), forms: servedForms(serverContent().forms) });
  const at = await currentForm("workshop-request");
  assert.deepEqual([at.state, at.def.elsewhere ? "elsewhere" : null], ["open", null], "no switch row: the shipped open state stands");
  await setSwitch("workshop-request", "closed", "test");
  const shut = await currentForm("workshop-request");
  assert.deepEqual([shut.state, shut.def.elsewhere], ["closed", undefined], "closed by a director: its own message, not a Google Form");
  await setSwitch("workshop-request", "open", "test");
  assert.equal((await currentForm("workshop-request")).state, "open");
});

test("a shipped intake window closes a form with no saved dates on its own date; saved dates replace it", async () => {
  await freshServer();
  const before = Date.parse("2026-12-19T05:58:00Z"), after = Date.parse("2026-12-19T05:59:00Z");
  /* Load the content as a build at the controlled instant `before` would have
     served it: ops/build.mjs pre-applies the shipped window at load time
     (servedForms with the real clock), so a build made after the shipped close
     hands currentForm a definition already closed and the window logic under
     test never speaks. servedForms only ever flips an open form to closed, so
     restoring the shipped "open" state reproduces exactly the definition a
     build at `before` would have served. Assertions below are unchanged. */
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "staff-application": { ...serverContent().forms["staff-application"], state: "open" } } });
  const open = await currentForm("staff-application", { now: before });
  assert.deepEqual([open.state, open.settings.closesAt, open.settings.version], ["open", "2026-12-18T23:59", 0]);
  const ended = await currentForm("staff-application", { now: after });
  assert.deepEqual([ended.state, ended.stateReason], ["closed", "ended"]);
  /* Saved dates replace the shipped window: a later saved close keeps the form open
     across the shipped cutoff, and the form then ends on the saved date instead. */
  await saveFormSettings("staff-application", { version: 0, opensAt: "", closesAt: "2027-01-15T12:00", deadline: "", googleFormUrl: "" }, "test");
  const replaced = await currentForm("staff-application", { now: after });
  assert.deepEqual([replaced.state, replaced.settings.closesAt, replaced.settings.version], ["open", "2027-01-15T12:00", 1]);
  const savedEnded = await currentForm("staff-application", { now: Date.parse("2027-01-15T18:00:00Z") });
  assert.deepEqual([savedEnded.state, savedEnded.stateReason], ["closed", "ended"]);
});

/* ------------------------------------------------------------------ pages: drafts, preview, restore (item 16) */

let pagesBuild = null;
/* One build for these cases, a fresh database and store for each, and every purge recorded. */
async function pagesSite(t) {
  await freshServer();
  if (!pagesBuild) {
    const out = path.join(ROOT, "local/test-build-pages");
    await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", edits: {} });
    pagesBuild = { out, content: JSON.parse(fs.readFileSync(path.join(out, "_server/server.json"), "utf8")) };
  }
  useContent(pagesBuild.content);
  useDist(pagesBuild.out);
  const cleared = [];
  usePurger(async (tags) => { cleared.push(...tags); });
  t.after(() => usePurger(null));
  const as = async (scopes, name) => { const f = fakeConnect({ scopes, name }); useConnect(f.cfg); return (await signIn(f)).cookie; };
  return { cleared, as, content: pagesBuild.content };
}
const pagesNow = async (cookie) => (await handle(get("/api/staff/pages", { cookie }), ip())).json();
const change = async (cookie, body, opts) => { const r = await handle(staffPost("/api/staff/pages", body, cookie, opts), ip()); return { status: r.status, body: await r.json() }; };
const visit = (p) => handlePage(new Request(`${ORIGIN}${p}`), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
const preview = (cookie, id) => handle(get(`/api/staff/preview/${id}`, { cookie, json: false }), ip());
const saveWord = async (cookie, target, expected, value) => (await handle(staffPost("/api/staff/edit/save", { target, expected, value }, cookie), ip())).json();
const sourceOf = async (cookie, id) => (await (await handle(get(`/api/staff/edit/source?page=${id}`, { cookie }), ip())).json()).entries;
const menuOf = (html) => html.match(/<nav\b[\s\S]*?<\/nav>/)[0];

test("item 16: a new page is a draft only staff can preview; its words save like any other; a publisher puts it on", async (t) => {
  const { as, cleared } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"], "Avery Example");
  const before = await pagesNow(editor);
  assert.equal(before.ok, true);
  assert.ok(before.pages.some((p) => p.id === "pg-press" && p.state === "live" && p.path === "/operations/press/"));
  const made = await change(editor, { action: "add", expected: before.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = made.body.page;
  assert.equal(id, "pg-spring-retreat");
  assert.equal((await visit("/programs/spring-retreat/")).status, 404, "nobody outside the staff page sees a draft");
  const pv = await preview(editor, id);
  assert.equal(pv.status, 200);
  assert.equal(pv.headers.get("cache-control"), "no-store");
  assert.match(pv.headers.get("x-robots-tag") || "", /noindex/);
  assert.match(pv.headers.get("content-security-policy") || "", /frame-ancestors 'self'/);
  assert.match(await pv.text(), /<h1[^>]*>Spring Retreat</);
  assert.equal((await preview("", id)).status, 401);
  assert.equal((await preview(editor, "pg-nobody-made-this")).status, 404);

  const head = (await sourceOf(editor, id)).find((e) => /^page:pg-spring-retreat:b-[a-z0-9-]+\/title$/.test(e.target));
  assert.ok(head, "the new page's words are in the edit list");
  assert.equal((await saveWord(editor, head.target, head.current, "Spring Retreat 2027")).changed, true);
  assert.match(await (await preview(editor, id)).text(), /Spring Retreat 2027/);
  assert.equal((await visit("/programs/spring-retreat/")).status, 404, "a saved word does not put a draft on");

  const now = await pagesNow(editor);
  assert.equal((await change(editor, { action: "publish", expected: now.version, page: id, group: "nav-programs", label: "Spring Retreat" })).status, 403);
  cleared.length = 0;
  const on = await change(publisher, { action: "publish", expected: now.version, page: id, group: "nav-programs", label: "Spring Retreat" });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.ok(on.body.published?.n >= 1);
  assert.ok(cleared.includes("page"), "every page is cleared: the menu is on each, and the address was the 404 page");
  const live = await visit("/programs/spring-retreat/");
  assert.equal(live.status, 200);
  assert.match(await live.text(), /Spring Retreat 2027/);
  assert.match(menuOf(await (await visit("/")).text()), /<a [^>]*href="\/programs\/spring-retreat\/"[^>]*>\s*(?:<span class="nav-word"[^>]*>)?Spring Retreat(?:<\/span>)?\s*</, "in the menu, linked here");
  assert.equal((await pagesNow(editor)).pages.find((p) => p.id === id).state, "live");
});

test("item 16: a copy is a draft with new ids and the words as they stand, and none of the original's history", async (t) => {
  const { as, content } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const PR = "page:pg-press:b-pr-head/title";
  assert.equal((await saveWord(editor, PR, content.editable[PR].shown, "Press and Mentions")).changed, true);
  const v = await pagesNow(editor);
  const r = await change(editor, { action: "copy", expected: v.version, page: "pg-press", title: "Press Kit", path: "/operations/press-kit/" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.page;
  assert.equal(id, "pg-press-kit");
  const html = await (await preview(editor, id)).text();
  assert.match(html, /Press and Mentions/, "the words as they stand now");
  assert.match(html, /<title>Press Kit — Badger Supports<\/title>/);
  const original = new Set(Object.keys(content.editable).filter((k) => k.startsWith("page:pg-press:")).map((k) => k.split(":")[2].split("/")[0]));
  const copied = await sourceOf(editor, id);
  const own = copied.filter((e) => e.target.startsWith(`page:${id}:`));
  assert.ok(own.length >= 3);
  for (const e of own) assert.ok(!original.has(e.target.split(":")[2].split("/")[0]), `a new block id: ${e.target}`);
  const h = await (await handle(get(`/api/staff/edit/history?target=${encodeURIComponent(own[0].target)}`, { cookie: editor }), ip())).json();
  assert.deepEqual(h.versions, []);
  assert.equal((await visit("/operations/press/")).status, 200, "the original stays on");
  assert.equal((await visit("/operations/press-kit/")).status, 404, "the copy is a draft");
  const again = await change(editor, { action: "copy", expected: r.body.version, page: "pg-press", title: "Press Kit", path: "/operations/press-kit/" });
  assert.deepEqual([again.status, again.body.error], [422, "page.path.taken"]);
  const other = await change(editor, { action: "copy", expected: r.body.version, page: "pg-press", title: "Press Kit", path: "/press-kit/" });
  assert.equal(other.body.page, "pg-press-kit-2", "an id is never used twice");
  for (const page of ["pg-staff", "pg-not-found"]) {
    const no = await change(editor, { action: "copy", expected: other.body.version, page, title: "A Copy", path: "/a-copy/" });
    assert.deepEqual([no.status, no.body.error], [422, "page.fixed"], page);
  }
});

test("item 16: a retired page leaves the menu, its address goes where the publisher says or to the 404 page, and its id stays used", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const what = v.pages.find((p) => p.path === "/about/what-we-do/").id;
  assert.equal((await change(editor, { action: "retire", expected: v.version, page: "pg-press", to: what })).status, 403);
  const r = await change(publisher, { action: "retire", expected: v.version, page: "pg-press", to: what });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  for (const p of ["/operations/press/", "/operations/press"]) {
    const res = await visit(p);
    assert.equal(res.status, 301, p);
    assert.equal(res.headers.get("location"), "/about/what-we-do/");
    assert.match(res.headers.get("netlify-cache-tag") || "", /(^|,)page(,|$)/, "a purge reaches the move");
  }
  const faq = await change(publisher, { action: "retire", expected: r.body.version, page: "pg-about-faq" });
  assert.equal(faq.status, 200, JSON.stringify(faq.body));
  const gone = await visit("/about/faq/");
  assert.equal(gone.status, 404);
  assert.doesNotMatch(menuOf(await (await visit("/")).text()), /href="\/about\/faq\/"/, "off the menu");
  const taken = await change(editor, { action: "add", expected: faq.body.version, title: "Press", path: "/operations/press/" });
  assert.deepEqual([taken.status, taken.body.error], [422, "page.path.taken"]);
  const fresh = await change(editor, { action: "add", expected: faq.body.version, title: "Press", path: "/press/" });
  assert.equal(fresh.body.page, "pg-press-2", "a retired page's id is never given again");
  for (const page of ["pg-home", "pg-not-found", "pg-staff"]) {
    const no = await change(publisher, { action: "retire", expected: fresh.body.version, page });
    assert.deepEqual([no.status, no.body.error], [422, "page.fixed"], page);
  }
  const listed = (await pagesNow(editor)).pages.find((p) => p.id === "pg-press");
  assert.equal(listed.state, "retired");
});

test("item 13: Put Back returns a retired page with every change made since it was retired kept", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const what = v.pages.find((p) => p.path === "/about/what-we-do/").id;
  const ret = await change(publisher, { action: "retire", expected: v.version, page: "pg-about-faq", to: what });
  assert.equal(ret.status, 200, JSON.stringify(ret.body));
  const later = await change(publisher, { action: "details", expected: ret.body.version, page: "pg-press", title: "Press and Media" });
  assert.equal(later.status, 200, JSON.stringify(later.body));
  assert.equal((await pagesNow(editor)).pages.find((p) => p.id === "pg-about-faq").back, "live", "the list says where Put Back returns it");

  assert.equal((await change(editor, { action: "putBack", expected: later.body.version, page: "pg-about-faq" })).status, 403, "back on the site is a publisher's");
  const back = await change(publisher, { action: "putBack", expected: later.body.version, page: "pg-about-faq" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal((await visit("/about/faq/")).status, 200, "its address shows it again");
  assert.match(menuOf(await (await visit("/")).text()), /href="\/about\/faq\/"/, "and its menu entry is back");
  const now = await pagesNow(publisher);
  assert.equal(now.pages.find((p) => p.id === "pg-about-faq").state, "live");
  assert.equal(now.pages.find((p) => p.id === "pg-press").title, "Press and Media", "a change made after it was retired stays");
  const twice = await change(publisher, { action: "putBack", expected: back.body.version, page: "pg-about-faq" });
  assert.deepEqual([twice.status, twice.body.error], [422, "page.notRetired"]);

  const again = await change(publisher, { action: "retire", expected: back.body.version, page: "pg-about-faq" });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((await visit("/about/faq/")).status, 404, "retired again with nowhere named, the earlier destination is not kept");

  const made = await change(editor, { action: "add", expected: again.body.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  const drop = await change(editor, { action: "retire", expected: made.body.version, page: made.body.page });
  assert.equal(drop.status, 200, JSON.stringify(drop.body));
  assert.equal((await pagesNow(editor)).pages.find((p) => p.id === made.body.page).back, "draft");
  const up = await change(editor, { action: "putBack", expected: drop.body.version, page: made.body.page });
  assert.equal(up.status, 200, "a retired draft comes back a draft, by an editor");
  assert.equal((await pagesNow(editor)).pages.find((p) => p.id === made.body.page).state, "draft");
  assert.equal((await visit("/programs/spring-retreat/")).status, 404, "and visitors still cannot reach it");

  const made2 = await change(publisher, { action: "add", expected: up.body.version, title: "Fall Retreat", path: "/programs/fall-retreat/" });
  const on = await change(publisher, { action: "publish", expected: made2.body.version, page: made2.body.page });
  const off = await change(publisher, { action: "retire", expected: on.body.version, page: made2.body.page });
  const onAgain = await change(publisher, { action: "putBack", expected: off.body.version, page: made2.body.page });
  assert.equal(onAgain.status, 200, JSON.stringify(onAgain.body));
  assert.equal((await visit("/programs/fall-retreat/")).status, 200, "a page made here and put on the site comes back on the site");
});

test("item 13: a page retired before Put Back existed comes back live from the build, and a draft when it was made here", async () => {
  const backTo = structureModule.backTo || (() => "unknown");
  assert.equal(backTo({ state: "retired" }), "live");
  assert.equal(backTo({ state: "retired", page: { id: "pg-x" } }), "draft", "a restore retires a page made since without saying what it was");
  assert.equal(backTo({ state: "retired", page: { id: "pg-x" }, retiredFrom: "live" }), "live");
});

test("item 16: a new address keeps the old one working, and the menu reorders by entry, so its saved words follow", async (t) => {
  const { as, content } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  const ABOUT = "site:nav/0/label";
  assert.equal((await saveWord(editor, ABOUT, content.editable[ABOUT].shown, "Who We Are")).changed, true);
  const v = await pagesNow(publisher);
  assert.equal((await change(editor, { action: "details", expected: v.version, page: "pg-about-faq", path: "/about/questions/" })).status, 403);
  const moved = await change(publisher, { action: "details", expected: v.version, page: "pg-about-faq", path: "/about/questions/" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal((await visit("/about/questions/")).status, 200);
  for (const p of ["/about/faq/", "/about/faq"]) {
    const res = await visit(p);
    assert.deepEqual([res.status, res.headers.get("location")], [301, "/about/questions/"], p);
  }
  let menu = menuOf(await (await visit("/")).text());
  assert.match(menu, /href="\/about\/questions\/"/);
  assert.doesNotMatch(menu, /href="\/about\/faq\/"/);

  const m = (await pagesNow(publisher)).menu;
  assert.deepEqual(m.slice(0, 2).map((x) => x.id), ["nav-about", "nav-programs"]);
  const order = [m[1], m[0], ...m.slice(2)].map((x) => ({ id: x.id, ...(x.children ? { children: x.children.map((c) => c.id) } : {}) }));
  const re = await change(publisher, { action: "menu", expected: moved.body.version, menu: order });
  assert.equal(re.status, 200, JSON.stringify(re.body));
  menu = menuOf(await (await visit("/")).text());
  assert.ok(menu.indexOf("Programs") < menu.indexOf("Who We Are"), "Programs first, and About keeps its saved name");
  for (const bad of [[...order, { id: "nav-nobody" }], [...order, { id: order[0].id }]]) {
    const no = await change(publisher, { action: "menu", expected: re.body.version, menu: bad });
    assert.deepEqual([no.status, no.body.error], [422, "menu.entry"]);
  }
  const back = await change(publisher, { action: "details", expected: re.body.version, page: "pg-about-faq", path: "/about/faq/" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal((await visit("/about/faq/")).status, 200, "moving back takes the address back");
  assert.equal((await visit("/about/questions/")).headers.get("location"), "/about/faq/");
});

test("item 16: a stale tab is refused with what is there now; bad addresses and titles are refused; visitors reach none of it", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const reader = await as(["forms.read:*"]);
  const v = await pagesNow(editor);
  const first = await change(editor, { action: "add", expected: v.version, title: "First Page", path: "/first-page/" });
  assert.equal(first.status, 200);
  const stale = await change(editor, { action: "add", expected: v.version, title: "Second Page", path: "/second-page/" });
  assert.deepEqual([stale.status, stale.body.error, stale.body.current], [409, "pages.conflict", first.body.version]);
  for (const p of ["/api/x/", "/assets/x/", "/staff/x/", "no-slash/", "/no-final-slash", "/Caps/", "/two//slashes/", "/a/b/c/d/e/", "/", "/home/", "/about/faq/"]) {
    const no = await change(editor, { action: "add", expected: first.body.version, title: "A Page", path: p });
    assert.equal(no.status, 422, p);
    assert.match(no.body.error, /^page\.path/, p);
  }
  for (const title of ["", "   ", "x".repeat(121)]) {
    const no = await change(editor, { action: "add", expected: first.body.version, title, path: "/a-page/" });
    assert.deepEqual([no.status, no.body.error], [422, "page.title"]);
  }
  const unknown = await change(editor, { action: "fly", expected: first.body.version });
  assert.deepEqual([unknown.status, unknown.body.error], [400, "pages.action"]);
  assert.equal((await change(editor, { action: "add", expected: first.body.version, title: "A Page", path: "/a-page/" }, { json: false })).status, 415);
  assert.equal((await handle(get("/api/staff/pages"), ip())).status, 401);
  assert.equal((await handle(get("/api/staff/pages", { cookie: reader }), ip())).status, 403);
  assert.equal((await change("", { action: "add", expected: first.body.version, title: "A Page", path: "/a-page/" })).status, 401);
  assert.equal((await preview(reader, first.body.page)).status, 403);
});

test("item 16: an earlier version of the site comes back as the newest, words and pages together, and only a publisher may bring it", async (t) => {
  const { as, content } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  const shown = content.editable[HERO].shown;
  const a = await saveWord(publisher, HERO, shown, "Made-up words, version A");
  assert.equal(a.published.n, 1);
  const v = await pagesNow(publisher);
  const made = await change(publisher, { action: "add", expected: v.version, title: "Winter Fair", path: "/winter-fair/" });
  const on = await change(publisher, { action: "publish", expected: made.body.version, page: made.body.page });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal((await visit("/winter-fair/")).status, 200);
  const b = await saveWord(publisher, HERO, "Made-up words, version A", "Made-up words, version B");
  const list = await (await handle(get("/api/staff/versions", { cookie: editor }), ip())).json();
  assert.equal(list.ok, true);
  assert.deepEqual(list.versions.map((x) => x.n), Array.from({ length: b.published.n }, (_, i) => b.published.n - i), "the list is every revision this test created — the page publish between the two saves included — newest first, none missing");
  assert.equal(list.versions.at(-1).n, 1);
  const restore = (cookie, n, expected) => handle(staffPost(`/api/staff/versions/${n}/restore`, { expected }, cookie), ip());
  assert.equal((await restore(editor, 1, list.expected)).status, 403);
  const stale = await restore(publisher, 1, "0:0");
  assert.equal(stale.status, 409);
  const res = await restore(publisher, 1, list.expected);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.published.n, b.published.n + 1, "the earlier version is published as the newest");
  const home = await (await visit("/")).text();
  assert.match(home, /Made-up words, version A/);
  assert.doesNotMatch(home, /version B/);
  assert.equal((await visit("/winter-fair/")).status, 404, "a page made since that version comes off");
  const listed = (await pagesNow(editor)).pages.find((p) => p.id === made.body.page);
  assert.equal(listed.state, "retired", "and stays listed, so its id is never given again");
  const h = await (await handle(get(`/api/staff/edit/history?target=${encodeURIComponent(HERO)}`, { cookie: editor }), ip())).json();
  assert.deepEqual(h.versions.slice(0, 3).map((x) => x.value), ["Made-up words, version A", "Made-up words, version B", "Made-up words, version A"], "history only grows");
});

test("Q-3333: restore refuses a revision record publication never committed", async (t) => {
  const { as, content } = await pagesSite(t);
  const store = memoryStore();
  useStore(store);
  const publisher = await as(["site.edit", "site.publish"]);
  const a = await saveWord(publisher, HERO, content.editable[HERO].shown, "Made-up words, committed");
  assert.equal(a.published.n, 1);
  /* A reserved-but-uncommitted record, as publishRevision leaves behind when it writes
     revisions/<n> and `current` never moves to it. */
  await store.set("revisions/2", { schema: "bss.revision/1", n: 2, at: "2026-10-20T00:00:00.000Z", by: "test", stamp: 99, edits: { [HERO]: "Made-up words, never published" }, structure: null });
  const list = await (await handle(get("/api/staff/versions", { cookie: publisher }), ip())).json();
  const refused = await handle(staffPost("/api/staff/versions/2/restore", { expected: list.expected }, publisher), ip());
  assert.equal(refused.status, 404, await refused.clone().text());
  assert.equal((await refused.json()).error, "versions.unknown", "an uncommitted record is no published version");
  const ok = await handle(staffPost("/api/staff/versions/1/restore", { expected: list.expected }, publisher), ip());
  assert.equal(ok.status, 200, "restore of a genuinely published version still works");
});

/* ------------------------------------------------------------------ sections within a page (item 15, first slice) */

const sectionsOf = async (cookie, id) => { const r = await handle(get(`/api/staff/sections/${id}`, { cookie }), ip()); return { status: r.status, body: await r.json() }; };
const blockOrder = (html) => [...html.matchAll(/data-block="(b-[a-z0-9-]+)"/g)].map((m) => m[1]).filter((x, i, a) => a.indexOf(x) === i);
const twice = (html) => { const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]); return ids.filter((x, i) => ids.indexOf(x) !== i); };

test("item 15: a copied section has new ids and the words as they stand, its words save like any other, and the order saves", async (t) => {
  const { as, cleared, content } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const W = "page:pg-press:b-pr-herald/title";
  assert.equal((await saveWord(editor, W, content.editable[W].shown, "The Herald, Again")).changed, true);
  const s = await sectionsOf(editor, "pg-press");
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.deepEqual(s.body.sections.map((x) => x.id), ["b-pr-head", "b-pr-herald", "b-pr-cardinal"]);
  assert.deepEqual(s.body.sections.map((x) => x.head), [true, false, false], "the page's opening is marked");
  assert.equal(s.body.sections[1].name, "The Herald, Again", "named by its words as they stand");
  cleared.length = 0;
  const c = await change(editor, { action: "sectionCopy", expected: s.body.version, page: "pg-press", section: "b-pr-herald" });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.section, "b-pr-herald-c1");
  assert.ok(c.body.published?.n >= 1, "published like a save");
  assert.ok(cleared.includes("page"));
  const html = await (await visit("/operations/press/")).text();
  assert.deepEqual(blockOrder(html).filter((x) => x.startsWith("b-pr-")), ["b-pr-head", "b-pr-herald", "b-pr-herald-c1", "b-pr-cardinal"], "the copy sits after its original");
  assert.equal((html.match(/The Herald, Again/g) || []).length, 2, "the copy carries the words as they stand");
  assert.deepEqual(twice(html), [], "no id on the page twice");
  const own = (await sourceOf(editor, "pg-press")).find((e) => e.target === "page:pg-press:b-pr-herald-c1/title");
  assert.ok(own, "the copy's words are in the edit list");
  assert.equal((await saveWord(editor, own.target, own.current, "The Herald, Copied")).changed, true);
  const after = await (await visit("/operations/press/")).text();
  assert.match(after, /The Herald, Copied/);
  assert.match(after, /The Herald, Again/, "the original keeps its words");
  const now = await sectionsOf(editor, "pg-press");
  const order = ["b-pr-head", "b-pr-cardinal", "b-pr-herald-c1", "b-pr-herald"];
  const o = await change(editor, { action: "sectionOrder", expected: now.body.version, page: "pg-press", order });
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.deepEqual(blockOrder(await (await visit("/operations/press/")).text()).filter((x) => x.startsWith("b-pr-")), order);
  for (const bad of [["b-pr-cardinal", "b-pr-head", "b-pr-herald-c1", "b-pr-herald"], ["b-pr-head", "b-pr-herald"],
    ["b-pr-head", "b-pr-cardinal", "b-pr-herald-c1", "b-pr-herald", "b-pr-herald"], ["b-pr-head", "b-pr-cardinal", "b-pr-herald-c1", "b-nobody"], "b-pr-head"]) {
    const no = await change(editor, { action: "sectionOrder", expected: o.body.version, page: "pg-press", order: bad });
    assert.deepEqual([no.status, no.body.error], [422, "section.order"], JSON.stringify(bad));
  }
  const again = await change(editor, { action: "sectionCopy", expected: o.body.version, page: "pg-press", section: "b-pr-herald" });
  assert.equal(again.body.section, "b-pr-herald-c2", "an id is never given twice");
  const head = await change(editor, { action: "sectionCopy", expected: again.body.version, page: "pg-press", section: "b-pr-head" });
  assert.deepEqual([head.status, head.body.error], [422, "section.head"]);
  const feed = await change(editor, { action: "sectionCopy", expected: again.body.version, page: "pg-craft-nights", section: "b-cn-recent" });
  assert.deepEqual([feed.status, feed.body.error], [422, "section.kind"], "a section drawn from Connect's records is not copied");
  const gone = await change(editor, { action: "sectionCopy", expected: again.body.version, page: "pg-press", section: "b-nobody" });
  assert.deepEqual([gone.status, gone.body.error], [404, "section.unknown"]);
});

test("item 15: a retired section leaves the page and comes back where it was; the opening and linked sections stay; on a live page only a publisher retires", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  const P = "pg-about-what-we-do", URL_ = "/about/what-we-do/";
  const s = await sectionsOf(publisher, P);
  assert.deepEqual(s.body.sections.map((x) => x.id), ["b-wwd-head", "b-wwd-glance", "b-wwd-groups", "b-wwd-craft", "b-wwd-craft-gallery", "b-wwd-workshops", "b-wwd-more", "b-wwd-uhs"]);
  const first = await change(editor, { action: "sectionOrder", expected: s.body.version, page: P, order: ["b-wwd-head", "b-wwd-glance", "b-wwd-groups", "b-wwd-workshops", "b-wwd-craft", "b-wwd-craft-gallery", "b-wwd-more", "b-wwd-uhs"] });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const no = await change(editor, { action: "sectionRetire", expected: first.body.version, page: P, section: "b-wwd-craft" });
  assert.equal(no.status, 403, "retiring from a live page is a publisher's");
  const craftWords = async (page = P, block = "b-wwd-craft") => (await sourceOf(editor, page)).filter((e) => e.target.startsWith(`page:${page}:${block}/`)).length;
  const offered = await craftWords();
  assert.ok(offered > 0, "the section's words are in the edit list while it is on the page");
  const open = (await sourceOf(editor, P)).find((e) => e.target.startsWith(`page:${P}:b-wwd-craft/`) && !e.kind);
  const r = await change(publisher, { action: "sectionRetire", expected: first.body.version, page: P, section: "b-wwd-craft" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(!blockOrder(await (await visit(URL_)).text()).includes("b-wwd-craft"), "off the page visitors get");
  assert.equal(await craftWords(), 0, "a retired section's words leave the edit list");
  assert.equal((await saveWord(editor, open.target, open.current, "Made-up Words Kept")).changed, true, "a save already open on its words is still taken");
  const listed = await sectionsOf(editor, P);
  assert.deepEqual(listed.body.retired.map((x) => x.id), ["b-wwd-craft"]);
  const o = await change(editor, { action: "sectionOrder", expected: listed.body.version, page: P, order: ["b-wwd-head", "b-wwd-glance", "b-wwd-more", "b-wwd-groups", "b-wwd-workshops", "b-wwd-craft-gallery", "b-wwd-uhs"] });
  assert.equal(o.status, 200, JSON.stringify(o.body));
  const back = await change(editor, { action: "sectionBack", expected: o.body.version, page: P, section: "b-wwd-craft" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual(blockOrder(await (await visit(URL_)).text()).filter((x) => x.startsWith("b-wwd-")),
    ["b-wwd-head", "b-wwd-glance", "b-wwd-more", "b-wwd-groups", "b-wwd-workshops", "b-wwd-craft", "b-wwd-craft-gallery", "b-wwd-uhs"], "back after the section it followed when it went");
  assert.equal(await craftWords(), offered, "Put Back returns its words to the edit list");
  assert.match(await (await visit(URL_)).text(), /Made-up Words Kept/, "the words saved while it was retired show when it is back");
  const twiceBack = await change(editor, { action: "sectionBack", expected: back.body.version, page: P, section: "b-wwd-craft" });
  assert.deepEqual([twiceBack.status, twiceBack.body.error], [422, "section.notRetired"]);
  const head = await change(publisher, { action: "sectionRetire", expected: back.body.version, page: P, section: "b-wwd-head" });
  assert.deepEqual([head.status, head.body.error], [422, "section.head"]);
  const retireFrom = async (page, section) => change(publisher, { action: "sectionRetire", expected: (await sectionsOf(publisher, page)).body.version, page, section });
  const linkTo = async (page, href) => (await sourceOf(publisher, page)).find((e) => e.kind === "link" && e.current === href);
  // WF89-27 retargeted the hero's circles to the programme pages, so no built-in link lands
  // on the home Craft Nights section any more. Establish the cross-page anchor link
  // explicitly (the pattern used for the housing hub below): the 404 page's Home link is
  // saved pointing at the home page with the craft section's anchor, then retiring the
  // section must be refused because that link lands on it.
  const homeLink = await linkTo("pg-not-found", "/");
  assert.ok(homeLink, "the 404 page links home");
  const homeSaved = await saveWord(publisher, homeLink.target, homeLink.current, "/#craft");
  assert.equal(homeSaved.changed, true, JSON.stringify(homeSaved));
  assert.deepEqual((await retireFrom("pg-home", "b-home-craft")).body.error, "section.linked", "the hero's circle lands on its anchor");
  // Establish the cross-page anchor explicitly; referral defaults may link to the whole page.
  const housingLink = await linkTo("pg-referral-cards", "/initiatives/housing-hub/");
  assert.ok(housingLink);
  const housingSaved = await saveWord(publisher, housingLink.target, housingLink.current, "/initiatives/housing-hub/#resources");
  assert.equal(housingSaved.changed, true, JSON.stringify(housingSaved));
  assert.deepEqual((await retireFrom("pg-housing-hub", "b-hh-resources")).body.error, "section.linked", "another page links to its anchor");
  // REFINE-20 removed the FAQ head's jump links, including its own link to the
  // operations section, so no shipped link lands on it any more. Establish the
  // landing link explicitly (the pattern used above): one of the FAQ page's own
  // question links is saved pointing at the section's anchor.
  const faqLink = (await sourceOf(publisher, "pg-about-faq")).find((e) => e.kind === "link");
  assert.ok(faqLink, "the FAQ page carries a link to establish with");
  assert.equal((await saveWord(publisher, faqLink.target, faqLink.current, "#b-faq-ops")).changed, true);
  const own = await linkTo("pg-about-faq", "#b-faq-ops");
  assert.ok(own, "the FAQ links to its own section");
  assert.equal((await saveWord(publisher, own.target, own.current, "/about/")).changed, true);
  assert.deepEqual((await retireFrom("pg-about-faq", "b-faq-ops")).body.error, "section.linked", "a question inside it is still linked from What We Do");
  const far = await linkTo(P, "/about/faq/#q-dual-registration");
  assert.equal((await saveWord(publisher, far.target, far.current, "/about/faq/")).changed, true);
  assert.equal((await retireFrom("pg-about-faq", "b-faq-ops")).status, 200, "with no link landing on it, it may go");
  const v = await pagesNow(editor);
  const made = await change(editor, { action: "add", expected: v.version, title: "Spring Retreat", path: "/spring-retreat/" });
  const add = await change(editor, { action: "sectionAdd", expected: made.body.version, page: made.body.page, title: "When", words: "In April." });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.ok(await craftWords(made.body.page, add.body.section) > 0, "a section made here has its words in the edit list");
  const drop = await change(editor, { action: "sectionRetire", expected: add.body.version, page: made.body.page, section: add.body.section });
  assert.equal(drop.status, 200, "on a draft an editor retires");
  assert.equal(await craftWords(made.body.page, add.body.section), 0, "a retired section made here leaves the edit list too");
});

test("item 15: a new section is a Text section with the words typed in; bad words, stale tabs, fixed pages and other people are refused", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const reader = await as(["forms.read:*"]);
  const P = "pg-equity-belonging";
  const s = await sectionsOf(editor, P);
  const add = await change(editor, { action: "sectionAdd", expected: s.body.version, page: P, after: "b-eb-body", title: "Our Commitments", words: "We listen first.\n\nWe follow up." });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.section, "b-equity-belonging-s1");
  const html = await (await visit("/about/equity-belonging/")).text();
  assert.deepEqual(blockOrder(html).filter((x) => /^b-(eb|equity)/.test(x)), ["b-eb-head", "b-eb-body", "b-equity-belonging-s1", "b-eb-equity", "b-eb-belonging", "b-eb-close", "b-eb-cta"]);
  assert.match(html, /<h2 id="b-equity-belonging-s1-h">Our Commitments<\/h2>/);
  assert.match(html, /<p>We listen first\.<\/p><p>We follow up\.<\/p>/);
  const words = (await sourceOf(editor, P)).map((e) => e.target);
  assert.ok(words.includes("page:pg-equity-belonging:b-equity-belonging-s1/body/1"), "its words save with the edit button");
  const v = add.body.version;
  for (const [body, code] of [[{ words: "" }, "section.words"], [{ words: "   " }, "section.words"], [{ words: "<b>Bold</b>" }, "section.words"],
    [{ words: "https://example.invalid/" }, "section.words"], [{ words: "x".repeat(2001) }, "section.words"], [{ title: "x".repeat(121), words: "Fine." }, "section.title"],
    [{ after: "b-nobody", words: "Fine." }, "section.after"]]) {
    const no = await change(editor, { action: "sectionAdd", expected: v, page: P, ...body });
    assert.deepEqual([no.status, no.body.error], [422, code], JSON.stringify(body));
  }
  const stale = await change(editor, { action: "sectionAdd", expected: s.body.version, page: P, words: "Late." });
  assert.deepEqual([stale.status, stale.body.error, stale.body.current], [409, "pages.conflict", v]);
  for (const page of ["pg-staff", "pg-not-found"]) {
    const no = await change(editor, { action: "sectionAdd", expected: v, page, words: "Fine." });
    assert.deepEqual([no.status, no.body.error], [422, "section.fixed"], page);
    assert.equal((await sectionsOf(editor, page)).body.fixed, true, page);
  }
  assert.equal((await sectionsOf(editor, "pg-nobody")).status, 404);
  assert.equal((await sectionsOf("", P)).status, 401);
  assert.equal((await sectionsOf(reader, P)).status, 403);
  assert.equal((await change(reader, { action: "sectionAdd", expected: v, page: P, words: "Fine." })).status, 403);
  assert.equal((await change("", { action: "sectionAdd", expected: v, page: P, words: "Fine." })).status, 401);
});

test("item 15: an earlier version brings back the sections as they were, and a section made since stays listed as retired", async (t) => {
  const { as, content } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const first = await saveWord(publisher, HERO, content.editable[HERO].shown, "Made-up words, before the sections");
  const P = "pg-press";
  const s = await sectionsOf(publisher, P);
  const c = await change(publisher, { action: "sectionCopy", expected: s.body.version, page: P, section: "b-pr-cardinal" });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const o = await change(publisher, { action: "sectionOrder", expected: c.body.version, page: P, order: ["b-pr-head", "b-pr-cardinal", "b-pr-cardinal-c1", "b-pr-herald"] });
  assert.equal(o.status, 200, JSON.stringify(o.body));
  const list = await (await handle(get("/api/staff/versions", { cookie: publisher }), ip())).json();
  const res = await handle(staffPost(`/api/staff/versions/${first.published.n}/restore`, { expected: list.expected }, publisher), ip());
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(blockOrder(await (await visit("/operations/press/")).text()).filter((x) => x.startsWith("b-pr-")), ["b-pr-head", "b-pr-herald", "b-pr-cardinal"]);
  const after = await sectionsOf(publisher, P);
  assert.deepEqual(after.body.retired.map((x) => x.id), ["b-pr-cardinal-c1"], "kept, so its id and history are never given again");
  const again = await change(publisher, { action: "sectionCopy", expected: after.body.version, page: P, section: "b-pr-cardinal" });
  assert.equal(again.body.section, "b-pr-cardinal-c2");
});

const outline = (menu) => menu.map((x) => ({ id: x.id, ...(x.children ? { children: x.children.map((c) => c.id) } : {}) }));

test("item 15: an entry taken off the menu is listed and can be put back; a group comes back with its entries, a made entry to its group", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  assert.deepEqual(v.offMenu, [], "nothing is off the menu before a change");
  const without = outline(v.menu).filter((x) => x.id !== "nav-initiatives")
    .map((x) => (x.id === "nav-about" ? { ...x, children: x.children.filter((c) => c !== "nav-faq") } : x));
  const off = await change(publisher, { action: "menu", expected: v.version, menu: without });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  let menu = menuOf(await (await visit("/")).text());
  assert.doesNotMatch(menu, /href="\/about\/faq\/"/);
  assert.doesNotMatch(menu, />\s*Initiatives\s*</);

  const listed = await pagesNow(publisher);
  const faq = listed.offMenu.find((x) => x.id === "nav-faq");
  assert.deepEqual([faq?.group, faq?.href], ["nav-about", "/about/faq/"], "an entry is listed with the group it goes back to");
  const ini = listed.offMenu.find((x) => x.id === "nav-initiatives");
  assert.deepEqual(ini?.children?.map((c) => c.id), ["nav-housing", "nav-cards", "nav-ribbons", "nav-dogs", "nav-open-house"], "a group comes back with its entries");
  assert.ok(!listed.offMenu.some((x) => x.id === "nav-housing"), "a group's entries are listed once, inside it");

  const back = outline(listed.menu).map((x) => (x.id === "nav-about" ? { ...x, children: [...x.children, "nav-faq"] } : x));
  back.push({ id: "nav-initiatives", children: ["nav-housing", "nav-cards", "nav-ribbons", "nav-dogs", "nav-open-house"] });
  const on = await change(publisher, { action: "menu", expected: off.body.version, menu: back });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  menu = menuOf(await (await visit("/")).text());
  assert.match(menu, /href="\/about\/faq\/"/, "put back");
  assert.match(menu, /href="\/initiatives\/housing\/"|>\s*Initiatives\s*</);
  assert.deepEqual((await pagesNow(publisher)).offMenu, []);

  const made = await change(publisher, { action: "add", expected: on.body.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  const now = await pagesNow(publisher);
  const pub = await change(publisher, { action: "publish", expected: now.version, page: made.body.page, group: "nav-programs", label: "Spring Retreat" });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const m2 = outline((await pagesNow(publisher)).menu).map((x) => (x.id === "nav-programs" ? { ...x, children: x.children.filter((c) => c !== "nav-spring-retreat") } : x));
  const off2 = await change(publisher, { action: "menu", expected: pub.body.version, menu: m2 });
  assert.equal(off2.status, 200, JSON.stringify(off2.body));
  const spring = (await pagesNow(publisher)).offMenu.find((x) => x.id === "nav-spring-retreat");
  assert.deepEqual([spring?.label, spring?.group], ["Spring Retreat", "nav-programs"], "a made entry goes back to the group it was put on in");

  const ret = await change(publisher, { action: "retire", expected: off2.body.version, page: made.body.page });
  assert.equal(ret.status, 200, JSON.stringify(ret.body));
  const after = await pagesNow(publisher);
  assert.ok(!after.offMenu.some((x) => x.id === "nav-spring-retreat"), "an entry whose page is retired is not offered");
  const stale = outline(after.menu).map((x) => (x.id === "nav-programs" ? { ...x, children: [...x.children, "nav-spring-retreat"] } : x));
  const no = await change(publisher, { action: "menu", expected: ret.body.version, menu: stale });
  assert.deepEqual([no.status, no.body.error], [422, "menu.entry"]);
  const wrong = outline(after.menu).map((x) => (x.id === "nav-about" ? { ...x, children: [...x.children, "nav-housing"] } : x));
  assert.equal((await change(publisher, { action: "menu", expected: ret.body.version, menu: wrong })).status, 422, "an entry already on the menu is not named twice");
});

test("item 15: a group taken off is offered only with an entry that can come back", () => {
  const lay = (pages) => {
    const site = { nav: [{ id: "g", label: "G", children: [{ id: "a", label: "A", href: "/a/" }] }, { id: "b", label: "B", href: "/b/" }] };
    const doc = { ...emptyStructure(), menu: [{ id: "b" }], removed: ["g", "a"], pages };
    return layStructure(doc, { site, pages: [{ id: "pg-a", path: "/a/" }, { id: "pg-b", path: "/b/" }] }).offMenu;
  };
  assert.deepEqual(lay({}), [{ id: "g", label: "G", group: "", children: [{ id: "a", label: "A", href: "/a/" }] }]);
  assert.deepEqual(lay({ "pg-a": { state: "retired" } }), [], "its one entry's page is retired, so the group would draw nothing");
});

/* ------------------------------------------------------------------ the site's settings (item 15, third slice) */

/* Values no file, fallback or build holds, so a test can only pass when the setting itself is drawn. */
const SITE_NAME = "Sifting Badgers Test";
const SITE_DESC = "A made-up search description for this test alone, held by no file of the site.";
const SITE_EMAIL = "a11y-test@example.org";
const titlesOf = (html) => [html.match(/<title>([^<]*)<\/title>/)?.[1], html.match(/<meta property="og:title" content="([^"]*)"/)?.[1]];
const descOf = (html) => [html.match(/<meta name="description" content="([^"]*)"/)?.[1], html.match(/<meta property="og:description" content="([^"]*)"/)?.[1]];
const footerOf = (html) => html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
const accessLine = (html) => footerOf(html).match(/<p class="footer-access">([\s\S]*?)<\/p>/)[1];
const saveSettings = (cookie, settings, expected) => change(cookie, { action: "settings", expected, settings });
const newestDoc = async () => { const d = (await one("SELECT doc FROM site_structure ORDER BY id DESC LIMIT 1")).doc; return typeof d === "string" ? JSON.parse(d) : d; };
const homeTitle = async () => titlesOf(await (await visit("/")).text())[0];

test("item 15, settings (a): a publisher's new site name is in every page's title once, first on the home page and last on every other", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"], "Avery Example");
  const v = await pagesNow(editor);
  const made = await change(editor, { action: "add", expected: v.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await newestDoc()).pages[made.body.page].page.title, "Spring Retreat", "a page made here stores its title without the site's name");
  const on = await change(publisher, { action: "publish", expected: made.body.version, page: made.body.page });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(titlesOf(await (await visit("/programs/spring-retreat/")).text())[0], "Spring Retreat — Badger Supports", "before the change, the build's name");

  const saved = await saveSettings(publisher, { name: SITE_NAME }, on.body.version);
  assert.equal(saved.status, 200, `the settings save: ${JSON.stringify(saved.body)}`);
  assert.ok(saved.body.published?.n >= 1, "the change is published");
  const want = {
    "/": `${SITE_NAME} — peer support at UW–Madison`,
    "/about/our-team/": `Our Team — ${SITE_NAME}`,
    "/directions/sac-mhh/": `Directions to Student Mental Health Hub — ${SITE_NAME}`,
    "/about/our-team/avery-example/": `Avery Example, Executive Director — ${SITE_NAME}`,
    "/forms/email-list/": `Join Our Email List — ${SITE_NAME}`,
    "/programs/spring-retreat/": `Spring Retreat — ${SITE_NAME}`,
    "/staff/": `Staff Sign-In — ${SITE_NAME}`,
    "/no-such-page-here/": `Page Not Found — ${SITE_NAME}`,
  };
  for (const [p, title] of Object.entries(want)) {
    const [tab, og] = titlesOf(await (await visit(p)).text());
    assert.deepEqual([tab, og], [title, title], `${p}: <title> and og:title`);
    assert.equal(tab.split(SITE_NAME).length - 1, 1, `${p}: the name once`);
    assert.doesNotMatch(tab, /Badger Supports/, `${p}: the build's name is gone from the title`);
  }
  assert.deepEqual(titlesOf(await (await preview(editor, made.body.page)).text()), [want["/programs/spring-retreat/"], want["/programs/spring-retreat/"]], "the preview");
  const mood = await handle(post("/api/mood", { mood: "burnt_out" }, { json: false }), ip(9));
  assert.equal(titlesOf(await mood.text())[0], `Thanks for Checking In — ${SITE_NAME}`, "a page the API draws itself");
  const list = await pagesNow(editor);
  assert.equal(list.pages.find((p) => p.id === "pg-about-team").title, "Our Team", "the staff page lists titles without the name");
  assert.equal(list.pages.find((p) => p.id === made.body.page).title, "Spring Retreat");
  assert.equal(list.site.name, SITE_NAME, "the pages list carries the name now");
});

test("item 15, settings (b): the search description is the home page's, and a page made afterwards starts with it", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const saved = await saveSettings(publisher, { description: SITE_DESC }, v.version);
  assert.equal(saved.status, 200, `the settings save: ${JSON.stringify(saved.body)}`);
  assert.deepEqual(descOf(await (await visit("/")).text()), [SITE_DESC, SITE_DESC], "the home page's meta description and og:description");
  assert.notEqual(descOf(await (await visit("/about/our-team/")).text())[0], SITE_DESC, "another page keeps its own");
  const made = await change(publisher, { action: "add", expected: saved.body.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(descOf(await (await preview(publisher, made.body.page)).text()), [SITE_DESC, SITE_DESC], "a page made on the staff page starts with it");
  assert.equal((await pagesNow(publisher)).site.description, SITE_DESC);
});

test("item 15, settings (c): the accessibility email is the address the footer links, in its words or after them", async (t) => {
  const { as, content } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const saved = await saveSettings(publisher, { accessibilityEmail: SITE_EMAIL }, v.version);
  assert.equal(saved.status, 200, `the settings save: ${JSON.stringify(saved.body)}`);
  const link = `<a href="mailto:${SITE_EMAIL}">${SITE_EMAIL}</a>`;
  for (const p of ["/", "/about/our-team/", "/no-such-page-here/"]) {
    const html = await (await visit(p)).text();
    assert.equal(accessLine(html), `Feedback, questions or accessibility issues: ${link}`, `${p}: the footer's accessibility line`);
    assert.doesNotMatch(footerOf(html), /accessibility@badgersupports\.org/, `${p}: the build's address is gone from the footer`);
  }
  const T = "site:footer/accessibility";
  assert.equal((await saveWord(publisher, T, content.editable[T].shown, "Tell us what gets in your way.")).changed, true);
  assert.equal(accessLine(await (await visit("/")).text()), `Tell us what gets in your way. ${link}`, "words with no address: the words, then the address linked after them");
  assert.equal((await pagesNow(publisher)).site.accessibilityEmail, SITE_EMAIL);
});

test("item 15, settings (d): someone with site.edit alone is refused each of the three, and the structure does not move", async (t) => {
  const { as, cleared } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const v = await pagesNow(editor);
  for (const values of [{ name: SITE_NAME }, { description: SITE_DESC }, { accessibilityEmail: SITE_EMAIL }]) {
    const no = await saveSettings(editor, values, v.version);
    assert.deepEqual([no.status, no.body.error], [403, "staff.forbidden"], JSON.stringify(values));
  }
  assert.equal((await pagesNow(editor)).version, v.version, "the structure version did not move");
  assert.deepEqual(cleared, [], "nothing was cleared");
  assert.equal(await homeTitle(), "Badger Supports — peer support at UW–Madison");
});

test("item 15, settings (e): a stale tab is refused 409; another field, a bad address, an empty name or one with a dash are refused 422", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const first = await saveSettings(publisher, { name: SITE_NAME }, v.version);
  assert.equal(first.status, 200, `the settings save: ${JSON.stringify(first.body)}`);
  const stale = await saveSettings(publisher, { name: "Another Test Name" }, v.version);
  assert.deepEqual([stale.status, stale.body.error, stale.body.current], [409, "pages.conflict", first.body.version]);
  const now = first.body.version;
  const refused = [
    [{ origin: "https://elsewhere.example" }, "settings.field"],
    [{ liveOrigin: "https://elsewhere.example" }, "settings.field"],
    [{ connectOrigin: "https://elsewhere.example" }, "settings.field"],
    [{ lang: "fr" }, "settings.field"],
    [{ name: "Fine Name", footer: { accessibilityEmail: SITE_EMAIL } }, "settings.field"],
    [{}, "settings.field"],
    [null, "settings.field"],
    [["name"], "settings.field"],
    [{ name: "" }, "settings.name"],
    [{ name: "   " }, "settings.name"],
    [{ name: "Badgers — Test" }, "settings.name"],
    [{ name: "x".repeat(61) }, "settings.name"],
    [{ name: 42 }, "settings.name"],
    [{ description: "x".repeat(301) }, "settings.description"],
    [{ accessibilityEmail: "not an address" }, "settings.email"],
    [{ accessibilityEmail: "a11y-test@example" }, "settings.email"],
    [{ accessibilityEmail: "one@example.org, two@example.org" }, "settings.email"],
    [{ accessibilityEmail: "mailto:one@example.org" }, "settings.email"],
    [{ accessibilityEmail: "Robin Example <one@example.org>" }, "settings.email"],
    [{ accessibilityEmail: "one@@example.org" }, "settings.email"],
    [{ accessibilityEmail: `${"x".repeat(243)}@example.org` }, "settings.email"],
    [{ accessibilityEmail: "" }, "settings.email"],
    [{ craftPhotoCount: 0 }, "settings.craftPhotoCount"],
    [{ craftPhotoCount: 13 }, "settings.craftPhotoCount"],
    [{ craftPhotoCount: "six" }, "settings.craftPhotoCount"],
    [{ craftLayout: "rows" }, "settings.craftLayout"],
    [{ craftLayout: "" }, "settings.craftLayout"],
  ];
  for (const [values, code] of refused) {
    const no = await saveSettings(publisher, values, now);
    assert.deepEqual([no.status, no.body.error], [422, code], JSON.stringify(values));
  }
  assert.equal((await pagesNow(publisher)).version, now, "no refusal moved the structure");
  const mixed = await saveSettings(publisher, { accessibilityEmail: "A11Y-TEST@example.org" }, now);
  assert.equal(mixed.status, 200, JSON.stringify(mixed.body));
  assert.equal((await pagesNow(publisher)).site.accessibilityEmail, SITE_EMAIL, "an address is kept lower-cased");
  assert.equal((await pagesNow(publisher)).site.name, SITE_NAME, "a save of one setting keeps the others");
});

test("item 15, settings (f): one save sets all three, publishes them, and clears every page and every feed", async (t) => {
  const { as, cleared } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = await pagesNow(publisher);
  const all = { name: SITE_NAME, description: SITE_DESC, accessibilityEmail: SITE_EMAIL };
  const saved = await saveSettings(publisher, all, v.version);
  assert.equal(saved.status, 200, `the settings save: ${JSON.stringify(saved.body)}`);
  assert.ok(cleared.includes("page"), `the purge list ${JSON.stringify(cleared)} clears every page`);
  assert.ok(cleared.includes("events"), `the purge list ${JSON.stringify(cleared)} clears every feed`);
  assert.deepEqual((await newestDoc()).settings, all, "the structure document holds the three");
  assert.deepEqual((await currentRevision()).structure.settings, all, "the published revision carries them");
  const list = await pagesNow(publisher);
  assert.deepEqual(list.settings, all);
  assert.deepEqual(list.site, { name: SITE_NAME, description: SITE_DESC, accessibilityEmail: SITE_EMAIL, safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid" },
    "the three saved, and the Safety Exit destination and the Craft Nights gallery's two at the build's own values, unsaved");
});

test("item 15, settings (g): bringing back an earlier version brings back its settings, and one from before any brings back the build's", async (t) => {
  const { as, content } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const before = await saveWord(publisher, HERO, content.editable[HERO].shown, "Made-up words, version A");
  assert.equal(before.published?.n, 1);
  const v = await pagesNow(publisher);
  const one = await saveSettings(publisher, { name: SITE_NAME, accessibilityEmail: SITE_EMAIL }, v.version);
  assert.equal(one.status, 200, `the settings save: ${JSON.stringify(one.body)}`);
  const two = await saveSettings(publisher, { name: "Second Test Name", accessibilityEmail: "second-test@example.org" }, one.body.version);
  assert.equal(two.status, 200, JSON.stringify(two.body));
  assert.equal(await homeTitle(), "Second Test Name — peer support at UW–Madison");
  const restore = async (n) => {
    const list = await (await handle(get("/api/staff/versions", { cookie: publisher }), ip())).json();
    const r = await handle(staffPost(`/api/staff/versions/${n}/restore`, { expected: list.expected }, publisher), ip());
    return { status: r.status, body: await r.json() };
  };
  const back = await restore(one.body.published.n);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(await homeTitle(), `${SITE_NAME} — peer support at UW–Madison`, "the earlier version's name");
  assert.match(accessLine(await (await visit("/")).text()), new RegExp(`mailto:${SITE_EMAIL}`), "and its address");
  const first = await restore(before.published.n);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(await homeTitle(), "Badger Supports — peer support at UW–Madison", "a version from before any setting: the build's name");
  assert.match(accessLine(await (await visit("/")).text()), /mailto:accessibility@badgersupports\.org/);
});

test("item 15, settings (h): a title saved earlier with the site's name in it draws the name once", async (t) => {
  const { as, content } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  const publisher = await as(["site.edit", "site.publish"]);
  // A page made on the staff page before titles were stored without the name.
  const legacy = { schema: "bss.structure/1", menu: null, removed: [], entries: {}, pages: { "pg-legacy-page": { state: "live", page: {
    schema: "bss.page/1", id: "pg-legacy-page", path: "/legacy-page/", title: "Legacy Page — Badger Supports", description: "", analytics: "public",
    blocks: [{ id: "b-legacy-page-1", type: "pagehead", title: "Legacy Page" }] } } } };
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, 'add', 'pg-legacy-page', 'u-test-0001', 'Robin Example')", [JSON.stringify(legacy)]);
  // A room's title line saved with the edit button while the line still carried the name.
  const ROOM = "text:directions.pageTitle";
  assert.equal((await saveWord(editor, ROOM, content.editable[ROOM].shown, "Find Your Way to {{place}} — Badger Supports")).changed, true);
  assert.equal(titlesOf(await (await visit("/legacy-page/")).text())[0], "Legacy Page — Badger Supports", "the made page, once");
  assert.equal(titlesOf(await (await visit("/directions/sac-mhh/")).text())[0], "Find Your Way to Student Mental Health Hub — Badger Supports", "the saved line, once");
  assert.equal((await pagesNow(editor)).pages.find((p) => p.id === "pg-legacy-page").title, "Legacy Page", "listed without the name");

  const v = await pagesNow(publisher);
  const saved = await saveSettings(publisher, { name: SITE_NAME }, v.version);
  assert.equal(saved.status, 200, `the settings save: ${JSON.stringify(saved.body)}`);
  assert.equal(titlesOf(await (await visit("/legacy-page/")).text())[0], `Legacy Page — ${SITE_NAME}`, "the build's name swapped for the setting's");
  assert.equal(titlesOf(await (await visit("/directions/sac-mhh/")).text())[0], `Find Your Way to Student Mental Health Hub — ${SITE_NAME}`);
  assert.equal((await saveWord(editor, ROOM, "Find Your Way to {{place}} — Badger Supports", `Find Your Way to {{place}} — ${SITE_NAME}`)).changed, true);
  assert.equal(titlesOf(await (await visit("/directions/sac-mhh/")).text())[0], `Find Your Way to Student Mental Health Hub — ${SITE_NAME}`, "a line carrying the current name, once");
  const { pageTitle } = await import("../src/render/layout.mjs");
  assert.equal(typeof pageTitle, "function", "layout.mjs draws a title from the page and the site");
  const site = { name: SITE_NAME };
  Object.defineProperty(site, "built", { value: { name: "Badger Supports" } });
  assert.equal(pageTitle({ id: "pg-home", title: "Badger Supports — peer support at UW–Madison" }, site), `${SITE_NAME} — peer support at UW–Madison`, "the home page's leading form");
  assert.equal(pageTitle({ id: "pg-home", title: `${SITE_NAME} — peer support at UW–Madison` }, site), `${SITE_NAME} — peer support at UW–Madison`);
  assert.equal(pageTitle({ id: "pg-x", title: `Our Team — ${SITE_NAME}` }, site), `Our Team — ${SITE_NAME}`);
});

test("item 15, settings (i): a stale tab's refusal carries the settings saved since and the version they belong to, so a second save is a knowing one", async (t) => {
  const { as } = await pagesSite(t);
  const mine = await as(["site.edit", "site.publish"]);
  const theirs = await as(["site.edit", "site.publish"], "Avery Example");
  const v = await pagesNow(mine);
  const other = await saveSettings(theirs, { name: "Their Test Name", description: "" }, v.version);
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const typed = { name: SITE_NAME, description: SITE_DESC, accessibilityEmail: SITE_EMAIL };
  const stale = await saveSettings(mine, typed, v.version);
  assert.deepEqual([stale.status, stale.body.error, stale.body.current], [409, "pages.conflict", other.body.version]);
  assert.deepEqual(stale.body.site, { name: "Their Test Name", description: "", accessibilityEmail: "accessibility@badgersupports.org", safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid" },
    "the refusal carries the settings as saved at the version it names");
  assert.equal(await homeTitle(), "Their Test Name — peer support at UW–Madison", "nothing of mine was saved");
  const page = await change(mine, { action: "add", expected: v.version, title: "Spring Retreat", path: "/programs/spring-retreat/" });
  assert.equal(page.status, 409);
  assert.equal(page.body.site, undefined, "a refused page change carries no settings");
  const again = await saveSettings(mine, typed, stale.body.current);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(await homeTitle(), `${SITE_NAME} — peer support at UW–Madison`, "pressed again with that version, mine replace theirs");
});

/* ------------------------------------------------------------------ rooms' words and photos (item 15, fourth slice) */

/* Values no room file, fallback or build holds. */
const ROOM = "sac-caucus";
const ROOM_WORDS = { name: "Sifting Room Test", short: "Sifting Room Short Test", building: "Made-Up Test Hall", where: "Floor 9, past the test fountain" };
const ROOM_ADDRESS = "1 Made-Up Way, Testville, WI 00000";
const ROOM_NOTE = "A made-up note for this test alone.";
const ROOM_STEP = "Walk past the made-up test fountain to the lifts.";
const ROOM_PHOTO = "m-hub-sea";
const roomsNow = async (cookie) => { const r = await handle(get("/api/staff/rooms", { cookie }), ip()); return { status: r.status, body: await r.json() }; };
const saveRoom = (cookie, room, fields, expected) => change(cookie, { action: "room", room, fields, expected });
const stepOf = (html, n) => [...html.matchAll(/<ol class="dir-steps">([\s\S]*?)<\/ol>/g)][0]?.[1].split("<li>").slice(1)[n] || "";
const unescape = (s) => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');

test("item 15, rooms (a): a publisher's new room words show on the list of rooms, the room's page, the events held there, their feed and calendar file", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const list = await roomsNow(publisher);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.rooms.map((r) => r.id).sort(), ["lcm", "memorial-union-tripp", "sac-caucus", "sac-hearing", "sac-mhh", "sac-multipurpose", "union-south-marquee"]);
  assert.ok(list.body.photos.some((p) => p.id === ROOM_PHOTO), "the library's photos are offered");
  const saved = await saveRoom(publisher, ROOM, ROOM_WORDS, list.body.version);
  assert.equal(saved.status, 200, `the room save: ${JSON.stringify(saved.body)}`);
  assert.ok(saved.body.published?.n >= 1, "the change is published");
  const rooms = unescape(await (await visit("/directions/")).text());
  assert.match(rooms, new RegExp(`<strong class="ticket-name">${ROOM_WORDS.name}</strong>`), "the list of rooms");
  assert.match(rooms, new RegExp(`<span class="ticket-where">${ROOM_WORDS.building} · ${ROOM_WORDS.where}</span>`));
  const page = unescape(await (await visit(`/directions/${ROOM}/`)).text());
  assert.deepEqual(titlesOf(page), [`Directions to ${ROOM_WORDS.name} — Badger Supports`, `Directions to ${ROOM_WORDS.name} — Badger Supports`], "the room's own title");
  assert.match(page, new RegExp(`<h1 id="[^"]+">${ROOM_WORDS.name}</h1>`), "the room's own heading");
  const craft = unescape(await (await visit("/join/craft-nights/")).text());
  assert.match(craft, new RegExp(`<strong>${ROOM_WORDS.short}</strong><span class="where-detail"><span class="sr-only">, </span>${ROOM_WORDS.building}, ${ROOM_WORDS.where}`), "an event held there");
  assert.doesNotMatch(craft, /SAC Caucus Room/, "the file's short name is gone from the page");
  const { eventSections, calendarFile, forgetEvents } = await import("../netlify/lib/live-events.mjs");
  forgetEvents();
  const feed = await eventSections("pg-craft-nights", { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
  assert.ok(Object.values(feed.blocks).some((h) => unescape(h).includes(`<strong>${ROOM_WORDS.short}</strong>`)), "the page's event feed (/api/events)");
  const roomFeed = await eventSections(`pg-place-${ROOM}`, { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
  assert.ok(Object.values(roomFeed.blocks).some((h) => new RegExp(`<h1 id="[^"]+">${ROOM_WORDS.name}</h1>`).test(unescape(h))), "the room page's own feed (/api/events), which draws the room");
  const ics = (await calendarFile("craft-2026-10-20", { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") })).text.replace(/\r\n /g, "");
  assert.match(ics, new RegExp(`LOCATION:${ROOM_WORDS.name}\\\\, ${ROOM_WORDS.building}\\\\, `), "the calendar file (/api/calendar)");
});

test("item 15, rooms (b, c): a step's words and photo, the note and the address change on the room's page", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const list = await roomsNow(publisher);
  const fields = { address: ROOM_ADDRESS, note: ROOM_NOTE, steps: { "s-room": { text: ROOM_STEP, photo: ROOM_PHOTO }, "s-floor": { photo: null } } };
  const saved = await saveRoom(publisher, ROOM, fields, list.body.version);
  assert.equal(saved.status, 200, `the room save: ${JSON.stringify(saved.body)}`);
  const page = unescape(await (await visit(`/directions/${ROOM}/`)).text());
  assert.match(stepOf(page, 2), new RegExp(`<p>${ROOM_STEP}</p>`), "the third step's words");
  assert.match(stepOf(page, 2), new RegExp(`media-${ROOM_PHOTO}`), "the third step's photo");
  assert.doesNotMatch(stepOf(page, 1), /<picture/, "the second step's photo taken off");
  assert.match(stepOf(page, 0), /media-m-room-sac-entrance/, "a step not named keeps its own");
  assert.match(page, new RegExp(`<p class="dir-note">${ROOM_NOTE}</p>`), "the note");
  assert.match(page, new RegExp(`<address>${ROOM_ADDRESS}</address>`), "the address");
  assert.match(page, new RegExp(encodeURIComponent(ROOM_ADDRESS).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the map button looks up the new address");
  assert.match(unescape(await (await visit("/directions/")).text()), new RegExp(`<span class="ticket-addr">${ROOM_ADDRESS}</span>`), "the list of rooms");
  const again = await roomsNow(publisher);
  const r = again.body.rooms.find((x) => x.id === ROOM);
  assert.deepEqual([r.address, r.note, r.steps[2].text, r.steps[2].photo, r.steps[1].photo], [ROOM_ADDRESS, ROOM_NOTE, ROOM_STEP, ROOM_PHOTO, null]);
});

test("item 15, rooms (d): someone with site.edit alone is refused, and nothing moves", async (t) => {
  const { as, cleared } = await pagesSite(t);
  const editor = await as(["site.edit"]);
  assert.equal((await roomsNow(editor)).status, 403, "the rooms list is a publisher's");
  const v = await pagesNow(editor);
  const no = await saveRoom(editor, ROOM, { name: ROOM_WORDS.name }, v.version);
  assert.deepEqual([no.status, no.body.error], [403, "staff.forbidden"]);
  assert.equal((await pagesNow(editor)).version, v.version, "the structure version did not move");
  assert.deepEqual(cleared, []);
  assert.doesNotMatch(await (await visit(`/directions/${ROOM}/`)).text(), new RegExp(ROOM_WORDS.name));
});

test("item 15, rooms (e): a stale tab is refused 409 with the room as saved since and the version it belongs to", async (t) => {
  const { as } = await pagesSite(t);
  const mine = await as(["site.edit", "site.publish"]);
  const theirs = await as(["site.edit", "site.publish"], "Avery Example");
  const v = (await roomsNow(mine)).body.version;
  const other = await saveRoom(theirs, ROOM, { name: "Their Room Test Name", steps: { "s-room": { text: "Their made-up step words." } } }, v);
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const stale = await saveRoom(mine, ROOM, { name: ROOM_WORDS.name }, v);
  assert.deepEqual([stale.status, stale.body.error, stale.body.current], [409, "pages.conflict", other.body.version]);
  assert.equal(stale.body.room?.id, ROOM, "the refusal carries the room");
  assert.equal(stale.body.room.name, "Their Room Test Name");
  assert.equal(stale.body.room.steps.find((s) => s.id === "s-room").text, "Their made-up step words.");
  assert.equal(stale.body.room.address, "333 E Campus Mall, Madison, WI 53715");
  const again = await saveRoom(mine, ROOM, { name: ROOM_WORDS.name }, stale.body.current);
  assert.equal(again.status, 200, "pressed again with that version, mine replace theirs");
  assert.match(await (await visit(`/directions/${ROOM}/`)).text(), new RegExp(`<h1 id="[^"]+">${ROOM_WORDS.name}</h1>`));
});

test("item 15, rooms (f): markup, a link, an unknown photo, room or step, and any field outside the list are refused 422", async (t) => {
  const { as } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = (await roomsNow(publisher)).body.version;
  const refused = [
    [ROOM, { name: "<b>Bold Room</b>" }, "room.name"],
    [ROOM, { name: "" }, "room.name"],
    [ROOM, { name: "x".repeat(81) }, "room.name"],
    [ROOM, { short: "https://elsewhere.example" }, "room.short"],
    [ROOM, { where: "x".repeat(121) }, "room.where"],
    [ROOM, { address: "x".repeat(201) }, "room.address"],
    [ROOM, { note: "See <a href=x>here</a>" }, "room.note"],
    [ROOM, { steps: { "s-room": { text: "https://elsewhere.example/way-in" } } }, "room.text"],
    [ROOM, { steps: { "s-room": { photo: "m-no-such-photo" } } }, "room.photo"],
    [ROOM, { steps: { "s-room": { photo: "https://elsewhere.example/a.jpg" } } }, "room.photo"],
    ["no-such-room", { name: "Fine Name" }, "room.unknown"],
    [ROOM, { steps: { "s-nope": { text: "Fine words." } } }, "room.step"],
    [ROOM, { published: false }, "room.field"],
    [ROOM, { id: "another-room" }, "room.field"],
    [ROOM, { aliases: ["/old-room"] }, "room.field"],
    [ROOM, { links: [] }, "room.field"],
    [ROOM, { photo: ROOM_PHOTO }, "room.field"],
    [ROOM, { steps: ["s-room", "s-floor", "s-entrance"] }, "room.field"],
    [ROOM, { order: ["s-room", "s-floor", "s-entrance"] }, "room.field"],
    [ROOM, { steps: { "s-room": { id: "s-other" } } }, "room.field"],
    [ROOM, {}, "room.field"],
  ];
  for (const [room, fields, code] of refused) {
    const no = await saveRoom(publisher, room, fields, v);
    assert.deepEqual([no.status, no.body.error], [422, code], `${room} ${JSON.stringify(fields)}`);
  }
  assert.equal((await roomsNow(publisher)).body.version, v, "no refusal moved the structure");
});

test("item 15, rooms (g, h): a room save clears every page and feed, and Restore brings the old words back", async (t) => {
  const { as, cleared } = await pagesSite(t);
  const publisher = await as(["site.edit", "site.publish"]);
  const v = (await roomsNow(publisher)).body.version;
  const one = await saveRoom(publisher, ROOM, { name: ROOM_WORDS.name }, v);
  assert.equal(one.status, 200, `the room save: ${JSON.stringify(one.body)}`);
  assert.ok(cleared.includes("page"), `the purge list ${JSON.stringify(cleared)} clears every page`);
  assert.ok(cleared.includes("events"), `the purge list ${JSON.stringify(cleared)} clears every feed`);
  const two = await saveRoom(publisher, ROOM, { name: "Second Room Test Name" }, one.body.version);
  assert.equal(two.status, 200, JSON.stringify(two.body));
  const h1 = async () => (await (await visit(`/directions/${ROOM}/`)).text()).match(/<h1 id="[^"]+">([^<]*)<\/h1>/)[1];
  assert.equal(await h1(), "Second Room Test Name");
  const restore = async (n) => {
    const list = await (await handle(get("/api/staff/versions", { cookie: publisher }), ip())).json();
    const r = await handle(staffPost(`/api/staff/versions/${n}/restore`, { expected: list.expected }, publisher), ip());
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await restore(one.body.published.n)).status, 200);
  assert.equal(await h1(), ROOM_WORDS.name, "the earlier version's name");
  const word = await saveWord(publisher, "text:page.skip", "Skip to Content", "Skip ahead");
  assert.ok(word.published?.n);
  assert.equal(await h1(), ROOM_WORDS.name, "a saved word keeps the room's words");
});

/* ------------------------------------------------------------------ a second clearing (item 9 a) */

/* A running copy that read the revision just before a publish can answer after the publish's clearing, and the CDN then
   keeps its old words. Here the CDN is a map of the answers it holds, cleared by tag as Netlify clears them; the copy
   is a page drawn before the change whose answer the CDN stores after the first clearing. The second clearing runs
   after the reply, through Netlify's waitUntil, once the pause has passed. */
test("item 9 (a): a saved word, a settings change and Refresh now clear again after a pause, so a page drawn just before is not kept", async (t) => {
  const { as } = await pagesSite(t);
  const editor = await as(["site.edit", "site.publish"], "Avery Example");
  const held = new Map(); // address -> the cache tags of the answer the CDN holds for it
  usePurger(async (tags) => { for (const [address, its] of held) if (its.some((x) => tags.includes(x))) held.delete(address); });
  const released = [];
  router.usePause((ms) => { assert.equal(ms, router.SECOND_CLEAR_MS); return new Promise((r) => released.push(r)); });
  t.after(() => router.usePause(null));
  const pending = [];
  const ctx = { ...ip(), waitUntil: (p) => { pending.push(p); } };
  const tagsOf = async (p) => (await visit(p)).headers.get("netlify-cache-tag").split(",");
  const settle = async () => { for (const r of released.splice(0)) r(); await Promise.all(pending.splice(0)); };

  const HERO_TITLE = "page:pg-home:b-home-hero/title";
  const hero = (await sourceOf(editor, "pg-home")).find((e) => e.target === HERO_TITLE);
  const version = (await pagesNow(editor)).version;
  const changes = [
    ["a saved word on the home page", "/", () => staffPost("/api/staff/edit/save", { target: HERO_TITLE, expected: hero.current, value: "badger supports, saved again" }, editor)],
    ["a change to the site's settings", "/about/faq/", () => staffPost("/api/staff/pages", { action: "settings", expected: version, settings: { name: "Badger Supports Example" } }, editor)],
    ["Refresh now", "/join/craft-nights/", () => staffPost("/api/staff/refresh", {}, editor)],
  ];
  for (const [what, address, request] of changes) {
    const tags = await tagsOf(address);             // a copy reads the revision as it was ...
    held.set(address, tags);                        // ... and the CDN holds that copy when the change lands
    const res = await handle(request(), ctx);       // ... the change publishes and clears ...
    assert.equal(res.status, 200, `${what}: ${await res.text()}`);
    assert.ok(!held.has(address), `${what}: the clearing that comes with the change takes the held copy`);
    held.set(address, tags);                        // a copy stored after that clearing, before the delayed second one
    await settle();
    assert.ok(!held.has(address), `${what}: the second clearing, after the pause, takes that copy too`);
  }
});

test("a resource form with no choices refuses Open without persisting a false open state", async () => {
  await freshServer();
  const { serverContent } = await import("../netlify/lib/content.mjs");
  const def = structuredClone(serverContent().forms["resource-problem"]);
  for (const s of def.sections) for (const q of s.questions) if (q.type === "resource") q.resources = [];
  serverContent().forms["resource-problem"] = def;
  const f = fakeConnect({ scopes: ["forms.switch:resource-problem"] }); useConnect(f.cfg);
  const { cookie } = await signIn(f);
  const res = await handle(staffPost("/api/staff/forms/resource-problem/switch", { state: "open", confirm: "resource-problem" }, cookie), ip());
  assert.equal(res.status, 409); assert.equal((await res.json()).error, "switch.empty");
  assert.equal((await many("SELECT * FROM form_state WHERE form_key = 'resource-problem'")).length, 0);
});


test("FAQ saved answers, question-section copies and page copies work through staff APIs", async t => {
  const { as } = await pagesSite(t), editor = await as(["site.edit", "site.publish"]);
  const target = "page:pg-about-faq:b-faq-groups/items/0/a";
  const entry = (await sourceOf(editor, "pg-about-faq")).find(e => e.target === target);
  assert.ok(entry, "the original saved answer target remains available");
  assert.equal((await saveWord(editor, target, entry.current, "Example saved peer support answer.")).changed, true);
  const sections = await sectionsOf(editor, "pg-about-faq");
  const copied = await change(editor, { action: "sectionCopy", expected: sections.body.version, page: "pg-about-faq", section: "b-faq-groups" });
  assert.equal(copied.status, 200, JSON.stringify(copied.body));
  let html = await (await visit("/about/faq/")).text();
  assert.deepEqual(twice(html), [], "question and display group ids are unique after copying");
  assert.equal((html.match(/Example saved peer support answer/g) || []).length, 2);
  const pages = await pagesNow(editor);
  const page = await change(editor, { action: "copy", expected: pages.version, page: "pg-about-faq", title: "Example FAQ Copy", path: "/about/example-faq/" });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  html = await (await preview(editor, page.body.page)).text();
  assert.deepEqual(twice(html), []);
  assert.match(html, /id="b-faq-groups-first-visit"/);
  assert.match(html, /id="q-group-therapy"/);
  assert.match(html, /Example saved peer support answer/);
});

test("FAQ grouping and peer expectations links protect their sections through the staff API", async t => {
  const { as } = await pagesSite(t), publisher = await as(["site.edit", "site.publish"]);
  // REFINE-20 removed the FAQ head's jump links to the groups section's own
  // anchors, which were what landed on it. Establish the landing link
  // explicitly (the pattern used in item 15): the 404 page's Home link is
  // saved pointing at the FAQ with the groups section's anchor. The peer
  // groups section is still landed on as shipped, by the FAQ questions' links.
  const homeLink = (await sourceOf(publisher, "pg-not-found")).find((e) => e.kind === "link" && e.current === "/");
  assert.ok(homeLink, "the 404 page links home");
  assert.equal((await saveWord(publisher, homeLink.target, homeLink.current, "/about/faq/#b-faq-groups-first-visit")).changed, true);
  for (const [page, section] of [["pg-about-faq", "b-faq-groups"], ["pg-peer-groups", "b-pg-how"]]) {
    const state = await sectionsOf(publisher, page);
    const r = await change(publisher, { action: "sectionRetire", expected: state.body.version, page, section });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.error, "section.linked");
  }
});


test("Craft saved wording, archive copies and copied page anchors work through staff APIs", async t => {
  const { as } = await pagesSite(t), editor = await as(["site.edit", "site.publish"]);
  const targets = ["page:pg-craft-nights:b-cn-expect/items/2/text", "page:pg-craft-nights:b-cn-access/body/0"];
  for (const [i,target] of targets.entries()) {
    const row = (await sourceOf(editor, "pg-craft-nights")).find(e=>e.target===target);assert.ok(row,target);
    assert.equal((await saveWord(editor,target,row.current,`Example saved craft wording ${i}.`)).changed,true);
  }
  let state = await sectionsOf(editor,"pg-craft-nights");
  const copied = await change(editor,{action:"sectionCopy",expected:state.body.version,page:"pg-craft-nights",section:"b-cn-past-work"});
  assert.equal(copied.status,200,JSON.stringify(copied.body));
  let html = await (await visit("/join/craft-nights/")).text();assert.deepEqual(twice(html),[]);
  const source = await sourceOf(editor,"pg-craft-nights");
  assert.ok(source.some(r=>r.target===`page:pg-craft-nights:${copied.body.section}/items/0/title`));
  // The hero's shortcut links used to land on these sections; the approved notebook design
  // took the shortcuts away, so the landing link is established explicitly, the pattern the
  // workshop comparison test below uses: the 404 page's Home link is saved pointing at each
  // section in turn, and a section something links to still cannot be retired.
  const homeLink = (await sourceOf(editor, "pg-not-found")).find((e) => e.kind === "link" && e.current === "/");
  assert.ok(homeLink, "the 404 page links home");
  let homeCurrent = homeLink.current;
  for (const section of ["b-cn-expect","b-cn-past-work","b-cn-cta"]) {
    assert.equal((await saveWord(editor, homeLink.target, homeCurrent, `/join/craft-nights/#${section}`)).changed, true);
    homeCurrent = `/join/craft-nights/#${section}`;
    state=await sectionsOf(editor,"pg-craft-nights");
    const refused=await change(editor,{action:"sectionRetire",expected:state.body.version,page:"pg-craft-nights",section});
    assert.equal(refused.body.error,"section.linked",JSON.stringify(refused.body));
  }
  const pages=await pagesNow(editor),r=await change(editor,{action:"copy",expected:pages.version,page:"pg-craft-nights",title:"Example Craft Copy",path:"/join/example-craft/"});
  assert.equal(r.status,200,JSON.stringify(r.body));html=await(await preview(editor,r.body.page)).text();assert.deepEqual(twice(html),[]);
  for (const id of ["b-cn-expect","b-cn-past-work","b-cn-cta"])assert.ok(html.includes(`id="${id}"`),id);
  assert.match(html,/Example saved craft wording 0/);assert.match(html,/Example saved craft wording 1/);
});

test("Workshop details save, preview and restore activity text without losing quotation edits", async (t) => {
  const { as } = await pagesSite(t), editor = await as(["site.edit"]);
  for (const [suffix, short] of [["support-networks", "sn"], ["stress-management-self-care", "sc"], ["navigating-housing", "nh"]]) {
    const id = `pg-btw-${suffix}`, address = `/join/request-a-workshop/behind-the-workshop/${suffix}/`;
    const source = await sourceOf(editor, id);
    for (const path of [`b-btw-${short}-activity/disclosure`, `b-btw-${short}-activity/preview/0`, `b-btw-${short}-quote/body/0`]) {
      const target = `page:${id}:${path}`, row = source.find(e => e.target === target), phrase = `Example saved workshop detail ${suffix} ${path}.`;
      assert.ok(row, target); assert.equal((await saveWord(editor, target, row.current, phrase)).changed, true);
      assert.ok((await (await visit(address)).text()).includes(phrase), `${target}: its own words render on its own page`);
      const r = await preview(editor, id); assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store"); assert.ok((await r.text()).includes(phrase));
      const historyPath = `/api/staff/edit/history?target=${encodeURIComponent(target)}`;
      const before = await (await handle(get(historyPath, {cookie:editor}), ip())).json();
      assert.equal((await saveWord(editor, target, phrase, row.current)).changed, true);
      assert.ok(!(await (await visit(address)).text()).includes(phrase), `${target}: putting the original back removes its words from the page`);
      const after = await (await handle(get(historyPath, {cookie:editor}), ip())).json();
      assert.equal(after.versions.length, before.versions.length + 1); assert.deepEqual(after.versions.slice(1), before.versions);
    }
  }
});

test("Workshop comparison saves, restores and previews new and old fields through existing staff APIs", async (t) => {
  const { as } = await pagesSite(t), editor = await as(["site.edit"]);
  const id = "pg-request-a-workshop", address = "/join/request-a-workshop/";
  const source = await sourceOf(editor, id);
  // REFINE-25-30 removed the workshop head's topic jump links and kept its
  // primary, so the head's primary label stands in the list in the jump
  // link's place.
  const targets = ["b-rw-networks/body/0", "b-rw-networks/audience", "b-rw-networks/items/0/text", "b-rw-networks/links/0/label", "b-rw-head/primary/label"];
  for (const [i, path] of targets.entries()) {
    const target = `page:${id}:${path}`, row = source.find(e => e.target === target);
    assert.ok(row, target);
    const phrase = `Example workshop wording ${i + 1}`;
    const saved = await saveWord(editor, target, row.current, phrase);
    assert.equal(saved.changed, true, JSON.stringify(saved));
    assert.match(await (await visit(address)).text(), new RegExp(phrase));
    const r = await preview(editor, id);
    assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(await r.text(), new RegExp(phrase));
    const historyPath = `/api/staff/edit/history?target=${encodeURIComponent(target)}`;
    const before = await (await handle(get(historyPath, { cookie: editor }), ip())).json();
    const restored = await saveWord(editor, target, phrase, row.current);
    assert.equal(restored.changed, true);
    const after = await (await handle(get(historyPath, { cookie: editor }), ip())).json();
    assert.equal(after.versions.length, before.versions.length + 1);
    assert.deepEqual(after.versions.slice(1), before.versions);
  }
  const publisher = await as(["site.edit", "site.publish"], "Avery Example");
  // The head's jump links were also what landed on the networks section.
  // Establish the landing link explicitly (the pattern used in item 15):
  // the 404 page's Home link is saved pointing at the workshop page with
  // the networks section's anchor.
  const homeLink = (await sourceOf(publisher, "pg-not-found")).find((e) => e.kind === "link" && e.current === "/");
  assert.ok(homeLink, "the 404 page links home");
  assert.equal((await saveWord(publisher, homeLink.target, homeLink.current, "/join/request-a-workshop/#b-rw-networks")).changed, true);
  let now = await pagesNow(publisher);
  const linked = await change(publisher, { action: "sectionRetire", page: id, section: "b-rw-networks", expected: now.version });
  assert.equal(linked.body.error, "section.linked");
  now = await pagesNow(editor);
  const copied = await change(editor, { action: "copy", page: id, expected: now.version, title: "Example Workshop Comparison", path: "/example-workshop-comparison/" });
  assert.equal(copied.status, 200, JSON.stringify(copied.body));
  const r = await preview(editor, copied.body.page), html = await r.text();
  assert.equal(r.status, 200); assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  // The copy carries the topic sections under their own anchors; the head
  // jump links that once pointed at them were removed by REFINE-25-30.
  for (const part of ["networks", "selfcare", "advocacy", "housing", "training"]) {
    assert.match(html, new RegExp(`id="b-rw-${part}"`));
    assert.doesNotMatch(html, new RegExp(`id="b-rw-${part}-preview"`));
  }
  assert.equal((await visit("/example-workshop-comparison/")).status, 404);
  assert.match(html, /topic=support_network/);
});


test("History saves, previews and restores narrative and links with existing permissions", async (t) => {
  const {as}=await pagesSite(t), editor=await as(["site.edit"]), id="pg-about-history";
  const source=await sourceOf(editor,id);
  // REFINE-9-20 removed the history head's one link; link label and address
  // saves stand in the list through the era-8 links below.
  const paths=["b-history-head/title","b-history-head/lead","b-history-era-1/title","b-history-era-6/body/1","b-history-era-8/links/0/label","b-history-era-8/links/0/href"];
  for(const [i,path] of paths.entries()) {
    const target=`page:${id}:${path}`,row=source.find(e=>e.target===target);assert.ok(row,target);
    const value=path.endsWith("/href")?"/join/craft-nights/":`Example history wording ${i}`;
    assert.equal((await saveWord(editor,target,row.current,value)).changed,true);
    assert.ok((await(await visit("/about/history/")).text()).includes(value));
    const r=await preview(editor,id);assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");assert.ok((await r.text()).includes(value));
    const hp=`/api/staff/edit/history?target=${encodeURIComponent(target)}`;
    const before=await(await handle(get(hp,{cookie:editor}),ip())).json();
    assert.equal((await saveWord(editor,target,value,row.current)).changed,true);
    const after=await(await handle(get(hp,{cookie:editor}),ip())).json();assert.equal(after.versions.length,before.versions.length+1);assert.deepEqual(after.versions.slice(1),before.versions);
    const stale=await handle(staffPost("/api/staff/edit/save",{target,expected:value,value:path.endsWith("/href")?"/join/peer-support-groups/":"Stale history edit"},editor),ip());assert.equal(stale.status,409);
  }
  const target=`page:${id}:b-history-head/title`;
  for(const scopes of [["forms.read:workshop-request"],["site.publish"]]) {
    const limited=await as(scopes);
    assert.equal((await handle(get(`/api/staff/edit/source?page=${id}`,{cookie:limited}),ip())).status,403);
    assert.equal((await handle(get(`/api/staff/edit/history?target=${encodeURIComponent(target)}`,{cookie:limited}),ip())).status,403);
    assert.equal((await handle(staffPost("/api/staff/edit/save",{target,expected:"History of Badger Supports",value:"Unauthorized edit"},limited),ip())).status,403);
  }
  assert.equal((await handle(get(`/api/staff/edit/source?page=${id}`),ip())).status,401);
});

/* Workflow review P1: the card's first-open review stands on this mark — a form with no
   switch row has never been opened, so its first opening is reviewed before it happens;
   once a switch row exists, openings are the ordinary confirmed switch. */
test("a form that has never been opened is marked firstOpen, and stops being marked once it has a switch row", async () => {
  await freshServer();
  const fake = fakeConnect({ scopes: ["forms.read:workshop-request", "forms.switch:workshop-request"] });
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const list = async () => (await (await handle(get("/api/staff/forms", { cookie }), ip())).json()).forms.find((f) => f.key === "workshop-request");
  assert.equal((await list()).firstOpen, true, "no switch row yet: the first opening is a first-time setup's last step");
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request', 'closed', 'test')");
  assert.equal((await list()).firstOpen, false, "a switch row exists: later openings are ordinary");
});

test("the delivery detail read: this site's stopped rows and what Connect holds, and no answer content", async () => {
  await freshServer();
  const fake = fakeConnect();
  fake.ingest = "refuse";
  useConnect(fake.cfg);
  // Answer A never reached Connect: its ingest row failed and keeps the code.
  const a = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0401-aaaa" })), ip())).json();
  await deliveriesSettled();
  // Answer B reached Connect; this site still holds a held receipt and a failed notice for it,
  // and Connect's own queue holds a notice that failed with its recorded reason.
  fake.ingest = "ok";
  const b = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0402-bbbb", affiliation: "Second Example Hall" })), ip())).json();
  await deliveriesSettled();
  const bId = (await one("SELECT id FROM submissions WHERE ref = $1", [b.ref])).id;
  await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason) VALUES ('mail.receipt', $1, $2, 'held', 'sender-unverified')", [bId, `mail.receipt:${b.ref}:test`]);
  await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state, attempts, last_error) VALUES ('mail.notify', $1, $2, 'failed', 2, 'connect.refused')", [bId, `mail.notify:${b.ref}:test`]);
  fake.delivery = {
    [b.ref]: { ref: b.ref, held: true, status: "new", receivedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      files: { listed: 0, arrived: 0, arriving: 0 },
      mail: [{ kind: "notice", state: "failed", tries: 3, error: "fictional recorded reason from Connect's mailer" }] },
  };

  const { cookie } = await signIn(fake);
  const res = await handle(get("/api/staff/forms/workshop-request/delivery", { cookie }), ip());
  assert.equal(res.status, 200);
  const detail = await res.json();
  const da = detail.answers.find((x) => x.ref === a.ref);
  const db = detail.answers.find((x) => x.ref === b.ref);
  assert.ok(da && db, "both stopped answers are in the detail");
  const aIngest = da.rows.find((r) => r.kind === "ingest");
  assert.deepEqual([aIngest.state, aIngest.lastError], ["failed", "connect.refused"], "answer A: the failed ingest row, with the code it kept");
  assert.ok(da.rows.some((r) => r.kind === "notice" && r.state === "held"), "answer A: its notice waits here too");
  assert.equal(detail.connect[a.ref].held, false, "Connect does not hold answer A");
  assert.ok(db.rows.some((r) => r.kind === "receipt" && r.state === "held" && r.holdReason === "sender-unverified"), "answer B: the held receipt, with its hold");
  assert.ok(db.rows.some((r) => r.kind === "notice" && r.state === "failed" && r.attempts === 2), "answer B: the failed notice, with its tries");
  assert.equal(detail.connect[b.ref].held, true, "Connect holds answer B");
  assert.equal(detail.connect[b.ref].mail[0].error, "fictional recorded reason from Connect's mailer", "Connect's recorded reason crosses word for word");
  assert.ok(!JSON.stringify(detail).includes("Stress management"), "no answer content appears in the detail");
  assert.ok(!JSON.stringify(detail).includes("Second Example Hall"), "no answer content appears in the detail");

  // The read needs the form's read permission, like the receipts.
  const noRead = fakeConnect({ scopes: ["forms.switch:workshop-request"] });
  useConnect(noRead.cfg);
  const sw = await signIn(noRead);
  assert.deepEqual(await refusal(await handle(get("/api/staff/forms/workshop-request/delivery", { cookie: sw.cookie }), ip())), [403, "staff.forbidden"], "the detail needs the form's read permission, not only its switch");
  useConnect(fake.cfg);

  // Connect not answering the detail call leaves this site's rows standing, marked unasked.
  fake.deliveryDown = true;
  const down = await (await handle(get("/api/staff/forms/workshop-request/delivery", { cookie }), ip())).json();
  assert.equal(down.connect, null, "Connect could not be asked");
  assert.equal(down.connectAsked, true);
  assert.ok(down.answers.some((x) => x.ref === a.ref), "this site's rows still show");
  fake.deliveryDown = false;

  // A form that does not exist answers 404.
  const missing = await handle(get("/api/staff/forms/made-up-form/delivery", { cookie }), ip());
  assert.equal(missing.status, 404);

  // An hour on, with no status check from Connect, reading has lapsed: the read answers
  // auth.again, like the receipts, so the pop-up offers a fresh sign-in and shows nothing.
  await age(61);
  assert.deepEqual(await refusal(await handle(get("/api/staff/forms/workshop-request/delivery", { cookie }), ip())), [403, "auth.again"], "once reading lapses, the detail read asks for a fresh sign-in");
});

/* ------------------------------------------------------------------ Q-1471 (T14-M4–M7) */

test("Q-1471 T14-M7: a sign-in start asks Connect for a fresh authentication (max_age=0)", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const start = await handle(get("/api/auth/start?return=%2Fstaff%2F", { json: false }), ip());
  assert.equal(start.status, 302);
  const f = new URLSearchParams(start.headers.get("location").split("#")[1]);
  assert.equal(f.get("max_age"), "0", "the fragment carries a freshness request, so Connect re-authenticates instead of reusing an old auth_time");
});

test("Q-1471 T14-M5: a publish-time status ask does not restart the one-hour reading clock", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  await age(50);
  assert.equal((await handle(get("/api/staff/edits?download=1", { cookie }), ip())).status, 200, "the publish file downloads at minute 50");
  assert.equal(fake.statusCalls, 1, "the publish-level act asked Connect once, stamping checked_at");
  await age(11);
  const later = await meFor(cookie);
  assert.equal(later.canRead, false, "61 minutes after signing in, reading has lapsed even though a publish check stamped checked_at at minute 50");
  assert.equal(later.canEdit, true, "editing still lasts the session");
});

test("Q-1471 T14-M4: a late status write does not restore scopes a newer check took away", async () => {
  await freshServer();
  const fake = fakeConnect({ statusCheck: true });
  const inner = fake.cfg.fetch;
  let raced = false;
  const fetch = async (href, init) => {
    if (!raced && JSON.parse(init.body).action === "publicSsoStatus") {
      raced = true;
      // A concurrent, newer check lands while this one is still asking Connect:
      // it narrows the session to site.edit and stamps checked_at.
      await q("UPDATE staff_sessions SET scopes = '[\"site.edit\"]'::jsonb, checked_at = now()");
    }
    return inner(href, init);
  };
  useConnect({ ...fake.cfg, fetch });
  const { cookie } = await signIn(fake);
  await age(11);
  const me = await meFor(cookie);
  assert.equal(raced, true, "the status check ran");
  assert.equal(me.canRead, false, "the stale check must not give reading back");
  assert.equal(me.canPublish, false, "the stale check must not give publishing back");
  assert.equal(me.canEdit, true, "the newer check's narrower word stands");
  const row = await one("SELECT scopes FROM staff_sessions");
  assert.deepEqual(row.scopes, ["site.edit"], "the stored scopes are the newer check's, not the stale snapshot's");
});

test("Q-1471 T14-M6: re-sign-in replaces the old session even when the callback carries no session cookie", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const first = await signIn(fake);
  assert.equal((await meFor(first.cookie)).canRead, true);
  // Start again with the old session cookie present (the browser has it at start),
  // then come back the cross-site way, whose POST return does not reliably carry
  // the SameSite=Lax session cookie — only the auth state cookie arrives.
  const start = await handle(get("/api/auth/start?return=%2Fstaff%2F", { cookie: first.cookie, json: false }), ip());
  assert.equal(start.status, 302);
  const state = cookieValue(start, "bss_auth");
  const { code, state: sentState } = fake.approve(start.headers.get("location"));
  const back = await handle(get(`/api/auth/callback?state=${sentState}&code=${code}`, { cookie: `bss_auth=${state}`, json: false }), ip());
  assert.equal(back.status, 302);
  const session = cookieValue(back, "bss_staff");
  assert.ok(session, "the replacement session cookie is set");
  assert.equal(await meFor(first.cookie), 401, "the previous session is ended by the replacement, cookie or not");
  assert.equal((await meFor(`bss_staff=${session}; bss_staff_hint=1`)).canRead, true, "the replacement session works");
  assert.equal((await one("SELECT count(*)::int AS n FROM staff_sessions")).n, 1, "exactly one session row remains");
});
test("Q-1486 (T14-8): a save whose page purge fails names purgeError in the reply", async () => {
  await freshServer();
  usePurger(async () => { throw Object.assign(new Error("purge down"), { code: "purge.unavailable" }); });
  const was = console.error; console.error = () => {};
  try {
    const fake = fakeConnect({ scopes: ["site.edit"] });
    useConnect(fake.cfg);
    const { cookie } = await signIn(fake);
    const hero = serverContent().editable[HERO];
    const saved = await (await handle(staffPost("/api/staff/edit/save", { target: HERO, expected: hero.shown, value: "badger supports, unpurged" }, cookie), ip())).json();
    assert.equal(saved.changed, true, "the save itself is kept");
    assert.equal(saved.purgeError, "purge.unavailable", "and the failed clearing is reported, not logged only");
  } finally { usePurger(null); console.error = was; }
});



/* Q-1046 (WORK #31): the pop-up's cycle fact is this site's own stored link context —
   intake's three shapes read back — and it stands for recommendation letters only. */
test("the delivery detail shows a recommendation letter's stored cycle link context, and no other form's", async () => {
  await freshServer();
  const fake = fakeConnect();
  useConnect(fake.cfg);
  const { cookie } = await signIn(fake);
  const CYCLE = "hc-0123456789ab";
  const stopped = async (ref, formKey, context) => {
    const row = await one(
      `INSERT INTO submissions (ref, form_key, form_version, version_seen, idem_key, answers, anonymous, context)
       VALUES ($1, $2, 1, 1, $3, '{}'::jsonb, false, $4::jsonb) RETURNING id`,
      [ref, formKey, `idem-${ref}`, JSON.stringify(context)]);
    await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason) VALUES ('mail.receipt', $1, $2, 'held', 'sender-unverified')", [row.id, `mail.receipt:${ref}:cycle-test`]);
  };
  await stopped("RL-CYCL-0001", "recommendation-letter", { hiringCycleId: CYCLE });
  await stopped("RL-CYCL-0002", "recommendation-letter", { hiringCycleId: "" });
  await stopped("RL-CYCL-0003", "recommendation-letter", {});
  const res = await handle(get("/api/staff/forms/recommendation-letter/delivery", { cookie }), ip());
  assert.equal(res.status, 200);
  const detail = await res.json();
  const byRef = Object.fromEntries(detail.answers.map((a) => [a.ref, a]));
  assert.deepEqual(byRef["RL-CYCL-0001"].cycle, { state: "cycle", id: CYCLE }, "a letter that arrived by a cycle link shows the cycle it carried");
  assert.deepEqual(byRef["RL-CYCL-0002"].cycle, { state: "empty" }, "a letter whose link context was explicitly empty reads as empty, not as none");
  assert.deepEqual(byRef["RL-CYCL-0003"].cycle, { state: "none" }, "a letter with no link context reads as none: the two must not read the same");
  await stopped("WR-CYCL-0001", "workshop-request", {});
  const wDetail = await (await handle(get("/api/staff/forms/workshop-request/delivery", { cookie }), ip())).json();
  const wa = wDetail.answers.find((a) => a.ref === "WR-CYCL-0001");
  assert.ok(wa, "the workshop answer stands in its own form's detail");
  assert.equal(Object.hasOwn(wa, "cycle"), false, "cycle context is shown for recommendation letters only");
});
