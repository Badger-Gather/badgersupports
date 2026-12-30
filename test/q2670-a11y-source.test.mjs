/* Q-2670 (P19-42, P19-43): source-level permanent checks for ops/a11y.mjs.
   The bus-routes row check must verify the label's actual control and ID
   uniqueness after cloning rows, and the audit listener must normalise the
   decoded path before its /_server prefix check. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "ops/a11y.mjs"), "utf8");

test("Q-2670 P19-42: bus row check verifies label.control and duplicate ids", () => {
  assert.match(src, /label\.control === input/, "the row check compares the label's actual control to the row's input");
  assert.match(src, /findIndex\(\(x\) => x\.id === r\.id\)/, "the row check detects duplicate ids across original and cloned rows");
});

test("Q-2670 P19-43: _server check runs on the normalised path", () => {
  const normAt = src.indexOf("path.posix.normalize(p)");
  const guardAt = src.indexOf('norm.startsWith("/_server/")');
  assert.ok(normAt >= 0, "the decoded path is normalised with path.posix.normalize");
  assert.ok(guardAt > normAt, "the /_server prefix check uses the normalised path");
  assert.ok(!src.includes('p.startsWith("/_server/")'), "no prefix check remains on the un-normalised path");
});
