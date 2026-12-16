/* Instruction drift — the operator instructions must not fall behind the machinery.
 *
 * The rule (contributor model, adopted 6 December 2026; docs/DECISIONS.md): each
 * repository carries operator instructions ("Running this site" in README.md, with
 * AGENTS.md, CLAUDE.md and CONTRIBUTING.md) for a future operator who is not the
 * owner. A change that alters how the site is run, published, checked or handed
 * over updates the instructions in the same branch (the close-out rule in
 * AGENTS.md). This check is the backstop: it compares the last commit that touched
 * the instruction files with the commits that touched the publishing and checking
 * machinery (netlify.toml, ops/, .github/) since, and warns once three
 * or more machinery commits have landed without an instruction update:
 *
 *   operator instructions may be stale: publishing machinery changed in N commits
 *   since the instructions were last updated — <subjects>
 *
 * If the instructions and the machinery disagree, the machinery wins for that
 * day's work and the disagreement is itself the finding. A handover does not count
 * as complete while this warning stands.
 *
 * The measure needs history: in a shallow checkout (the CI workflows clone one
 * commit deep) or outside a git repository it reports that it did not measure,
 * and finds nothing.
 *
 * REPORT-ONLY (owner ruling, 28 November 2026, 23:50): checks report, they never
 * block. Run directly (node ops/instruction-drift.mjs) it prints its findings and
 * exits 0; the check gate imports instructionDrift() and reports the same way.
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import url from "node:url";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const INSTRUCTIONS = ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md"];
const MACHINERY = ["netlify.toml", "ops", ".github"];
const THRESHOLD = 3;

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function instructionDrift(root = ROOT) {
  const shallow = git(root, ["rev-parse", "--is-shallow-repository"]);
  if (shallow !== "false") {
    return { findings: [], note: "not measured here (no full git history in this checkout)" };
  }
  const last = git(root, ["log", "-1", "--format=%H", "--", ...INSTRUCTIONS]);
  if (!last) return { findings: [], note: "no commit has touched the instruction files" };
  const subjects = git(root, ["log", "--format=%s", `${last}..HEAD`, "--", ...MACHINERY]);
  if (subjects === null) return { findings: [], note: "not measured here (git history unavailable)" };
  const commits = subjects ? subjects.split("\n").filter(Boolean) : [];
  const findings = commits.length >= THRESHOLD
    ? [`operator instructions may be stale: publishing machinery changed in ${commits.length} commits since the instructions were last updated — ${commits.join("; ")}`]
    : [];
  return { findings, note: `${commits.length} machinery commit(s) since the instructions were last updated` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
  const { findings, note } = instructionDrift();
  for (const p of findings) console.log(`REPORT [instructions] ${p}`);
  console.log(`instruction drift: ${findings.length} warning(s) reported (${note}); the run continues`);
  /* Report-only: exit 0 whatever was found (ruling, 28 November 2026, 23:50). */
}
