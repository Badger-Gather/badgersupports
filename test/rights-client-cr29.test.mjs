/* Rights page client (src/client/rights.js): (1) a filing whose answer was lost
   recovers the filed reference through the session check before reporting failure;
   (2) only the exchange's own invalid-token refusal shows the expired state — a 429
   or any other temporary failure takes the retry path and restores the token fragment.
   Source-level checks, in the rights-client-q3317 style. All addresses here are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../src/client/rights.js", import.meta.url), "utf8");

test("a lost filing response recovers the filed reference before any failure is reported", () => {
  const fileCall = src.indexOf('post("/api/rights/file"');
  const recovered = src.indexOf("if (j.filedRef) { showSent(j.filedRef); return; }", fileCall);
  const failure = src.indexOf('r?.status === 401 ? "rights.error.session"', fileCall);
  assert.ok(fileCall > -1, "the filing call exists");
  assert.ok(recovered > fileCall, "after the filing call, a filed reference from the session check is recovered");
  assert.ok(failure > recovered, "failure is reported only after the recovery check");
  assert.match(src, /const showSent = \(ref\) => \{/, "the sent state is shown through one helper, by the recovered reference as by a direct one");
  assert.ok(src.indexOf('if (r && r.status === 200 && r.body.ref) { showSent(r.body.ref); return; }') > fileCall,
    "a direct filing answer still shows the sent state with its reference");
});

test("only the explicit invalid-token refusal shows the link as expired", () => {
  assert.match(src, /r\.status === 400 && r\.body\.error === "rights\.session"\) \{\s*show\("expired"\)/,
    "expired is shown only for the 400 that names the session error");
  assert.equal(src.split('show("expired")').length - 1, 1, "the expired state is shown in exactly one place");
  const expiredAt = src.indexOf('show("expired")');
  const restore = src.indexOf("#t=${match[1]}", expiredAt);
  assert.ok(restore > expiredAt, "every other exchange failure falls through to the path that restores the token fragment for a retry");
});
