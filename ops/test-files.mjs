/* The test step's shared facts: which files exist, which lane each runs in, what
 * time budget each carries, and how a list of files splits into shards of roughly
 * equal measured duration. ops/test-runner.mjs runs the files and
 * ops/gate-shards.mjs plans the split; both read the facts here, so the plan and
 * the run can never disagree about the population.
 *
 * The lanes come from test/quarantine.json (the register check.mjs has read
 * since 28 November 2026): a file registered there runs in the quarantine lane —
 * still run, still reported, never gating. The budgets come from
 * test/time-budgets.json (added 7 December 2026, the publish-streamlining
 * build): a file with an entry is spawned with its own per-case timeout and
 * killed at its own file bound, in every run the runner makes. A file with no
 * entry runs at the standing defaults below — the per-case bound is the one the
 * test step has carried since 28 November 2026, and the file bound is far
 * beyond any measured file, so an unbudgeted file's behaviour is unchanged.
 * An unreadable register budgets and quarantines nothing, and says so: the
 * runner can only ever fall back to the older, slower behaviour, never to a
 * quieter one.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";

export const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
export const DEFAULT_CASE_SECONDS = 120;
export const DEFAULT_FILE_SECONDS = 1200;

export function listTestFiles(root = ROOT) {
  return fs.readdirSync(path.join(root, "test"))
    .filter((f) => f.endsWith(".test.mjs"))
    .sort()
    .map((f) => `test/${f}`);
}

/* The quarantine register, read the way check.mjs reads it: entries whose status
 * is "quarantined" name their file. Returns the file set and the stale entries
 * (registered files that no longer exist), which the runner reports. */
export function readQuarantine(root = ROOT, all = listTestFiles(root)) {
  const out = { files: new Set(), stale: [], unreadable: null };
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(root, "test", "quarantine.json"), "utf8"));
    for (const e of reg.entries || []) if (e && e.status === "quarantined" && e.file) out.files.add(e.file);
  } catch (e) {
    out.unreadable = e.message;
    return out;
  }
  out.stale = [...out.files].filter((f) => !all.includes(f));
  return out;
}

/* The per-file time budgets. An entry with a non-positive number budgets
 * nothing (the register's own rule, written in the file). */
export function readBudgets(root = ROOT) {
  const out = { byFile: new Map(), unreadable: null };
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(root, "test", "time-budgets.json"), "utf8"));
    for (const e of reg.entries || []) {
      if (!e || !e.file) continue;
      const caseSeconds = Number(e.caseSeconds), fileSeconds = Number(e.fileSeconds);
      if (!(caseSeconds > 0) || !(fileSeconds > 0)) continue;
      out.byFile.set(e.file, { caseSeconds, fileSeconds });
    }
  } catch (e) {
    out.unreadable = e.message;
  }
  return out;
}

export function budgetFor(budgets, file) {
  const b = budgets.byFile.get(file);
  return b
    ? { caseSeconds: b.caseSeconds, fileSeconds: b.fileSeconds, source: "per-file budget, test/time-budgets.json" }
    : { caseSeconds: DEFAULT_CASE_SECONDS, fileSeconds: DEFAULT_FILE_SECONDS, source: "the standing defaults" };
}

/* Measured per-file durations (ops/test-timings.json), the weights the shard
 * split balances by. A file with no recorded duration weighs the median of the
 * durations its list does know, so a new file lands mid-pack; a wrong weight
 * makes one shard slower, never makes a file run twice or not at all. */
export function readTimings(root = ROOT, timingsPath = path.join(root, "ops", "test-timings.json")) {
  const out = { durations: new Map(), exists: false };
  try {
    const raw = JSON.parse(fs.readFileSync(timingsPath, "utf8"));
    for (const [f, s] of Object.entries(raw.durations || {})) if (Number(s) > 0) out.durations.set(f, Number(s));
    out.exists = true;
  } catch { /* no timings yet: the split falls back to file counts */ }
  return out;
}

export function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function weightFor(durations, file, fallback) {
  return durations.get(file) ?? fallback;
}

/* Split a list into n shards of roughly equal total measured duration:
 * heaviest first, each file to the least-loaded shard (the deterministic
 * longest-processing-time rule — same tree and timings, same plan, on any
 * machine). With no durations known the weights are equal and the split is a
 * plain round-robin by size order, still exact. */
export function planShards(files, durations, n) {
  const known = files.map((f) => durations.get(f)).filter((v) => v != null);
  const fallback = known.length ? median(known) : 1;
  const weighted = files
    .map((f) => ({ file: f, w: weightFor(durations, f, fallback) }))
    .sort((a, b) => b.w - a.w || (a.file < b.file ? -1 : 1));
  const shards = Array.from({ length: n }, () => ({ files: [], total: 0 }));
  for (const { file, w } of weighted) {
    let best = shards[0];
    for (const s of shards) if (s.total < best.total) best = s;
    best.files.push(file);
    best.total += w;
  }
  for (const s of shards) s.files.sort();
  return shards;
}
