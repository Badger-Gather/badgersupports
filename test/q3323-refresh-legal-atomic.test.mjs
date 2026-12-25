/* Q-3323: refresh-legal replaced each page file with a bare in-place writeFileSync; a
   crash mid-write truncated the page JSON. It now goes through the repo's shared
   tmp+rename helper (ops/atomic-write.mjs). The card records that no mechanical check
   beyond using the shared helper exists — this source check is that use, held. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Q-3323: page files are replaced through the atomic helper", () => {
  const src = fs.readFileSync(path.join(ROOT, "ops/refresh-legal.mjs"), "utf8");
  assert.match(src, /import \{ writeFileAtomicSync \} from "\.\/atomic-write\.mjs";/);
  assert.match(src, /writeFileAtomicSync\(file, JSON\.stringify\(page, null, 2\) \+ "\\n"\)/, "the same bytes, written atomically");
  assert.doesNotMatch(src, /fs\.writeFileSync\(file,/, "no bare in-place write of a page file remains");
});
