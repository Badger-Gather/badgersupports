/* Q-3321: (1) paths interpolated into the launchd plist are XML-escaped — a checkout
   path containing & or < produced a malformed plist. (2) --print-plist creates the
   log directory the plist points launchd at: launchd opens those paths when the job
   first fires, before the run branch that used to create the directory could run. */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Q-3321: a fresh tree's plist print escapes its paths and creates the log directory", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "sched&<tree>-"));
  const ops = path.join(base, "ops");
  fs.mkdirSync(ops, { recursive: true });
  for (const f of ["scheduled.mjs", "finish.mjs"]) fs.copyFileSync(path.join(ROOT, "ops", f), path.join(ops, f));
  const out = execFileSync(process.execPath, [path.join(ops, "scheduled.mjs"), "--print-plist"], { encoding: "utf8" });
  assert.ok(!out.includes("sched&<"), "no raw & or < from the path reaches the plist");
  assert.ok(out.includes("sched&amp;&lt;"), "the path is XML-escaped");
  assert.ok(fs.statSync(path.join(base, "local", "scheduled-runs")).isDirectory(), "the log directory exists before the plist can be installed");
  assert.match(out, /<integer>6<\/integer>/, "the schedule itself is unchanged");
});
