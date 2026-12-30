/* Rights page client (src/client/rights.js): Q-3317 — (1) the start form validates
   the email shape client-side before the call and the 'started' state, using the
   same shape the server checks; (2) a status-0 exchange recovers a live session
   for the link's own token before the token is restored for retry. The recovery
   is bound to the token (CR-2026-12-29): a session an earlier verification left
   standing belongs to that verification's address, and opening this link's form
   under it would show the wrong person's form, so the plain session check now
   serves only the no-link arrival.
   Source-level checks, in the Q-1395 style: this script runs only in a browser,
   so its contract is held on its text. All addresses here are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../src/client/rights.js", import.meta.url), "utf8");

test("Q-3317: the email shape is validated before the start call, with the server's shape", () => {
  const literal = /const EMAIL_RE = (\/[^/]+\/i);/.exec(src);
  assert.ok(literal, "the client carries the address shape");
  const re = eval(literal[1]);
  assert.equal(re.test("avery@example.org"), true);
  assert.equal(re.test("avery.new+tag@mail.wisc.edu"), true);
  assert.equal(re.test(""), false, "an empty address is unshaped");
  assert.equal(re.test("not-an-address"), false);
  assert.equal(re.test("avery@example"), false, "a domain with no dot is unshaped");
  assert.equal(re.test("avery example@example.org"), false, "a space is unshaped");
  assert.equal(re.test("avery@@example.org"), false);

  const check = src.indexOf('if (!EMAIL_RE.test(email)) { fail([t("rights.error.email")]); return; }');
  const call = src.indexOf('post("/api/rights/start"');
  const started = src.indexOf('show("started")');
  assert.ok(check > -1, "the start branch refuses an unshaped address with the email error");
  assert.ok(check < call, "the shape check runs before the start call is made");
  assert.ok(call < started, "the 'started' state follows the call it always followed");
});

test("Q-3317: a status-0 exchange recovers the session before restoring the token for retry", () => {
  assert.match(src, /const checkSession = async \(\) => \{/, "the session check is one shared helper");
  assert.match(src, /"\/api\/rights\/session", \{ headers: \{ accept: "application\/json" \}, signal: limit\.signal \}/,
    "the helper reads the session endpoint under the deadline");
  assert.match(src, /const checkSessionForToken = async \(token\) => \{/, "the recovery check is bound to the link's token");
  assert.match(src, /post\("\/api\/rights\/session", \{ token \}\)/, "it offers the token to the session endpoint");
  const exchange = src.indexOf('post("/api/rights/exchange"');
  const recovery = src.indexOf("await checkSessionForToken(match[1]).catch", exchange);
  const restore = src.indexOf("#t=${match[1]}", exchange);
  assert.ok(recovery > exchange, "the status-0 branch checks the token's session after the failed exchange");
  assert.ok(restore > recovery, "the token is restored only after the session check");
  assert.match(src, /if \(j\.verified\) show\("form"\);\s*\n\s*else \{/,
    "a live session recovers the verified state; only without one is the token restored");
  const arrival = src.indexOf("const j = await checkSession();", restore);
  assert.ok(arrival > restore, "plain arrival still uses the same session check");
});
