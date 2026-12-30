/* Q-3365: staff.js updateLine keyed only on publishError, but the Refresh Now reply
   can carry purgeError / searchIndexError alongside the published record — so the
   "Last update" line could claim pages updated when the CDN purge or the search
   index refresh had failed. The line must reflect those failures too. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");
const start = src.indexOf("const updateLine = ");
assert.ok(start >= 0, "updateLine definition found");
const expr = src.slice(start + "const updateLine = ".length, src.indexOf(";", start));
const t = (k, vars) => (vars ? `${k}:${vars.when}` : k);
const when = (at) => `WHEN(${at})`;
// eslint-disable-next-line no-eval
const updateLine = eval(expr);

test("a purgeError reply does not claim an update (Q-3365)", () => {
  assert.equal(updateLine({ purgeError: "purge.unavailable", published: { at: "2026-12-25T00:00:00Z" } }), "staff.edit.updateFailed");
});

test("a searchIndexError reply does not claim an update (Q-3365)", () => {
  assert.equal(updateLine({ searchIndexError: "search-index.unavailable", published: { at: "2026-12-25T00:00:00Z" } }), "staff.edit.updateFailed");
});

test("publishError still fails, and a clean reply still shows the time (Q-3365)", () => {
  assert.equal(updateLine({ publishError: "x", published: { at: "2026-12-25T00:00:00Z" } }), "staff.edit.updateFailed");
  assert.equal(updateLine({ published: { at: "2026-12-25T00:00:00Z" } }), "staff.edit.timing:WHEN(2026-12-25T00:00:00Z)");
});
