/* Q-2540 (P18-3) — the file uploader's fetch must carry a deadline through the
   reading of the response body, not only an AbortController that fires when
   another file is chosen. Source-level, in the manner of
   test/fetch-deadlines.test.mjs: the uploader is browser code driven end to end
   by ops/interact-uploads.mjs, and this scan is what keeps the deadline from
   being dropped again. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/form.js"), "utf8");
const start = src.indexOf("function uploader(");
const end = src.indexOf("\nfunction ", start + 1);
const uploader = src.slice(start, end);

test("Q-2540: the file upload runs under a deadline, cleared only after the body is read", () => {
  assert.ok(start >= 0 && end > start, "uploader function found");
  assert.match(uploader, /const limit = deadline\(/, "the upload creates a deadline");
  assert.match(uploader, /signal: combineSignals\(\[stop\.signal, limit\.signal\]\)/,
    "the fetch signal combines the replace-choice abort with the deadline (through combineSignals, Q-3028), so the deadline covers res.json() too");
  const jsonAt = uploader.indexOf("await res.json()");
  const clearAt = uploader.indexOf("limit.clear()");
  assert.ok(jsonAt >= 0 && clearAt > jsonAt, "the deadline is cleared after the response body is read, not before");
});
