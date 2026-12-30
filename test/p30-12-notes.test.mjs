/* P30-12 (Nicholas's decision, 27 Dec 2026): editor notes require deliberate
   confirmation to resolve. A note whose pinned item still stands is cleared only
   when an editor marks it cleared in its box; a note whose item is no longer on
   its page closes itself when the page is checked, and stays in the document as
   a cleared note — the review history. These are source checks in the idiom of
   test/notes.test.mjs and test/cr29-edit.test.mjs: the behaviour they pin lives
   in the editor's DOM code, which the browser suites drive. Nobody in this file
   is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const words = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")).text;

test("P30-12: the entry check never clears a note by its fingerprint", () => {
  const fn = slice("async function checkNotes()", "async function toggleNotes()");
  assert.ok(!/fingerprint/.test(fn), "checkNotes reads no fingerprint: a change to the pinned item is not proof the note was acted on");
  assert.ok(!/fingerprintOf/.test(fn), "checkNotes computes no fingerprint");
});

test("P30-12: the entry check closes only notes whose item is gone, and never runs on the staff page", () => {
  const fn = slice("async function checkNotes()", "async function toggleNotes()");
  assert.match(fn, /if \(onStaffPage\(\)\) return;/, "the staff page is never checked: its notes' candidates are unresolvable by design (DS-32)");
  assert.match(fn, /if \(candidatesOf\(note\)\.length\) continue;/, "a note whose item still stands is left exactly as it is");
  assert.match(fn, /notesWrite\("\/api\/staff\/notes\/save", \{ id: note\.id, state: "cleared" \}\)/, "a note whose item is gone is marked cleared, so it stands in the cleared list as the record");
});

test("P30-12: the note box carries a deliberate resolve, shown only for an open saved note", () => {
  const fn = slice("async function resolveNote()", "/* ---------- the notes list");
  assert.match(fn, /notesWrite\("\/api\/staff\/notes\/save", \{ id: mine\.note\.id, state: "cleared" \}\)/, "resolving marks the note cleared on the server; the note itself stays in the document");
  const open = slice("function openNote(", "async function saveNote()");
  assert.match(open, /d\.resolve\.hidden = !note \|\| note\.state !== "open";/, "the resolve is offered only for an open saved note — not a draft, not a note already cleared");
  assert.match(src, /textContent: t\("edit\.notes\.resolve"\)/, "the button's words are an editor text key");
  assert.equal(words["edit.notes.resolve"].text, "Mark cleared");
});

test("P30-12: the copied handoff words describe the new behaviour", () => {
  assert.equal(words["edit.notes.copyIntro"].text,
    "Fix each note at the location given, then mark it cleared in the editor. A note whose item is no longer on its page clears itself.");
});
