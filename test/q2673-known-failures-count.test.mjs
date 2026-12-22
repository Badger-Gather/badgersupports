/* Q-2673 (P19-47): the known-failures summary must include the fallback
   failure (a failed run that named no failure) in its new-failure count. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Q-2673: fallback NEW FAILURE line is counted in the summary", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "q2673-"));
  try {
    const log = path.join(dir, "check.log");
    fs.writeFileSync(log, "");
    const out = execFileSync(process.execPath, [path.join(ROOT, "ops/known-failures.mjs"), log, "--check-exit=1"], { cwd: ROOT, encoding: "utf8" });
    assert.match(out, /NEW FAILURE: the check run exited 1 but named no failure/);
    assert.match(out, /0 failure\(s\) named, 1 new,/, "the summary counts the fallback failure as new");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
