/* Q-3263 / Q-3264 / Q-3265 (corrective pass, 25 Dec 2026): the confirmations
   a person or a staff member is shown must match what actually happened —
   a draft write or removal counts only when the store reads back that way,
   a form's fields lock while its send is in flight, and every staff handler
   names the partial publishing failure its endpoint returned. The browser
   behaviour is exercised in ops/interact-forms.mjs ("draft honesty and the
   send lock"); these tests pin the source-level invariants so a future edit
   cannot quietly drop a field or a verification again. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const form = read("src/client/form.js");
const staff = read("src/client/staff.js");
const edit = read("src/client/edit.js");
const texts = JSON.parse(read("content/text.json")).text;

test("Q-3263: a draft write counts only when it reads back as written", () => {
  assert.match(form, /localStorage\.setItem\(name, text\);\s*return localStorage\.getItem\(name\) === text;/,
    "draftStore.write verifies by read-back");
  assert.match(form, /return read\(\) === null;/, "draftStore.drop verifies the record is gone");
  assert.match(form, /held = store\.write\(\{ version: def\.version, savedAt, answers, instance: fresh \}\);/,
    "the saved note follows the verified write, not the attempt");
});

test("Q-3263: Clear and the send's clear branch on the verified removal", () => {
  assert.match(form, /status\.textContent = t\(gone \? "form\.draft\.cleared" : "form\.draft\.clearFailed"\);/,
    "the cleared line is shown only when the answers are actually gone");
  assert.match(form, /if \(!Object\.keys\(saved\.answers\)\.length\) \{ store\.drop\(\); return; \}/,
    "an empty record restores nothing");
  assert.match(form, /answers: \{\} \}\)\) \{ held = false; show\(\); return true; \}/,
    "a store that refuses removal is overwritten with an empty record before failure is reported");
});

test("Q-3263: the new draft status lines carry the approved words", () => {
  assert.equal(texts["form.draft.saveFailed"]?.text, "Your answers couldn't be saved on this device.");
  assert.equal(texts["form.draft.clearFailed"]?.text, "Your saved answers couldn't be removed from this device.");
});

test("Q-3264: the fields lock for the send and unlock on the failure path", () => {
  assert.match(form, /form\.inert = true;\s*form\.setAttribute\("aria-busy", "true"\);/,
    "the form is inert and marked busy while the send is in flight");
  assert.match(form, /sending = false; if \(!closed\) submit\.disabled = false; unlock\(\);/,
    "a network failure unlocks at once, after the state reset Q-1405 pins");
  const lockAt = form.indexOf("form.inert = true");
  const fetchAt = form.indexOf("res = await fetch(form.action");
  assert.ok(lockAt > -1 && fetchAt > lockAt, "the lock is taken before the send goes out");
});

test("Q-3265: every pages save speaks through the partial-failure helper", () => {
  assert.match(staff, /const publishNote = \(body, done\) => \(body\.publishError/,
    "the shared helper exists");
  assert.match(staff, /body\.purgeError \? t\("staff\.edit\.stalePages"\) : "", body\.searchIndexError \? t\("staff\.edit\.staleSearch"\) : ""/,
    "the helper names purge and search-index failures");
  assert.ok(!/say\(r\.body\.publishError \? t\("staff\.edit\.updateFailed"\) :/.test(staff),
    "no pages save reports from publishError alone any more");
  assert.equal((staff.match(/say\(publishNote\(r\.body/g) || []).length, 8,
    "all eight pages-save sites use the helper (the ribbons save arrived with the Q-1050 port after the count was written)");
});

test("Q-3265: Refresh Now, form settings and programs name their remaining fields", () => {
  assert.match(staff, /r\.body\.publishError \|\| r\.body\.purgeError \|\| r\.body\.noteError \|\| r\.body\.sharedError \? t\("staff\.edit\.updateFailed"\)/,
    "the staff Refresh Now covers the note and shared steps");
  assert.match(edit, /\["publishError", "edit\.refreshPart\.publish"\],\s*\["purgeError", "edit\.refreshPart\.purge"\],\s*\["searchIndexError", "edit\.refreshPart\.searchIndex"\],\s*\["sharedError", "edit\.refreshPart\.shared"\],\s*\["noteError", "edit\.refreshPart\.note"\]/,
    "the edit-bar Refresh Now covers the same fields (Q-3289's named-parts handler, which superseded the four-field line)");
  assert.match(staff, /r\.body\.drawError \? " " \+ t\("staff\.formSettings\.drawStale"\)/,
    "form settings names a failed draw");
  assert.match(staff, /r\.body\.searchIndexError \? t\("staff\.edit\.staleSearch"\) : ""\]\.filter\(Boolean\)/,
    "the programs switch names a stale search index");
  assert.match(edit, /else if \(r\.body\.purgeError\) say\(t\("edit\.savedStale"\)\);\s*else if \(r\.body\.searchIndexError\) say\(t\("edit\.savedSearch"\)\);/,
    "the content save names purge and search-index failures");
});

test("Q-3274: the events window switch can wrap inside its outline on narrow screens", () => {
  const css = read("src/styles/blocks/exploreevents.css");
  const narrow = css.slice(css.indexOf("@media (max-width: 560px)"));
  assert.match(narrow, /\.ce-seg \{ flex-wrap: wrap; max-width: 100%; \}/,
    "inside the stacking breakpoint the switch wraps instead of overflowing");
  assert.match(css, /\.ce-seg \{ display: inline-flex; gap: 2px;/,
    "the shared Treatment 1 outline at wider widths is unchanged");
});

test("Q-3276: the recent-event photo tile's track is capped at the tile's width", () => {
  const css = read("src/styles/blocks.css");
  assert.match(css, /\.evshot \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/,
    "the .evshot track cannot size to the photo's max-content");
  assert.match(css, /\.evshot-meta > div \{ min-width: 0; \}/,
    "the tile's title block can shrink beside the fixed date box");
  assert.match(css, /\.evshot-meta h3 \{ overflow-wrap: anywhere; \}/,
    "a long title word wraps inside the tile instead of pushing past the screen");
});

test("Q-3265: the partial-failure lines carry the approved words", () => {
  assert.equal(texts["staff.edit.stalePages"]?.text, "Some pages may still show the previous version.");
  assert.equal(texts["staff.edit.staleSearch"]?.text, "Search results haven't updated yet.");
  assert.equal(texts["edit.savedStale"]?.text, "Saved. Some pages may still show the previous version.");
  assert.equal(texts["edit.savedSearch"]?.text, "Saved. Search results haven't updated yet.");
  assert.equal(texts["staff.edit.refreshedSearch"]?.text, "Refreshed. Search results haven't updated yet.");
  assert.equal(texts["edit.refreshSearch"]?.text, "Refreshed. Search results haven't updated yet.");
  assert.equal(texts["staff.formSettings.drawStale"]?.text, "The page may still show the previous settings.");
});
