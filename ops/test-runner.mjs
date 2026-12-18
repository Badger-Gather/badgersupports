#!/usr/bin/env node
/* The test step, one file per spawn (7 December 2026, the publish-streamlining
 * build, on the SPILL pattern of the same week).
 *
 *   node ops/test-runner.mjs [--shard=<i>/<n>] [--lane=gating|quarantine]
 *                            [--no-media] [--timings=<path>] [--write-timings]
 *                            [--summary=<path>] [test/<file> …]
 *
 * Until this build, check.mjs ran every test file in ONE spawn of node --test.
 * That shape had three costs, each measured in the publish records: a failure
 * named the test but never its file, so proving a failure pre-existing meant
 * re-running files on a pristine tree by hand; a file that hung parked the
 * whole serial run behind the step's single 45-minute kill; and no per-file
 * durations existed, so the gate could not be split. This runner keeps the
 * step's semantics exactly — the same files, the same order, serial, the same
 * per-case timeout (test/time-budgets.json may lower it per file), the same
 * environment (LOCAL_DB=pglite, NO_MEDIA on request), the quarantine lane
 * reported and never gating — and changes only the shape:
 *
 *   - each file runs in its own spawn, so every verdict names its file, every
 *     failing test is printed under its file, and each file's duration is
 *     measured (the weights ops/gate-shards.mjs splits by);
 *   - a file is killed at its own file bound (test/time-budgets.json, else the
 *     standing default in ops/test-files.mjs) and reported TIMED OUT with the
 *     bound named, instead of parking the run;
 *   - --shard=<i>/<n> runs part i of the gating lane's duration-balanced
 *     partition (ops/gate-shards.mjs plans the same split), so the gate can
 *     run in parallel in CI while the set is assembled and reviewed;
 *   - --summary=<path> writes the run's per-file results as JSON, which
 *     check.mjs reads for its gate line; --write-timings folds the measured
 *     durations into the timings file, in its own commit, never mid-publish.
 *
 * A file named on the command line asks for its own verdict: the quarantine
 * lane does not apply to it (the register's standing rule), its budget does.
 * The exit code is the gating lane's: 1 when a gating file failed or timed
 * out, else 0. Quarantine results never move it.
 */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { finish } from "./finish.mjs";
import {
  ROOT, listTestFiles, readQuarantine, readBudgets, budgetFor, readTimings, planShards,
} from "./test-files.mjs";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const named = args.filter((a) => !a.startsWith("--"));
const shardArg = opt("shard", null);
/* An invalid shard selector fails closed (Q-1460, T13-26): --shard=4/3 and
 * NaN selectors used to plan zero files and report success. The selector must
 * be <i>/<n> with integers, n >= 1 and 1 <= i <= n; anything else is a usage
 * error, named, exit 2 — before any planning or running happens. */
if (shardArg !== null) {
  const m = /^(\d+)\/(\d+)$/.exec(shardArg);
  const i = m ? Number(m[1]) : NaN, n = m ? Number(m[2]) : NaN;
  if (!m || !(n >= 1) || !(i >= 1) || i > n) {
    console.error(`test-runner: invalid --shard selector "${shardArg}" — expected <i>/<n> with integers, n >= 1 and 1 <= i <= n`);
    finish(2);
    await new Promise(() => {}); /* finish() exits once the streams drain; park here so nothing plans or runs first */
  }
}
const laneArg = opt("lane", null);
const summaryPath = opt("summary", null);
const timingsPath = opt("timings", path.join(ROOT, "ops", "test-timings.json"));
const writeTimings = args.includes("--write-timings");
const noMedia = args.includes("--no-media") || process.env.NO_MEDIA === "1";

const say = (line) => console.log(line);
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const boundWords = (s) => (s === 1 ? "1 second" : `${s} seconds`);

/* The counts and names are read exactly the way check.mjs has always read them
 * (the spec reporter's ℹ tallies; TAP's # tallies off a terminal), so the
 * runner's totals are the old step's totals. */
const num = (out, k) => Number((out.match(new RegExp(`^(?:ℹ|#) ${k} (\\d+)`, "m")) || [])[1] || 0);
const failedNames = (out) => [...out.matchAll(/^(?:✖ (.+?) \(\d|\s*not ok \d+ - (.+)$)/gm)]
  .map((m) => m[1] || m[2]).filter((v, i, a) => a.indexOf(v) === i && v !== "failing tests:");

/* One file, bounded twice the way ops/suites.mjs bounds a suite: SIGTERM at
 * the bound, SIGKILL five seconds later, so a wedged file cannot hold the run
 * past its bound plus a breath. Output is capped; a file that floods is cut
 * with a note rather than taking the log with it. */
const MAX_OUT = 64 * 1024 * 1024;
function runFile(file, budget, env) {
  return new Promise((ok) => {
    const started = Date.now();
    const child = spawn(process.execPath,
      ["--test", `--test-timeout=${budget.caseSeconds * 1000}`, "--test-concurrency=1", file],
      { cwd: ROOT, env });
    let out = "", capped = false, killedAt = null, settled = false;
    const settle = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(termTimer); clearTimeout(killTimer);
      if (capped) out += "\n(output capped at 64 MB)\n";
      ok({ status, out, ms: Date.now() - started, killedAt });
    };
    const termTimer = setTimeout(() => {
      killedAt = budget.fileSeconds;
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
    }, budget.fileSeconds * 1000);
    const killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } },
      budget.fileSeconds * 1000 + 5000);
    child.stdout.on("data", (d) => { if (out.length < MAX_OUT) out += d; else capped = true; });
    child.stderr.on("data", (d) => { if (out.length < MAX_OUT) out += d; else capped = true; });
    child.on("error", (e) => { out += `\n${file} did not start: ${e.message}\n`; settle(null); });
    child.on("close", (status) => settle(status));
  });
}

function report(file, lane, r, budget) {
  const pass = num(r.out, "pass"), fail = num(r.out, "fail"), skipped = num(r.out, "skipped");
  let names = failedNames(r.out);
  const wholeFile = r.killedAt != null || ((fail > 0 || r.status !== 0) && names.length === 0) ||
    (names.length === 1 && names[0] === file);
  if (wholeFile && r.status !== 0) names = [];
  const tally = `${pass} passed${fail ? `, ${fail} failed` : ""}${skipped ? `, ${skipped} skipped` : ""}`;
  const prefix = lane === "quarantine" ? "QUARANTINE " : "";
  let verdict;
  if (r.killedAt != null) verdict = "timeout";
  else if (r.status === 0 && fail === 0) verdict = "pass";
  else verdict = "fail";
  if (verdict === "timeout") {
    say(`${prefix}TIMED OUT ${file} — killed at ${boundWords(r.killedAt)} (${budget.source}); ${tally} before the kill (${seconds(r.ms)})`);
  } else if (verdict === "pass") {
    say(`${prefix}PASS ${file} — ${tally} (${seconds(r.ms)})`);
  } else if (fail === 0 && pass === 0) {
    say(`${prefix}FAIL ${file} — the file produced no tally (exit ${r.status}) (${seconds(r.ms)})`);
  } else {
    say(`${prefix}FAIL ${file} — ${tally} (${seconds(r.ms)})`);
  }
  if (verdict !== "pass") {
    say("  ✖ failing tests:");
    if (wholeFile) say("  ✖ the whole file");
    for (const n of names) say(`  ✖ ${n}`);
    if (fail === 0 && pass === 0) {
      const tail = r.out.replace(/\s+$/, "").split("\n").slice(-8);
      say("  the file's last lines:");
      for (const l of tail) say(`    ${l}`);
    }
  }
  return { file, lane, verdict, ms: r.ms, pass, fail, skipped, failing: wholeFile ? ["the whole file"] : names };
}

const all = listTestFiles();
const quarantine = readQuarantine(ROOT, all);
if (quarantine.unreadable) {
  say(`quarantine register unreadable (${quarantine.unreadable}) — no files quarantined this run`);
}
const budgets = readBudgets(ROOT);
if (budgets.unreadable && fs.existsSync(path.join(ROOT, "test", "time-budgets.json"))) {
  say(`time-budgets register unreadable (${budgets.unreadable}) — no per-file budgets this run`);
}
const gatingAll = all.filter((f) => !quarantine.files.has(f));
const quarantineAll = all.filter((f) => quarantine.files.has(f));

let gating = gatingAll, lane = laneArg || "all", shardNote = null;
if (named.length) {
  gating = named;
  lane = "named";
} else if (laneArg === "quarantine") {
  gating = [];
} else if (shardArg) {
  const [i, n] = shardArg.split("/").map(Number);
  const { durations } = readTimings(ROOT, timingsPath);
  const shards = planShards(gatingAll, durations, n);
  gating = shards[i - 1] ? shards[i - 1].files : [];
  shardNote = `shard ${i} of ${n} — ${gating.length} of ${gatingAll.length} gating files (a partial run; the quarantine lane is its own run)`;
}
const quarantineRun = named.length || laneArg === "gating" || shardArg ? [] : quarantineAll;

const budgeted = [...gating, ...quarantineRun].filter((f) => budgets.byFile.has(f));
if (budgeted.length) say(`test-runner: per-file budgets from test/time-budgets.json apply to: ${budgeted.join(", ")}`);
if (shardNote) say(`test-runner: ${shardNote}`);

const env = { ...process.env, LOCAL_DB: process.env.LOCAL_DB || "pglite", ...(noMedia ? { NO_MEDIA: "1" } : {}) };
const results = [];
for (const file of gating) results.push(report(file, "gating", await runFile(file, budgetFor(budgets, file), env), budgetFor(budgets, file)));
for (const file of quarantineRun) results.push(report(file, "quarantine", await runFile(file, budgetFor(budgets, file), env), budgetFor(budgets, file)));
for (const f of quarantine.stale) {
  say(`QUARANTINE  ${f} — registered but not found in test/ (a stale register entry; reported, not gating)`);
}

const laneSummary = (laneName, rs, label) => {
  const files = rs.length;
  const bad = rs.filter((r) => r.verdict !== "pass");
  const pass = rs.reduce((a, r) => a + r.pass, 0);
  const fail = rs.reduce((a, r) => a + r.fail, 0);
  const skipped = rs.reduce((a, r) => a + r.skipped, 0);
  let line = `${label}: ${files - bad.length} of ${files} files passed; ${pass} tests passed, ${fail} failed${skipped ? `, ${skipped} skipped` : ""}`;
  if (laneName === "quarantine") line += " — reported, not gating";
  if (bad.length) line += laneName === "quarantine"
    ? ` — FAILED (quarantined): ${bad.map((r) => r.file).join(", ")}`
    : ` — FAILED: ${bad.map((r) => r.file).join(", ")}`;
  say(line);
  return bad;
};
const gatingBad = laneSummary("gating", results.filter((r) => r.lane === "gating"), named.length ? "named files" : "gating lane");
if (quarantineRun.length) laneSummary("quarantine", results.filter((r) => r.lane === "quarantine"), "quarantine lane");

if (summaryPath) {
  const pack = (rs) => ({
    files: rs,
    pass: rs.reduce((a, r) => a + r.pass, 0),
    fail: rs.reduce((a, r) => a + r.fail, 0),
    skipped: rs.reduce((a, r) => a + r.skipped, 0),
    failedFiles: rs.filter((r) => r.verdict !== "pass").map((r) => r.file),
  });
  fs.writeFileSync(summaryPath, JSON.stringify({
    version: 1,
    gating: pack(results.filter((r) => r.lane === "gating")),
    quarantine: pack(results.filter((r) => r.lane === "quarantine")),
  }, null, 1) + "\n");
}
if (writeTimings) {
  const { durations } = readTimings(ROOT, timingsPath);
  for (const r of results) durations.set(r.file, Math.round(r.ms / 100) / 10);
  const sorted = Object.fromEntries([...durations.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(timingsPath, JSON.stringify({
    about: "Measured per-file durations of the test step (seconds, one run on the publisher's machine, 7 December 2026, under load — the weights ops/gate-shards.mjs balances shards by, not a benchmark). Refreshed by node ops/test-runner.mjs --write-timings after a full run, in its own commit; a file with no entry weighs the median of the files that have one.",
    durations: sorted,
  }) + "\n");
  say(`test-runner: timings written to ${path.relative(ROOT, timingsPath)} (${results.length} file(s) measured this run)`);
}

finish(gatingBad.length ? 1 : 0);
