/* Q-2675 (P19-49): ops/wall-notes.mjs must replace the fixture atomically
   through the shared helper, so a failed or interrupted write never
   truncates the last good list. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "ops/wall-notes.mjs"), "utf8");

test("Q-2675: the wall fixture is written through writeFileAtomicSync", () => {
  assert.ok(src.includes('from "./atomic-write.mjs"'), "wall-notes imports the shared atomic helper");
  assert.match(src, /writeFileAtomicSync\(FILE,/, "the fixture write goes through the helper");
  assert.ok(!/fs\.writeFileSync\(FILE/.test(src), "no direct write to the fixture remains");
});
