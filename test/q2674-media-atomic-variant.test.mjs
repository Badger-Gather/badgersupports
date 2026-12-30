/* Q-2674 (P19-48): encodeItem must write a cache variant to a temporary
   path and rename it into place, so an interrupted encode never leaves a
   partial file at the final cache name that later runs trust. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "ops/media.mjs"), "utf8");

test("Q-2674: variants are encoded to a temp path and renamed to the cache path", () => {
  assert.ok(!src.includes("await img.toFile(cached)"), "no encode writes directly to the final cache path");
  assert.match(src, /await img\.toFile\(tmp\)/, "the encode writes to the temporary path");
  assert.match(src, /fs\.renameSync\(tmp, cached\)/, "the completed variant is renamed into place");
  assert.match(src, /fs\.rmSync\(tmp, \{ force: true \}\)/, "a failed encode removes the temporary file");
});
