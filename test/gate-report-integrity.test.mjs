/* Gate/report integrity (Q-1460, 18 December 2026): the permanent check for the
 * six verified findings T13-M6, T13-26, T13-27, T13-28, T16-1 and DS-30.
 *
 * The gate tools report and (for pr-gate) fail closed; each finding was a way a
 * report could read green over a run that did not pass: a killed check run, a
 * summary line matched anywhere in the output, a report truncated by a bare
 * process.exit(), the same failure text under two different steps collapsed
 * into one event, a Public gate's tally discarded so a label-only list entry
 * could cover any count, an invalid --shard selector running zero tests and
 * reporting success, and a publish-gate join that silently omitted a missing
 * shard's log. These tests spawn the real scripts over synthetic logs in a
 * temp dir; no network, no repo state is touched. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "gate-report-integrity-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const run = (script, args) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", script), ...args],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
const writeTmp = (name, text) => {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, text);
  return p;
};
const lastLine = (out) => out.split("\n").filter((l) => l.trim().length).at(-1);

/* ---- T13-27: known-failures dedup is per parent step ---- */
test("known-failures: the same failure text under different parent steps stays two events; duplicates under one parent collapse", () => {
  const list = writeTmp("list-dedup.json", JSON.stringify({ entries: [
    { id: "alpha", pattern: "^alpha failure$" },
  ] }));
  const log = writeTmp("dedup.log", [
    " FAIL step-one — 10 passed, 1 failed",
    " FAIL alpha failure",
    " FAIL step-two — 9 passed, 2 failed",
    " FAIL alpha failure",
    " FAIL beta failure",
    " FAIL beta failure",
    "",
  ].join("\n"));
  const r = run("known-failures.mjs", [log, `--list=${list}`, "--check-exit=1"]);
  assert.equal(r.status, 0, r.out);
  const knownAlpha = r.out.split("\n").filter((l) => l.startsWith("KNOWN [alpha] alpha failure"));
  assert.equal(knownAlpha.length, 2, `both alpha events survive dedup:\n${r.out}`);
  assert.match(lastLine(r.out), /^known-failures report: 5 failure\(s\) named, 2 new, /,
    `5 events (2 steps, 2 alpha, 1 beta), step-two and beta new:\n${r.out}`);
});

/* ---- T13-28 + coversStep: the Public gate tally is preserved and matched ---- */
test("known-failures: a Public gate line keeps its tally, a coversStep entry matches label AND tally, a label-only pattern covers no count", () => {
  const list = writeTmp("list-tally.json", JSON.stringify({ entries: [
    { id: "tests-tally", pattern: "^FAIL tests — 646 passed, 4 failed$", coversStep: true },
    { id: "tests-label-only", pattern: "^FAIL tests$" },
  ] }));
  const logA = writeTmp("tally-a.log", [
    "FAIL  tests — 646 passed, 4 failed",
    "    some failing case",
    "",
  ].join("\n"));
  const a = run("known-failures.mjs", [logA, `--list=${list}`, "--check-exit=1"]);
  assert.equal(a.status, 0, a.out);
  assert.ok(a.out.includes("KNOWN [tests-tally] FAIL tests — 646 passed, 4 failed"),
    `the step event text carries the tally:\n${a.out}`);
  assert.match(lastLine(a.out), /^known-failures report: 2 failure\(s\) named, 0 new, /,
    `step and its covered failure both known:\n${a.out}`);

  const logB = writeTmp("tally-b.log", [
    "FAIL  tests — 700 passed, 9 failed",
    "    some failing case",
    "",
  ].join("\n"));
  const b = run("known-failures.mjs", [logB, `--list=${list}`, "--check-exit=1"]);
  assert.equal(b.status, 0, b.out);
  assert.match(lastLine(b.out), /^known-failures report: 2 failure\(s\) named, 2 new, /,
    `a different tally is covered by neither the tally entry nor the label-only one:\n${b.out}`);
  assert.ok(!b.out.includes("KNOWN"), `nothing reads known at a different count:\n${b.out}`);
});

/* ---- DS-30 (report half): the summary line is whole when the report is long ----
 * The dedup/tally runs above already assert the summary as the last line; this
 * run makes the report long enough that a truncated pipe would lose it. */
test("known-failures: the summary line survives a long report (the report ends through finish())", () => {
  const list = writeTmp("list-long.json", JSON.stringify({ entries: [] }));
  const rows = [];
  for (let i = 0; i < 3000; i++) rows.push(` FAIL failure number ${i} with a reasonably long name to fill the pipe`);
  const log = writeTmp("long.log", rows.join("\n") + "\n");
  const r = run("known-failures.mjs", [log, `--list=${list}`, "--check-exit=1"]);
  assert.equal(r.status, 0, r.out.slice(-400));
  assert.match(lastLine(r.out), /^known-failures report: 3000 failure\(s\) named, 3000 new, /,
    `summary present and last over 3000 failures:\n${r.out.slice(-400)}`);
  const src = fs.readFileSync(path.join(ROOT, "ops", "known-failures.mjs"), "utf8");
  assert.ok(src.includes('from "./finish.mjs"'), "known-failures imports finish()");
  assert.ok(!/^\s*process\.exit\(/m.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "known-failures has no bare process.exit() call");
});

/* ---- T13-26: invalid --shard selectors are rejected, exit 2, no success line ---- */
test("test-runner: invalid --shard selectors fail closed with exit 2 and name the selector", () => {
  for (const bad of ["4/3", "0/3", "1/0", "x/3", "2", "1.5/3", "-1/3", "3/", "/3", ""]) {
    const r = run("test-runner.mjs", [`--shard=${bad}`]);
    assert.equal(r.status, 2, `--shard=${bad}: exit 2, got ${r.status}:\n${r.out}`);
    assert.ok(r.out.includes(`invalid --shard selector "${bad}"`), `--shard=${bad} is named:\n${r.out}`);
    assert.ok(!r.out.includes("gating lane:"), `--shard=${bad} prints no lane verdict:\n${r.out}`);
    assert.ok(!r.out.includes("files passed"), `--shard=${bad} prints no success line:\n${r.out}`);
  }
});

/* ---- T13-M6 + DS-30 (pr-gate half): killed runs fail closed; the summary is anchored ---- */
test("pr-gate: a killed check run fails closed and the report summary must be the anchored last line", () => {
  const src = fs.readFileSync(path.join(ROOT, "ops", "pr-gate.mjs"), "utf8");
  assert.ok(src.includes("run.signal"), "pr-gate inspects the check run's signal");
  assert.match(src, /run\.signal\) fail\(`the check run was killed/, "a signalled run fails the gate in so many words");
  assert.ok(!src.includes('out.includes("known-failures report:")'), "the loose substring verdict check is gone");
  assert.ok(src.includes("^known-failures report: \\d+ failure\\(s\\) named, "),
    "the summary must match the anchored full-line pattern");
});

/* ---- T16-1: triage detects an expected-shard shortfall ---- */
const TRIAGE_LOG = [
  "FAIL test/alpha.test.mjs — 3 passed, 1 failed (0.1s)",
  "  ✖ failing tests:",
  "  ✖ case one",
  "gating lane: 0 of 1 files passed; 3 tests passed, 1 failed — FAILED: test/alpha.test.mjs",
  "",
].join("\n");

test("known-failure-triage: fewer verdict lines than the expected shard count is TRIAGE INCOMPLETE, never a clean report", () => {
  const reg = writeTmp("register.json", JSON.stringify({ entries: [] }));
  const log = writeTmp("triage.log", TRIAGE_LOG);

  const plain = run("known-failure-triage.mjs", [log, `--register=${reg}`]);
  assert.equal(plain.status, 0, plain.out);
  assert.ok(!plain.out.includes("TRIAGE INCOMPLETE"), `no expectation named, no shortfall claimed:\n${plain.out}`);

  const short = run("known-failure-triage.mjs", [log, `--register=${reg}`, "--expected-shards=3"]);
  assert.equal(short.status, 0, short.out);
  assert.ok(short.out.includes("TRIAGE INCOMPLETE"), `the shortfall is named:\n${short.out}`);
  assert.ok(short.out.includes("expected 3 shard verdict line(s) but found 1"), `the counts are named:\n${short.out}`);

  const exact = run("known-failure-triage.mjs", [log, `--register=${reg}`, "--expected-shards=1"]);
  assert.equal(exact.status, 0, exact.out);
  assert.ok(!exact.out.includes("TRIAGE INCOMPLETE"), `an exact count is a clean report:\n${exact.out}`);

  const junk = run("known-failure-triage.mjs", [log, `--register=${reg}`, "--expected-shards=abc"]);
  assert.ok(junk.out.includes("TRIAGE INCOMPLETE"), `an unreadable expectation cannot rule out a shortfall:\n${junk.out}`);
});

/* ---- T16-1 (workflow half): the report job names missing shard logs ---- */
test("publish-gate workflow: the report job needs the plan, names each missing shard log, and passes the expected count to triage", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "publish-gate.yml"), "utf8");
  assert.match(yml, /report:[\s\S]*?needs: \[check, test, quarantine, plan\]/, "the report job needs the plan job");
  assert.ok(yml.includes("MISSING SHARD LOG: test-shard-$i.log"), "each missing shard log is named");
  assert.ok(yml.includes("seq 1 \"$TOTAL\""), "the expected shards are looped from the plan total");
  assert.ok(yml.includes("--expected-shards=\"$TOTAL\""), "triage is given the expected shard count");
});

/* ---- P19-10 (Q-2665): pr-gate requires the check's own completion verdict ---- */
test("pr-gate: the gate requires check.mjs's completion verdict line, not only the report summary", () => {
  const src = fs.readFileSync(path.join(ROOT, "ops", "pr-gate.mjs"), "utf8");
  assert.match(src, /\/\^verdict: \/m\.test\(log\)/, "pr-gate tests the check log for an anchored verdict line");
  assert.ok(src.includes("the check run produced no completion verdict"), "the missing-verdict failure is named");
  const check = fs.readFileSync(path.join(ROOT, "ops", "check.mjs"), "utf8");
  assert.match(check, /`verdict: /, "check.mjs prints the verdict line pr-gate requires");
});

/* ---- Q-3328: a partition fault stops the verification branch ---- */
test("gate-shards: the success report cannot follow a partition fault", () => {
  const src = fs.readFileSync(path.join(ROOT, "ops", "gate-shards.mjs"), "utf8");
  assert.match(src, /finish\(1\);\s*\} else \{[\s\S]*?exact partition/,
    "the exact-partition success line stands in the else of the fault branch, so finish(1)'s deferred exit cannot reach it");
  const ok = run("gate-shards.mjs", ["--verify"]);
  assert.equal(ok.status, 0, ok.out);
  assert.ok(ok.out.includes("exact partition"), `a sound partition still reports success:\n${ok.out}`);
  assert.ok(!ok.out.includes("PARTITION FAULT"), `and names no fault:\n${ok.out}`);
});

/* ---- Q-3329: an incomplete run's diagnostics survive its rejection ---- */
test("pr-gate: the captured check log is printed before an incomplete run is rejected", () => {
  const dir = fs.mkdtempSync(path.join(TMP, "pr-gate-fixture-"));
  const ops = path.join(dir, "ops");
  fs.mkdirSync(ops);
  fs.copyFileSync(path.join(ROOT, "ops", "pr-gate.mjs"), path.join(ops, "pr-gate.mjs"));
  fs.writeFileSync(path.join(ops, "check.mjs"),
    'console.log("DIAGNOSTIC-LINE-q3329: the half-finished check output");\nprocess.exit(1);\n');
  const r = spawnSync(process.execPath, [path.join(ops, "pr-gate.mjs")], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.equal(r.status, 1, `the incomplete run is still rejected:\n${out}`);
  const diag = out.indexOf("DIAGNOSTIC-LINE-q3329");
  const rejection = out.indexOf("the check run produced no completion verdict");
  assert.ok(diag !== -1, `the captured diagnostics are printed, not lost:\n${out}`);
  assert.ok(rejection !== -1 && diag < rejection, `and they are printed before the rejection:\n${out}`);
});
