import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../src/client/edit.js", import.meta.url), "utf8");
test("Q-3314: a note clears only by an editor's deliberate act, or when its item is gone from its own page", () => {
  /* The fingerprint auto-clear this file first pinned was replaced by Nicholas's
     deliberate-confirmation design (P30-12): the fingerprint is kept only as the
     note's record of what it was pinned to, and clearing is an editor's act. */
  assert.match(src, /fingerprint is kept as the note's record of what it was pinned to; clearing a note is an\s+editor's act, never a fingerprint's\./);
  assert.match(src, /async function resolveNote\(\) \{[\s\S]*?notesWrite\("\/api\/staff\/notes\/save", \{ id: mine\.note\.id, state: "cleared" \}\)/,
    "Mark cleared is an explicit editor action that saves the cleared state");
  assert.match(src, /async function checkNotes\(\) \{\s*if \(onStaffPage\(\)\) return;/,
    "the automatic check never runs on the staff page");
  assert.match(src, /if \(candidatesOf\(note\)\.length\) continue;/,
    "a note whose item still has a candidate on its own page is never auto-cleared");
  assert.match(src, /if \(note\.page\.route !== here\(\) \|\| onStaffPage\(\)\) return out;/,
    "candidates are scoped to the note's own page, never the staff page");
});
test("Q-3314: anchor text respects the server's 80-character limit", () => {
  assert.match(src, /const ANCHOR_SHORT = 80/);
  assert.match(src, /text: shortAnchor\(norm\(elm\.textContent/);
});
