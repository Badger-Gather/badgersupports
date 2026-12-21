/* CodeRabbit round 23 (Public PR #18) batch 3: source-level permanent checks
   for the client faults that only reproduce in a browser session. Each test
   names its card and pins the exact pattern the fault lived in. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Q-2544: the Hub Events programme photos never read an undeclared field", () => {
  const src = read("src/client/staff.js");
  assert.ok(!/\bps2\b/.test(src), "no reference to the undeclared ps2 remains");
  assert.match(src, /photos: \[ps1\.value, ev\?\.programme\?\.photos\?\.\[1\], ev\?\.programme\?\.photos\?\.\[2\]\]/,
    "programme photos the form does not edit are carried from the record, as the highlights photos are");
});

test("Q-2557: the delivery dialog is recreated when its node is detached", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /if \(!detailBox \|\| !detailBox\.box\.isConnected\)/, "a detached delivery dialog is rebuilt, not reused");
});

test("Q-2557: mood ids reserve space for the collision suffix", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /base\.slice\(0, 40 - suffix\.length\)/, "the base is truncated so id plus suffix stays within 40 characters");
});

test("Q-2557: empty page action groups render nothing, not 0", () => {
  const src = read("src/client/staff.js");
  assert.ok(!/actions\.length && el\(/.test(src) && !/side\.length && el\(/.test(src), "no length && element expression remains in the page card");
  assert.match(src, /actions\.length \? el\("div", \{ className: "staff-actions" \}, \.\.\.actions\) : null/);
  assert.match(src, /side\.length \? el\("div", \{ className: "staff-actions" \}, \.\.\.side\) : null/);
});

test("Q-2557: a mood 409 refreshes the token the retry sends", () => {
  const src = read("src/client/staff.js");
  const send = src.slice(src.indexOf("async function sendMood"), src.indexOf("if (await sendMood())"));
  assert.match(send, /r\.status === 409\) \{ await load\(\); if \(now\) moodSeen = \{ version: now\.version/, "the retry's expected token comes from the reloaded record");
});

test("Q-2557: an events 409 adopts the fresh version only when this event did not change", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /if \(!ev\?\.id \|\| \(fresh && JSON\.stringify\(fresh\) === startedRecord\)\) seenVersion = r\.body\.current;/,
    "a changed event's draft is not silently rebased onto the fresh version");
});

test("Q-2557: a pages conflict refresh lands in place and closes other drawers", () => {
  const src = read("src/client/staff.js");
  const refresh = src.slice(src.indexOf("async function refreshVersion"), src.indexOf("/* Send one change"));
  assert.match(refresh, /Object\.assign\(held, fresh\)/, "held page records take the server's fields");
  assert.match(refresh, /d\.hidden = true/, "other open drawers are closed rather than left stale");
});

test("Q-2557: Move reports a publish failure the way Save does", () => {
  const src = read("src/client/staff.js");
  const move = src.slice(src.indexOf("async function move"), src.indexOf("function draw()", src.indexOf("async function move")));
  assert.match(move, /r\.body\.publishError \? t\("staff\.edit\.updateFailed"\) : t\("staff\.events\.done"\)/, "move reads publishError on a 200");
});
