#!/usr/bin/env node
/* Publish triage against the known-failure register (7 December 2026, the
 * publish-streamlining build, on the SPILL pattern of the same week).
 *
 *   node ops/known-failure-triage.mjs <check-log> [--register=<path>] [--today=<YYYY-MM-DD>] [--expected-shards=<n>]
 *
 * --expected-shards=<n> (Q-1460, T16-1): the publish gate joins one log per
 * shard, and each shard prints exactly one gating-lane verdict line. When the
 * caller names the expected shard count and fewer verdict lines are present,
 * a shard's log is missing from the join and the triage is INCOMPLETE — a
 * shortfall is never a clean report. Without the option, behaviour is as
 * before (a single-log triage expects nothing).
 *
 * It reads a log of the test step (ops/test-runner.mjs, as check.mjs prints
 * it) and the register at test/known-failures.json, and reports each failure
 * the step named as KNOWN (the register names it — it was proved identical
 * on a pristine tree by a recorded run, so it needs no pristine re-run) or
 * NEW (the register does not name it — it alone gets the pristine check).
 * check.mjs runs this over its own test step whenever the step fails, so the
 * classification is printed in the publish log itself; it can also be run
 * over any captured log afterwards.
 *
 * Like ops/known-failures.mjs, this report REPORTS and never blocks
 * (Nicholas's ruling, 28 November 2026): it exits 0 whatever it finds, and
 * its output is the report. The one exception is a usage error — no log
 * named, or a log that cannot be read — which exits 2, the sibling tool's
 * convention. An unreadable register is NOT an error: the tool says so
 * loudly and reads every failure as new, which is the safe direction (more
 * pristine checks, never fewer).
 *
 * What it reads in the log:
 *   - the runner's lane verdict line ("gating lane: … — FAILED: <files>"),
 *     which names the files that failed the gate. Quarantined files are
 *     never named there and are never classified here — test/quarantine.json
 *     is their register;
 *   - each failed file's verdict line (FAIL or TIMED OUT) and the
 *     "✖ failing tests:" block printed under it, whose ✖ lines are that
 *     file's failing tests. A block entry of "the whole file" is the file
 *     dying whole (a hang, a crash before any tally).
 *   Only failures in files the verdict line names are classified.
 *
 * MUST HAVE MEASURED. A log that names failed files but from which no
 * failing test can be read is reported TRIAGE INCOMPLETE, in so many words,
 * and every failure in it is treated as new. A failed file whose failing
 * tests could not be read is reported NEW at file level. Silence is the
 * failure this tool exists to prevent: a triage that read nothing must say
 * so. A green log is not incomplete: it classifies zero failures and says
 * so.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { finish } from "./finish.mjs";

const args = process.argv.slice(2);
const logPath = args.find((a) => !a.startsWith("--"));
const opt = (name, dflt) => {
  const a = args.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const registerPath = opt("register", path.join(ROOT, "test", "known-failures.json"));
const today = opt("today", new Date().toISOString().slice(0, 10));
const expectedShardsRaw = opt("expected-shards", null);
const expectedShards = expectedShardsRaw === null ? null : Number(expectedShardsRaw);

function main() {
  if (!logPath) {
    console.error("usage: node ops/known-failure-triage.mjs <check-log> [--register=<path>] [--today=<YYYY-MM-DD>]");
    return finish(2);
  }
  let raw;
  try {
    raw = fs.readFileSync(logPath, "utf8");
  } catch (e) {
    console.error(`cannot read the check log ${logPath} (${e.message})`);
    return finish(2);
  }

  let register = { entries: [] };
  try {
    register = JSON.parse(fs.readFileSync(registerPath, "utf8"));
  } catch (e) {
    console.log(`REGISTER UNREADABLE (${e.message}) — every failure below reads as NEW, so nothing is waved through on a register that could not be read.`);
  }
  const entries = (register.entries || []).filter((e) => e && e.status === "standing");
  const byKey = new Map(entries.map((e) => [`${e.file}\n${e.test}`, e]));

  const lines = raw.replace(/\x1b\[[0-9;]*m/g, "").split("\n");

  /* ---- the files the gate failed, from its own verdict line ---- */
  const failedFiles = new Set();
  let verdictLines = 0;
  for (const line of lines) {
    const t = line.trim();
    /* Only a completed verdict counts: the runner's finished line carries its
     * tally ("N of M files passed; P tests passed, F failed"). A line with the
     * prefix but no tally is a partial or unfinished verdict — it counts
     * toward nothing and its files are not classified from it. */
    if (!/^(gating lane|full gate): \d+ of \d+ files passed; \d+ tests passed, \d+ failed\b/.test(t)) continue;
    verdictLines++;
    const m = /— FAILED: (.+)$/.exec(t);
    if (m) for (const f of m[1].split(/,\s*/)) if (f.trim()) failedFiles.add(f.trim());
  }

  /* ---- the failing tests, attributed by the runner's own blocks ---- */
  const pairs = new Map(); // "file\ntest" -> { file, test }
  let currentFile = null, inBlock = false;
  for (const line of lines) {
    const t = line.trim();
    let m;
    if ((m = /^(?:FAIL|TIMED OUT) (test\/\S+) —/.exec(t))) { currentFile = m[1]; inBlock = false; continue; }
    if (/^(?:PASS|QUARANTINE) /.test(t) || /^(gating lane|quarantine lane|named files):/.test(t)) { currentFile = null; inBlock = false; continue; }
    if (t === "✖ failing tests:" && currentFile) { inBlock = true; continue; }
    if (inBlock && (m = /^✖ (.+)$/.exec(t))) {
      pairs.set(`${currentFile}\n${m[1]}`, { file: currentFile, test: m[1] });
      continue;
    }
    if (inBlock && t) inBlock = false;
  }
  const failures = [...pairs.values()].filter((p) => failedFiles.has(p.file));
  const filesWithPairs = new Set(failures.map((p) => p.file));

  /* ---- must have measured ---- */
  const incomplete = [];
  if (expectedShards !== null && (!Number.isInteger(expectedShards) || expectedShards < 0)) {
    incomplete.push(`--expected-shards=${expectedShardsRaw} is not a non-negative integer — the expected shard count could not be read, so no shard shortfall could be ruled out`);
  } else if (expectedShards !== null && verdictLines < expectedShards) {
    incomplete.push(`expected ${expectedShards} shard verdict line(s) but found ${verdictLines} gating-lane verdict line(s) — a shard log is missing from the joined log, so failures in the missing shard(s) were never classified`);
  }
  if (!verdictLines) {
    incomplete.push("no gating-lane verdict line was found — this does not look like a test-step log, and nothing in it was classified");
  } else if (failedFiles.size && !failures.length) {
    incomplete.push(`the verdict line names ${failedFiles.size} failed file(s) but no failing test could be read from the log — every failure is treated as new`);
  }
  for (const line of incomplete) console.log(`TRIAGE INCOMPLETE: ${line}.`);

  /* ---- classify ---- */
  const known = failures.filter((p) => byKey.has(`${p.file}\n${p.test}`));
  const fresh = failures.filter((p) => !byKey.has(`${p.file}\n${p.test}`));
  for (const p of known) console.log(`KNOWN ${p.file} — ${p.test}`);
  for (const p of fresh) console.log(`NEW FAILURE: ${p.file} — ${p.test}`);
  const unreadFiles = [...failedFiles].filter((f) => !filesWithPairs.has(f));
  for (const f of unreadFiles) {
    console.log(`NEW FAILURE: ${f} — no failing test names could be read for this file in the log; treat the file as new and give it the pristine check.`);
  }

  /* ---- the register's own housekeeping, printed not silent ---- */
  const seenKeys = new Set(failures.map((p) => `${p.file}\n${p.test}`));
  const notSeen = entries.filter((e) => !seenKeys.has(`${e.file}\n${e.test}`));
  const notSeenQuiet = notSeen.filter((e) => !failedFiles.has(e.file));
  const notSeenInFailedFile = notSeen.filter((e) => failedFiles.has(e.file));
  for (const e of notSeenInFailedFile) {
    console.log(`NOT SEEN: ${e.file} — ${e.test} (the file failed, this registered test did not — read the file's failures above on their own lines)`);
  }
  if (notSeenQuiet.length) {
    const files = [...new Set(notSeenQuiet.map((e) => e.file))];
    console.log(`NOT SEEN: ${notSeenQuiet.length} register entr${notSeenQuiet.length === 1 ? "y" : "ies"} in ${files.length} file(s) did not fail this run (${files.join(", ")}) — an entry that stays unseen is removed at its review, in its own commit.`);
  }
  const reviewDue = entries.filter((e) => e.reviewBy && e.reviewBy < today);
  for (const e of reviewDue) {
    console.log(`REVIEW DUE [${e.reviewBy}]: ${e.file} — ${e.test}`);
  }

  console.log(`known-failure triage: ${failures.length} failing test(s) read in ${filesWithPairs.size} file(s), ${known.length} known, ${fresh.length + unreadFiles.length} new${incomplete.length ? ", TRIAGE INCOMPLETE (see above)" : ""} — reported only; this report never fails the publish`);
  return finish(0);
}

main();
