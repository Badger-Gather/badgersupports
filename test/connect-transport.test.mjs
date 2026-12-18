/* Q-1472 (PR #14 T14-M8/T14-M9, PR #13 T13-S1): the signed Connect transport. A plain-http
   CONNECT_URL is accepted only for a loopback host, and a signed call never follows a redirect. */

import test from "node:test";
import assert from "node:assert/strict";
import { call, connectUrlAllowed, serviceConfig } from "../netlify/lib/connect.mjs";
import { feedConfigGaps } from "../ops/connect-feed.mjs";

const env = (url) => ({ CONNECT_URL: url, PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "x".repeat(40) });

test("https is accepted for any host; plain http only for loopback (T14-M8/T13-S1)", () => {
  assert.equal(connectUrlAllowed("https://home.badgersupports.org"), true);
  assert.equal(connectUrlAllowed("http://localhost"), true);
  assert.equal(connectUrlAllowed("http://localhost:8888"), true);
  assert.equal(connectUrlAllowed("http://127.0.0.1:8888"), true);
  assert.equal(connectUrlAllowed("http://[::1]:8888"), true);
  assert.equal(connectUrlAllowed("http://home.badgersupports.org"), false);
  assert.equal(connectUrlAllowed("http://connect.example.org"), false);
  // the host is the parsed hostname, not a prefix: loopback in the userinfo fools nothing
  assert.equal(connectUrlAllowed("http://localhost" + "@connect.example.org"), false);
  assert.equal(connectUrlAllowed("http://127.0.0.1.example.org"), false);
  assert.equal(connectUrlAllowed("https://connect.example.org/path"), false);
  assert.equal(connectUrlAllowed("connect.example.org"), false);
  assert.equal(connectUrlAllowed(""), false);
});

test("serviceConfig refuses a cleartext non-loopback CONNECT_URL", () => {
  assert.equal(serviceConfig(env("http://connect.example.org")), null);
  assert.ok(serviceConfig(env("https://connect.example.org")));
  assert.ok(serviceConfig(env("http://localhost:8888")));
});

test("feedConfigGaps names a cleartext non-loopback CONNECT_URL as a gap", () => {
  assert.deepEqual(feedConfigGaps(env("http://connect.example.org")), ["CONNECT_URL is not an address such as https://connect.example.org"]);
  assert.deepEqual(feedConfigGaps(env("https://connect.example.org")), []);
  assert.deepEqual(feedConfigGaps(env("http://localhost:8888")), []);
});

test("a signed call carries an explicit no-redirect policy (T14-M9)", async () => {
  let seen;
  const cfg = { url: "https://connect.test", keyId: "k", secret: "x".repeat(40),
    fetch: async (href, init) => { seen = { href, init }; return { json: async () => ({ ok: true }) }; } };
  await call(cfg, { action: "publicEvents" });
  assert.equal(seen.init.redirect, "error");
  assert.equal(seen.init.method, "POST");
  assert.ok(seen.init.headers["x-public-signature"]);
});
