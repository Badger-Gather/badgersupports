/* Q-3288: a save to an existing note must not be automatically rebased onto a
 * reloaded notes document after a 409 — that silently overwrites a concurrent
 * change to the same note, because the server checks only the whole-document
 * version. New-note appends keep the retry. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
const fn = src.slice(src.indexOf("async function notesWrite"), src.indexOf("/* On entering the mode"));

test("Q-3288: an existing-note save's 409 is returned, not retried", () => {
  assert.match(fn, /existingNoteSave = url === "\/api\/staff\/notes\/save" && body\.id != null/);
  assert.match(fn, /const noRetry = existingNoteSave \|\| url === "\/api\/staff\/notes\/remove" \|\| url === "\/api\/staff\/notes\/clear";\n  if \(r\.status === 409 && noRetry\) \{ await loadNotes\(\); return r; \}/,
    "the conflict stands and only the local document is refreshed (CR29/P30-11 extended the same rule to removals and clear-all)");
});

test("Q-3288: other notes writes keep the single rebase retry", () => {
  assert.match(fn, /if \(r\.status === 409 && await loadNotes\(\)\) r = await call\(url/,
    "new-note appends and other writes still retry once against the fresh document");
});
