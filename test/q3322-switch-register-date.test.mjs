/* Q-3322: Date.parse normalizes nonexistent calendar dates (2026-02-30 parses as
   2026-03-02), so the register's isDate passed impossible dates. Components are now
   round-trip checked. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDate, switchRegisterProblems } from "../ops/switch-register.mjs";

test("Q-3322: normalized dates are rejected, real dates stand", () => {
  assert.equal(isDate("2026-02-30"), false);
  assert.equal(isDate("2026-02-29"), false, "2026 is not a leap year");
  assert.equal(isDate("2028-02-29"), true, "2028 is a leap year");
  assert.equal(isDate("2026-13-01"), false);
  assert.equal(isDate("2026-04-31"), false);
  assert.equal(isDate("2026-12-25"), true);
  assert.equal(isDate("25-12-2026"), false);
  assert.equal(isDate("standing"), false);
});

test("Q-3322: a register row carrying 2026-02-30 is reported", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "switch-reg-"));
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "FEATURE-SWITCHES.md"), [
    "| Switch | Kind | Owner | Remove by | Review by | Notes |",
    "| --- | --- | --- | --- | --- | --- |",
    "| example-switch | release | Example Owner | 2026-02-30 | — | fixture |",
    "",
  ].join("\n"));
  const problems = switchRegisterProblems(root);
  assert.ok(problems.some((p) => p.includes("example-switch") && p.includes("removal date")), `the impossible date is named: ${problems}`);
});

test("Q-3322: the repository's own register verdict is unchanged in kind", () => {
  for (const p of switchRegisterProblems()) assert.doesNotMatch(p, /needs a removal date|review date/, `no valid register date is newly rejected: ${p}`);
});
