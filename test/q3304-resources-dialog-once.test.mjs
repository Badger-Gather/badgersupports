/* Q-3304: wireDialog runs again on the partial-load retry path; the dialog's
 * lifecycle handlers (close, backdrop click, close button) must be registered
 * once, while per-item summaries keep their own once-guard and the shared
 * opener/scroll state still reaches the single close handler.
 * Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/resources.js"), "utf8");
const fn = src.slice(src.indexOf("function wireDialog()"), src.indexOf("/* The address carries the list's state"));

test("Q-3304: dialog lifecycle handlers sit behind a once-guard", () => {
  assert.match(fn, /if \(!dialog\.dataset\.resWired\) \{\s*dialog\.dataset\.resWired = "1";/);
  const guardAt = fn.indexOf("dialog.dataset.resWired");
  for (const needle of ['addEventListener("close"', 'addEventListener("click", (e) => { if (e.target === dialog)']) {
    assert.ok(fn.indexOf(needle) > guardAt, `${needle} is inside the once-guard`);
  }
  assert.equal((fn.match(/addEventListener\("close"/g) || []).length, 1, "one close registration in the source");
});

test("Q-3304: the single close handler reads shared opener/scroll state", () => {
  assert.match(src, /let dialogOpener = null;/);
  assert.match(src, /let dialogY = 0;/);
  assert.match(fn, /dialogOpener = summary;/, "any wireDialog call's summary updates the shared opener");
  assert.match(fn, /window\.scrollTo\(0, dialogY\)/);
  assert.match(fn, /dialogOpener\?\.focus\(\)/);
});
