/* Q-3319: verdictLines incremented on the "gating lane:"/"full gate:" prefix
 * alone, so a partial or unfinished verdict line counted toward
 * --expected-shards and could mask a missing shard. Only completed verdict
 * lines — those carrying the runner's finished tally — count. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3319-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const COMPLETED = "gating lane: 1 of 1 files passed; 3 tests passed, 0 failed";
const UNFINISHED = "gating lane: running shard 2 of 2 — FAILED: test/beta.test.mjs";

function triage(name, logLines, extra) {
  const reg = path.join(TMP, `${name}-register.json`);
  fs.writeFileSync(reg, JSON.stringify({ entries: [] }));
  const log = path.join(TMP, `${name}.log`);
  fs.writeFileSync(log, logLines.join("\n") + "\n");
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "known-failure-triage.mjs"), log, `--register=${reg}`, ...extra],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  return (r.stdout || "") + (r.stderr || "");
}

test("Q-3319: an unfinished verdict line does not count toward the expected shards", () => {
  const out = triage("mixed", [COMPLETED, UNFINISHED], ["--expected-shards=2"]);
  assert.ok(out.includes("TRIAGE INCOMPLETE"), `the shortfall is named:\n${out}`);
  assert.ok(out.includes("expected 2 shard verdict line(s) but found 1"), `only the completed line counts:\n${out}`);
  assert.ok(!out.includes("test/beta.test.mjs"), `no file is classified from the unfinished line:\n${out}`);
});

test("Q-3319: two completed verdict lines meet an expectation of two", () => {
  const out = triage("complete", [COMPLETED, COMPLETED], ["--expected-shards=2"]);
  assert.ok(!out.includes("TRIAGE INCOMPLETE"), `a full set of completed verdicts is a clean report:\n${out}`);
});
