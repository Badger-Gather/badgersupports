#!/usr/bin/env node
/* The contributor gate: the one check in this estate that is allowed to fail.
 *
 * The owner's ruling (28 November 2026, 23:50) is that the check suite REPORTS
 * and never blocks — ops/known-failures.mjs therefore always exits 0, and
 * .github/workflows/checks.yml embodies that for the owner's own work. The
 * contributor model (adopted 6 December 2026; docs/DECISIONS.md, decision D-2)
 * adds one exception, for contributor pull requests only: a contributor's pull
 * request merges only when its check report names no NEW failure against
 * .github/known-failures.json.
 *
 * This wrapper is that exception, and nothing else. It runs the same
 * away-from-the-laptop check the Checks workflow runs (ops/check.mjs
 * --no-media), reads the result with the estate's own known-failures report,
 * and exits 1 when:
 *   - the report names a new failure (a "NEW FAILURE:" line — the report
 *     itself emits one for a run that exited non-zero naming no failure: a run
 *     with no verdict did not pass), or
 *   - the check run itself never reached its own completion verdict
 *     (the "verdict: …" line check.mjs prints at the end of a completed run), or
 *   - the report did not run to its summary line, or the check run could not
 *     be started at all. A gate that cannot produce its verdict fails closed;
 *     it never waves a pull request through on silence.
 * It changes nothing about checks.yml, the publisher's gate, or any landing of
 * the owner's own work: it runs only in .github/workflows/pr-gate.yml, on pull
 * requests. The branch ruleset the owner applies on main is what makes its
 * result a merge requirement for contributors, with the owner as a bypass
 * actor, so his own route never waits on it.
 *
 *   node ops/pr-gate.mjs    # exit 0: no new failures. exit 1: as above.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const MAX = 64 * 1024 * 1024; /* a full check log runs to megabytes; the default buffer would truncate it */

/* Output goes through fs.writeSync, never the buffered stream: process.exit()
 * discards whatever a pipe has not yet taken, and this gate's output is its
 * verdict — a truncated report reads as a shorter, greener one. */
const writeOut = (text) => {
  const buf = Buffer.from(text, "utf8");
  let off = 0;
  while (off < buf.length) off += fs.writeSync(1, buf, off, buf.length - off);
};

const fail = (why) => {
  writeOut(`contributor gate: ${why} — a contributor pull request does not merge on a red report (D-2).\n`);
  process.exit(1);
};

const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pr-gate-")), "check.log");
const run = spawnSync("node", [path.join(HERE, "check.mjs"), "--no-media"], { cwd: ROOT, encoding: "utf8", maxBuffer: MAX });
if (run.error) fail(`the check run could not start (${run.error.message})`);
const log = (run.stdout || "") + (run.stderr || "");
/* The captured diagnostics are printed and written BEFORE any rejection based on
 * them (Q-3329): fail() exits at once, so a killed or verdict-less run used to take
 * its whole check log with it and the incomplete run could not be diagnosed. */
writeOut(log);
fs.writeFileSync(logPath, log);/* A killed check run fails closed (Q-1460, T13-M6): run.status is null on a
 * signal, which used to map to checkExit 1 and could still report green when
 * the partial log named one already-known failure and no NEW FAILURE line. */
if (run.signal) fail(`the check run was killed (${run.signal}) — a run cut short produced no verdict`);
/* The check's own completion verdict is required as well as the report's
 * summary (P19-10): a check run that stops before printing its "verdict: …"
 * line never completed, however the partial log reads to the report. */
if (!/^verdict: /m.test(log)) fail("the check run produced no completion verdict");
const checkExit = run.status === null ? 1 : run.status;

const report = spawnSync("node", [path.join(HERE, "known-failures.mjs"), logPath, `--check-exit=${checkExit}`], { cwd: ROOT, encoding: "utf8", maxBuffer: MAX });
const out = (report.stdout || "") + (report.stderr || "");
writeOut(out);
if (report.error) fail(`the known-failures report could not start (${report.error.message})`);
if (report.status !== 0) fail(`the known-failures report itself failed (exit ${report.status})`);
/* The summary must be the report's own anchored summary line, as the last
 * non-empty line (Q-1460, DS-30): a log line merely containing the words
 * "known-failures report:" anywhere no longer counts as a verdict. */
const outLines = out.split("\n").filter((l) => l.trim().length);
const summaryLine = outLines.length ? outLines[outLines.length - 1] : "";
if (!/^known-failures report: \d+ failure\(s\) named, /.test(summaryLine)) fail("the known-failures report produced no verdict");

const fresh = out.split("\n").filter((l) => l.includes("NEW FAILURE:"));
if (fresh.length) fail(`${fresh.length} new failure(s) named`);
console.log("contributor gate: no new failures — the report is green.");
