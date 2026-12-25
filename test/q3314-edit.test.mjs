import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../src/client/edit.js", import.meta.url), "utf8");
test("Q-3314: uncalculable fingerprint skips the cleared check", () => {
  assert.match(src, /uncalculable/);
  assert.match(src, /if \(same \|\| uncalculable\) continue/);
});
test("Q-3314: anchor text respects the server's 80-character limit", () => {
  assert.match(src, /const ANCHOR_SHORT = 80/);
  assert.match(src, /text: shortAnchor\(norm\(elm\.textContent/);
});
