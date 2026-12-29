/* gate-env mechanics tests — the pin, the manifest, the verdict record and the reuse
 * diagnosis, exercised against synthetic trees in a scratch directory. No repo tree,
 * no browser, no database. Run: node ops/gate-env.test.mjs (exit 0 = all pass).
 *
 * The invariants under test: a killed run reads as interrupted, never as a verdict;
 * a tree changed mid-run invalidates the record; a pin violation makes a verdict
 * provisional and unreusable; a missing suite verdict is named, not averaged away. */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import url from "node:url";
import { execFileSync } from "node:child_process";
import {
  loadPin, pinHash, preflight, manifestHash, suiteVersion, verdictKey,
  beginRecord, finishRecord, lookupRecord, reuseDiagnosis, missingVerdicts,
} from "./gate-env.mjs";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const PIN = loadPin(path.resolve(HERE, ".."));

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`); }
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gate-env-test-"));
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" });

function makeTree(name, files) {
  const dir = path.join(scratch, name);
  fs.mkdirSync(path.join(dir, "ops"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  /* The tree carries the repo's own pin, so the mechanics run against the real
   * declaration this repo ships. */
  fs.copyFileSync(path.join(HERE, "gate-env.json"), path.join(dir, "ops", "gate-env.json"));
  git(["init", "-q"], dir);
  git(["add", "-A"], dir);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"], dir);
  return dir;
}

try {
  /* --- the manifest: stable, and sensitive to exactly the right changes --- */
  const a = makeTree("a", { "ops/check.mjs": "runner", "src.txt": "one" });
  const pin = PIN;
  const m1 = manifestHash(a, pin);
  check("manifest is stable across reads", m1 === manifestHash(a, pin));
  fs.writeFileSync(path.join(a, "src.txt"), "two");
  check("a tracked content change moves the manifest", manifestHash(a, pin) !== m1);
  fs.writeFileSync(path.join(a, "src.txt"), "one");
  fs.writeFileSync(path.join(a, "ops", "_gate-verdicts.json"), "{}");
  check("the verdict file itself never moves the manifest", manifestHash(a, pin) === m1);
  for (const churn of pin.manifestExclude || []) {
    if (churn.endsWith("/")) continue;
    const p = path.join(a, churn);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "churn-1");
    const withFile = manifestHash(a, pin);
    fs.writeFileSync(p, "churn-2");
    check(`declared build churn (${churn}) never moves the manifest`, manifestHash(a, pin) === withFile);
    fs.rmSync(p);
  }
  fs.writeFileSync(path.join(a, "new-suite.mjs"), "x");
  check("a new untracked source file moves the manifest", manifestHash(a, pin) !== m1);
  fs.rmSync(path.join(a, "new-suite.mjs"));
  fs.mkdirSync(path.join(a, "local"), { recursive: true });
  fs.writeFileSync(path.join(a, "local", "scratch.json"), "x");
  check("untracked scratch under local/ does not move the manifest", manifestHash(a, pin) === m1);

  /* --- suite version and pin hash --- */
  const sv1 = suiteVersion(a, pin);
  check("suite version is stable", sv1 === suiteVersion(a, pin));
  const parts = { mode: "full", tree: m1, suite: sv1, pin: pinHash(path.resolve(HERE, "..")) };
  check("the verdict key is stable and component-sensitive",
    verdictKey(parts) === verdictKey({ ...parts }) &&
    verdictKey(parts) !== verdictKey({ ...parts, tree: "0".repeat(64) }) &&
    verdictKey(parts) !== verdictKey({ ...parts, mode: "other" }));

  /* --- the record lifecycle: running → complete → reusable --- */
  const key = verdictKey(parts);
  check("no record before a run", lookupRecord(a, key) === null);
  const diag0 = reuseDiagnosis(a, parts);
  check("reuse with no record says so", !diag0.reusable && /no verdict/.test(diag0.reason), diag0.reason);
  beginRecord(a, key, parts, { head: "abc", pinOk: true });
  const diagRun = reuseDiagnosis(a, parts);
  check("a started-but-unfinished run reads as INTERRUPTED, never reusable",
    !diagRun.reusable && /interrupted/.test(diagRun.reason), diagRun.reason);
  finishRecord(a, key, { pass: true, complete: true, missing: [], pinOk: true, invalidated: false, durationSec: 3, summary: "synthetic" });
  const diagOk = reuseDiagnosis(a, parts);
  check("a complete pin-clean record is reusable", diagOk.reusable && diagOk.record.pass === true);

  /* --- provisional and invalidated records are never reusable --- */
  const p2 = { ...parts, mode: "prov" };
  beginRecord(a, verdictKey(p2), p2, { head: "abc", pinOk: false });
  finishRecord(a, verdictKey(p2), { pass: true, complete: true, missing: [], pinOk: false, invalidated: false });
  check("a pin-violated (provisional) record is not reusable", !reuseDiagnosis(a, p2).reusable);
  const p3 = { ...parts, mode: "inv" };
  beginRecord(a, verdictKey(p3), p3, { head: "abc", pinOk: true });
  finishRecord(a, verdictKey(p3), { pass: false, complete: true, missing: [], pinOk: true, invalidated: true, invalidateReason: "the tree manifest changed during the run" });
  const diagInv = reuseDiagnosis(a, p3);
  check("an invalidated record is not reusable and says why", !diagInv.reusable && /INVALIDATED/.test(diagInv.reason), diagInv.reason);
  const p4 = { ...parts, mode: "inc" };
  beginRecord(a, verdictKey(p4), p4, { head: "abc", pinOk: true });
  finishRecord(a, verdictKey(p4), { pass: false, complete: false, missing: ["suite_x"], pinOk: true, invalidated: false });
  const diagInc = reuseDiagnosis(a, p4);
  check("an incomplete record is not reusable and names the missing step", !diagInc.reusable && /suite_x/.test(diagInc.reason), diagInc.reason);

  /* --- the diagnosis names the component that moved --- */
  const diagMoved = reuseDiagnosis(a, { ...parts, tree: "f".repeat(64) });
  check("a moved tree is named in the diagnosis", !diagMoved.reusable && /the tree/.test(diagMoved.reason), diagMoved.reason);

  /* --- completeness diff --- */
  check("missingVerdicts names exactly the unreported steps",
    JSON.stringify(missingVerdicts(["a", "b", "c"], new Set(["a", "c"]))) === JSON.stringify(["b"]));
  check("missingVerdicts is empty when all reported",
    missingVerdicts(["a"], ["a"]).length === 0);

  /* --- preflight mechanics against a synthetic environment --- */
  const cleanEnv = { TMPDIR: scratch, PATH: process.env.PATH };
  const pfClean = preflight(a, pin, cleanEnv);
  check("preflight reports the proxy violation when proxy variables are present",
    preflight(a, pin, { ...cleanEnv, http_proxy: "http://proxy:3128" }).problems.some((p) => /proxy/.test(p)));
  check("preflight reports an unset TMPDIR",
    preflight(a, pin, { PATH: process.env.PATH }).problems.some((p) => /TMPDIR is unset/.test(p)));
  check("preflight reports a /tmp TMPDIR",
    preflight(a, pin, { ...cleanEnv, TMPDIR: "/tmp" }).problems.some((p) => /TMPDIR is \/tmp/.test(p)));
  check("preflight facts name the browsers path source",
    typeof pfClean.facts.browsersPath === "string" && pfClean.facts.browsersPath.length > 0);
  if (pin.testDb) {
    check("the SPILL test-db discipline bites when TMPDIR cannot hold embedded-postgres",
      preflight(a, pin, { PATH: process.env.PATH }).problems.some((p) => /SPILL_TEST_DB/.test(p)));
    check("SPILL_TEST_DB=pglite satisfies the discipline",
      !preflight(a, pin, { ...cleanEnv, SPILL_TEST_DB: "pglite" }).problems.some((p) => /SPILL_TEST_DB/.test(p)));
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

console.log(`\ngate-env mechanics: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
