/* Q-3292: the indented "…and N more" line under a Public gate is check.mjs's
 * truncation marker for problems it did not print. Dropping it counted the
 * omitted problems nowhere, so a gate whose shown problems were all known
 * read as fully known. The marker must survive as an unclassified (new)
 * failure entry. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3292-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test("Q-3292: the omitted-problems marker becomes an unclassified failure entry", () => {
  const list = path.join(TMP, "list.json");
  fs.writeFileSync(list, JSON.stringify({ entries: [
    { id: "gate-step", pattern: "^FAIL tests — 30 passed, 26 failed$", coversStep: true },
  ] }));
  const log = path.join(TMP, "run.log");
  fs.writeFileSync(log, [
    "FAIL  tests — 30 passed, 26 failed",
    "    a shown problem",
    "    …and 25 more",
    "",
  ].join("\n"));
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "known-failures.mjs"), log, `--list=${list}`, "--check-exit=1"],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.equal(r.status, 0, out);
  assert.ok(out.includes("NEW FAILURE: …and 25 more"), `the marker is an unclassified entry:\n${out}`);
  assert.match(out, /known-failures report: 3 failure\(s\) named, 1 new,/,
    `gate, shown problem (covered) and marker are the three entries, the marker alone new:\n${out}`);
});
