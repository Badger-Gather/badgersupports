/* Q-2671 (P19-44, P19-45): source-level permanent checks for ops/dev-server.mjs.
   The 413 response must flush before the request stream is destroyed, and
   function-served paths (the search index) must route through handlePage. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "ops/dev-server.mjs"), "utf8");

test("Q-2671 P19-44: the 413 is ended with destroy in its flush callback", () => {
  assert.match(src, /res\.end\(\(\) => req\.destroy\(\)\)/, "destroy runs only after res.end flushes");
  assert.ok(!/res\.end\(\); req\.destroy\(\)/.test(src), "no synchronous end-then-destroy sequence remains");
});

test("Q-2671 P19-45: page dispatch includes FUNCTION_SERVED paths", () => {
  assert.match(src, /FUNCTION_SERVED\.includes\(pathname\)/, "function-served paths such as /search-index.json go through handlePage");
  assert.match(src, /const \{ handlePage, FUNCTION_SERVED \} = await import\("\.\.\/netlify\/lib\/pages\.mjs"\)/, "FUNCTION_SERVED is imported from pages.mjs, not re-listed");
});
