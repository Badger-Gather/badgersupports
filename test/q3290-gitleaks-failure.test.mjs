/* Q-3290: a gitleaks scan that fails (exit status other than 0/1, e.g. a
 * timeout or a crash) must not exit 0 on the direct-run path — a failed scan
 * is not a clean scan. The scanner is stubbed: "version" succeeds, the scan
 * itself exits 3. No real secret values appear anywhere in this file. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3290-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function stub(name, scanStatus) {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, `#!/bin/sh\nif [ "$1" = "version" ]; then echo "v0.0.0-stub"; exit 0; fi\nexit ${scanStatus}\n`, { mode: 0o755 });
  return p;
}

function runDirect(bin) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "gitleaks.mjs")],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, GITLEAKS_BIN: bin }, timeout: 120_000 });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

test("Q-3290: a failing scanner makes the direct run exit non-zero", () => {
  const r = runDirect(stub("gitleaks-fail", 3));
  assert.notEqual(r.status, 0, `a failed scan must not exit 0:\n${r.out}`);
  assert.match(r.out, /not trusted/, `the failure is reported distinctly from a clean scan:\n${r.out}`);
});

test("Q-3290: a completed clean scan still exits 0", () => {
  const r = runDirect(stub("gitleaks-clean", 0));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no findings/, r.out);
});
