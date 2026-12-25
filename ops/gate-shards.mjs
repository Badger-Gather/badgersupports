#!/usr/bin/env node
/* The publish gate's shard plan (7 December 2026, the publish-streamlining
 * build, on the SPILL pattern of the same week).
 *
 *   node ops/gate-shards.mjs [--matrix] [--list] [--verify] [--timings=<path>]
 *
 * The plan splits the test step's gating lane into TEST_SHARDS shards of
 * roughly equal measured duration (ops/test-files.mjs holds the rule; the
 * weights are ops/test-timings.json, refreshed by the runner's --write-timings
 * after a full run). .github/workflows/publish-gate.yml asks for --matrix and
 * runs one job per shard (node ops/test-runner.mjs --shard=<i>/<n>, which
 * plans the same split from the same facts, so the jobs and the plan cannot
 * disagree). --verify proves the partition is exact: every gating file in
 * exactly one shard, none in two, the quarantine lane never sharded (it is
 * its own job). The quarantine register and the budgets are the runner's
 * facts, read from the same module — there is one enumeration, here and in
 * the runner.
 *
 * The shard count lives here and nowhere else. Three shards: the measured
 * gating lane (7 December 2026, the publisher's machine under load) totals
 * about 708 seconds of file duration; three duration-balanced shards put
 * each job near 236 seconds of test time, and a fourth would bill another
 * job's setup to save time the run does not wait for. The count is revisited
 * when the timings move, in the open, in this file.
 */

import path from "node:path";
import { finish } from "./finish.mjs";
import { ROOT, listTestFiles, readQuarantine, readTimings, planShards, weightFor, median } from "./test-files.mjs";

export const TEST_SHARDS = 3;

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const a = args.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const timingsPath = opt("timings", path.join(ROOT, "ops", "test-timings.json"));

const all = listTestFiles();
const quarantine = readQuarantine(ROOT, all);
const gating = all.filter((f) => !quarantine.files.has(f));
const { durations } = readTimings(ROOT, timingsPath);
const shards = planShards(gating, durations, TEST_SHARDS);

if (args.includes("--matrix")) {
  console.log(JSON.stringify({ test: shards.map((_, i) => i + 1), total: TEST_SHARDS }));
  finish(0);
} else if (args.includes("--verify")) {
  const seen = new Map();
  const problems = [];
  shards.forEach((s, i) => {
    for (const f of s.files) {
      if (seen.has(f)) problems.push(`${f} is in shards ${seen.get(f)} and ${i + 1}`);
      seen.set(f, i + 1);
    }
  });
  for (const f of gating) if (!seen.has(f)) problems.push(`${f} is in no shard`);
  for (const f of seen.keys()) if (!gating.includes(f)) problems.push(`${f} is sharded but not a gating file`);
  if (problems.length) {
    for (const p of problems) console.log(`PARTITION FAULT: ${p}`);
    console.log(`gate-shards: the partition is NOT exact — ${problems.length} fault(s) over ${gating.length} gating files`);
    finish(1);
  } else {
    /* The success report stands in the else (Q-3328): finish() only sets the exit code
       and defers the exit until the streams drain, so code after the fault branch still
       ran — a fault run printed this success line too and finish(0) raced finish(1). */
    const totals = shards.map((s) => Math.round(s.total));
    console.log(`gate-shards: exact partition — ${gating.length} gating files in ${TEST_SHARDS} shards (${shards.map((s) => s.files.length).join(" / ")} files, about ${totals.join(" / ")} seconds of measured duration), ${quarantine.files.size} quarantined file(s) in their own lane`);
    finish(0);
  }
} else {
  const known = gating.map((f) => durations.get(f)).filter((v) => v != null);
  const fallback = known.length ? median(known) : 1;
  console.log(`test step: ${all.length} files — ${gating.length} gating, ${quarantine.files.size} quarantined (their own lane)`);
  shards.forEach((s, i) => {
    console.log(`shard ${i + 1} of ${TEST_SHARDS}: ${s.files.length} files, about ${Math.round(s.total)} seconds of measured duration`);
    for (const f of s.files) console.log(`  ${f} (${weightFor(durations, f, fallback)}s)`);
  });
  finish(0);
}
