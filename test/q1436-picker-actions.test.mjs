/* Q-1436 correction: the photo picker is a view of the edit box, and like the
   Settings (Q-1434) and Earlier Versions (Q-1435) views it must shelve the
   box's own action row while it stands. As first shipped, setPicker hid only
   the photo preview and its toggle row, leaving the box's action row — with
   the box's own Done, the Save under its Done label — visible beneath the
   picker's Done: two buttons labelled Done, doing different things. These
   checks pin the shelving: picker open ⇒ the box's action row is hidden, so
   exactly one Done is visible; picker closed ⇒ the row returns from the
   field baseline showEntry recorded. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));

test("Q-1436: opening the picker shelves the box's action row; closing restores it from the field baseline", () => {
  const fn = slice("const setPicker = (on) => {", "toggle.addEventListener");
  assert.match(fn, /d\.actions\.hidden = on \? true : d\.fieldHidden\.get\(d\.actions\);/,
    "the action row is hidden while the picker stands and restored from the recorded baseline when it closes");
  assert.match(fn, /toggle\.setAttribute\("aria-expanded", String\(on\)\);/, "the toggle's aria-expanded still tracks the picker");
  assert.ok(fn.indexOf("d.actions.hidden") < fn.lastIndexOf(".focus()"),
    "the row is restored before focus returns to the toggle inside it");
});

test("Q-1436: putting the field back does not un-shelve the action row while the picker stands", () => {
  const fn = slice("function showField()", "function open(entry, from)");
  assert.match(fn, /if \(d\.box\.classList\.contains\("edit-dialog--picker"\)\) d\.actions\.hidden = true;/,
    "showField restores the field parts, then re-shelves the action row under the picker class");
});

test("Q-1436: the sibling views still shelve every field part, the action row among them", () => {
  for (const view of ["function showSettings()", "function showVersions()"]) {
    const fn = slice(view, view.startsWith("function showSettings") ? "function showVersions()" : "function showField()");
    assert.match(fn, /for \(const n of d\.fieldParts\) n\.hidden = true;/, `${view} shelves the field parts`);
  }
  const parts = slice("d.fieldParts = [", "d.fieldHidden = new Map");
  assert.match(parts, /d\.actions/, "the action row is one of the field parts the baselines are recorded for");
});
