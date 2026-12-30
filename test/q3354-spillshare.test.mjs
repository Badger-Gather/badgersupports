/* Q-3354: a failed copy runs the manual-copy fallback even when the box has no
   .share-failed element (the renderer emits it only when copy exists for it). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/client/spillshare.js"), "utf8");

test("the failure branch is not gated on the optional failure element", () => {
  assert.doesNotMatch(src, /else if \(failed\)/);
  assert.match(src, /\} else \{[\s\S]*?if \(failed\) failed\.hidden = false;[\s\S]*?range\.selectNodeContents\(code\);/);
});

test("the with-message failure path still unhides the failure note", () => {
  assert.match(src, /if \(failed\) failed\.hidden = false;/);
  assert.match(src, /if \(await copyText\(code\.textContent\)\) \{\s*note\.hidden = false;\s*if \(failed\) failed\.hidden = true;/);
});
