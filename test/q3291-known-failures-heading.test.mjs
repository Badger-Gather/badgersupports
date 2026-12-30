/* Q-3291: the node --test section heading "✖ failing tests:" is a heading,
 * not a failure entry. Sibling parsers already treat it as a header; the
 * known-failures parser must exclude it the same way, while real ✖ failure
 * entries under it are still parsed. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3291-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test("Q-3291: the failing-tests heading is not a failure entry", () => {
  const list = path.join(TMP, "list.json");
  fs.writeFileSync(list, JSON.stringify({ entries: [] }));
  const log = path.join(TMP, "run.log");
  fs.writeFileSync(log, [
    "✖ failing tests:",
    "✖ a real failing case (12ms)",
    "✖ another real failing case",
    "",
  ].join("\n"));
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "known-failures.mjs"), log, `--list=${list}`, "--check-exit=1"],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.equal(r.status, 0, out);
  assert.ok(!out.includes("NEW FAILURE: failing tests:"), `the heading is not reported as a failure:\n${out}`);
  assert.ok(out.includes("NEW FAILURE: a real failing case"), `real entries still parse:\n${out}`);
  assert.ok(out.includes("NEW FAILURE: another real failing case"), `real entries still parse:\n${out}`);
  assert.match(out, /known-failures report: 2 failure\(s\) named, 2 new,/, `only the two real failures are counted:\n${out}`);
});
