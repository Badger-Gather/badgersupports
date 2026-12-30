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
  /* Q-3114 narrowed this: the token advances from the reloaded record only
     while the reloaded moods still match the set the draft started from. */
  assert.match(send, /r\.status === 409\) \{ await load\(\);[\s\S]*?if \(now && moodSeen && JSON\.stringify\(now\.moodCheckin\?\.moods \|\| \[\]\) === moodSeen\.values\) moodSeen = \{ \.\.\.moodSeen, version: now\.version \}/, "the retry's expected token comes from the reloaded record, under the Q-3114 match guard");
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
  assert.match(move, /say\(publishNote\(r\.body, t\("staff\.events\.done"\)\)\)/, "move reports through the shared publish note, as Save does");
  const note = src.slice(src.indexOf("const publishNote"), src.indexOf("function editSection"));
  assert.match(note, /body\.publishError \? t\("staff\.edit\.updateFailed"\)/, "the shared note reads publishError on a 200");
});

test("Q-2546: on Sunday the weekend window is Sunday alone", () => {
  const src = read("src/client/campus-events.js");
  assert.match(src, /dow === 0 \? \[today\]/, "Saturday is not in Sunday's weekend window");
  assert.ok(!/dow === 0 \? \[add\(-1\), today\]/.test(src), "the Saturday-inclusive Sunday branch is gone");
});

test("Q-2546: month navigation restores focus to the replacement button", () => {
  const src = read("src/client/campus-events.js");
  assert.match(src, /render\(\); cal\.querySelectorAll\("\.cecal-nav"\)\[0\]\?\.focus\(\)/, "the previous-month button is refocused after the redraw");
  assert.match(src, /render\(\); cal\.querySelectorAll\("\.cecal-nav"\)\[1\]\?\.focus\(\)/, "the next-month button is refocused after the redraw");
});

test("Q-2546: the events count is focusable before focus is transferred to it", () => {
  const src = read("src/render/blocks/exploreevents.mjs");
  assert.match(src, /class="ce-count" data-ce-count tabindex="-1"/, "the count carries tabindex=-1, as the courses and resources counts do");
});

test("Q-2547: play() respects the hover and focus holds", () => {
  const src = read("src/client/carousel.js");
  const play = src.slice(src.indexOf("const play ="), src.indexOf("/* The control's state"));
  assert.match(play, /!hovering && !focusing/, "a visibilitychange resume cannot restart the advance under an active hold");
});

test("Q-2547: a replaced carousel disposes its timer and listener", () => {
  const src = read("src/client/carousel.js");
  assert.match(src, /if \(!root\.isConnected\) return;/, "tick() stops rescheduling once the root is detached");
  assert.match(src, /document\.removeEventListener\("visibilitychange", onVisibility\)/, "the document listener removes itself once the root is detached");
});

test("Q-2548: placing an interest's cards preserves focus from the replaced cards", () => {
  const src = read("src/client/courses.js");
  const place = src.slice(src.indexOf("function placeGroup"), src.indexOf("function openInterest"));
  assert.match(place, /listEl\.contains\(active\)/, "focus is captured only when it sits in the list being replaced");
  assert.ok(place.indexOf("focusHref") < place.indexOf("replaceChildren"), "the focused link is identified before the replacement");
  assert.ok(place.indexOf("replaceChildren") < place.indexOf("target.focus"), "focus is restored after the replacement");
});
