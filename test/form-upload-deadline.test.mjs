/* Q-2540 (P18-3) — the file uploader's request must carry a deadline through the
   reading of the response body, not only an abort that fires when another file
   is chosen. Source-level, in the manner of test/fetch-deadlines.test.mjs: the
   uploader is browser code driven end to end by ops/interact-uploads.mjs, and
   this scan is what keeps the deadline from being dropped again.
   PUB-L9 moved the transport to XMLHttpRequest (fetch reports no upload
   progress); the deadline now aborts that request, and is cleared only after
   the load event has delivered the whole body. */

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
  assert.match(uploader, /const limit = deadline\(20000\)/, "the upload creates its 20-second deadline");
  assert.match(uploader, /limit\.signal\.addEventListener\("abort", onLimit/,
    "the deadline's signal is wired to abort the XMLHttpRequest, so the deadline covers the response body as well as its arrival");
  assert.match(uploader, /const onLimit = \(\) => xhr\.abort\(\)/, "the deadline aborts the upload request itself");
  const loadAt = uploader.indexOf('xhr.addEventListener("load"');
  const clearAt = uploader.indexOf("limit.clear()");
  assert.ok(loadAt >= 0 && clearAt > loadAt, "the deadline is cleared after the load event delivers the response, not before");
  assert.match(uploader, /new XMLHttpRequest\(\)/, "the transport is XMLHttpRequest, which reports upload progress");
  assert.doesNotMatch(uploader, /await fetch\(/, "the upload no longer goes by fetch, which reports no upload progress");
});
