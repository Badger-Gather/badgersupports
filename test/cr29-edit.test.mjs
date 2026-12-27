/* CR29 (CodeRabbit final review, Public PR #30) — two edit.js corrections:
   P30-2 the words and note controls are disabled while their save is in flight,
   so text typed against an in-flight request is not discarded when the box
   closes on its answer; P30-11 a note removal and a clear-all are never
   resubmitted after a 409 against a reloaded document the editor never saw,
   and a clear-all conflict redraws the refreshed document. Nobody in this
   file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));

test("P30-2: the words dialog disables its control while a save is in flight", () => {
  const fn = slice("async function save(value)", "/* ---------- more words");
  assert.match(fn, /d\.value\.disabled = true;/, "the control is disabled as the request starts");
  assert.match(fn, /if \(here\) d\.value\.disabled = false;/, "and re-enabled when the answer owns the box");
});

test("P30-2: the note dialog disables its control while a save is in flight", () => {
  const fn = slice("async function saveNote()", "async function removeNote()");
  assert.match(fn, /d\.value\.disabled = true;/, "the control is disabled as the request starts");
  assert.match(fn, /d\.save\.disabled = false;\n  d\.value\.disabled = false;/, "and re-enabled on the paths that keep the box open");
  const open = slice("function openNote(", "async function saveNote()");
  assert.match(open, /d\.value\.disabled = false;/, "a fresh opening always starts with the control enabled");
});

test("P30-11: removals and clear-all stand as conflicts after a 409, never a blind retry", () => {
  const fn = slice("async function notesWrite", "/* On entering the mode");
  assert.match(fn, /url === "\/api\/staff\/notes\/remove" \|\| url === "\/api\/staff\/notes\/clear"/, "both whole-document writes are in the no-retry set");
  const clear = slice("async function clearAllNotes()", "/* What was pinned");
  assert.match(clear, /else if \(r\.status === 409\) \{ notesList\(\); drawPins\(\); drawBar\(\); \}/, "a clear-all conflict redraws the refreshed document");
});
