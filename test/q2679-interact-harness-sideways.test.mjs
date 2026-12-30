/* Q-2679 (P19-67): widths() in ops/interact-harness.mjs must preserve the
   maximum horizontal overflow across every measured step, like every other
   measure it gathers, instead of overwriting it with the final step's value. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "ops/interact-harness.mjs"), "utf8");

test("Q-2679: sideways overflow accumulates as a maximum across steps", () => {
  assert.match(src, /out\.sideways = Math\.max\(out\.sideways,/, "each measure keeps the largest overflow seen so far");
  assert.ok(!/out\.sideways = document\.documentElement/.test(src), "no step overwrites the overflow with its own value alone");
});
