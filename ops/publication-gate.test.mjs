/* publication-gate mechanics tests — Control 8 (internal material in shipped
 * data files) exercised against synthetic artifacts in a scratch directory.
 * No repo tree, no browser, no database. Run: node ops/publication-gate.test.mjs
 * (exit 0 = all pass).
 *
 * The invariant under test: the gate reads what an allowlisted data file
 * SAYS, not only what it is. Each marker class planted in a shipped data
 * file is a problem; a clean data file — including one carrying a bare
 * finding-shaped token as member content — is none. */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import url from "node:url";
import { publicationGateProblems } from "./publication-gate.mjs";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`); }
};

async function artifactWith(rel, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-pubgate-test-"));
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  return publicationGateProblems(dir, { root: ROOT });
}

const CLEAN = JSON.stringify({ groups: [{ id: "music", label: "Music", file: "courses-data/music-data.json" }] });

const clean = await artifactWith("search-index.json", CLEAN);
check("a clean shipped data file draws no problems", clean.length === 0, clean.join(" | "));

const noted = await artifactWith("search-index.json", JSON.stringify({ _note: "regenerate after the records pass", groups: [] }));
check("a documentation key (_note) in shipped JSON is a problem", noted.some((p) => p.includes("internal-material") && p.includes("documentation key")), noted.join(" | "));

const docref = await artifactWith("search-index.json", JSON.stringify({ text: "Maintained from WORK.md each week." }));
check("a reference to an internal working document is a problem", docref.some((p) => p.includes("internal working document")), docref.join(" | "));

const machine = await artifactWith("search-index.json", JSON.stringify({ text: "Exported from ~/workspace/records/ this morning." }));
check("a path on the build machine is a problem", machine.some((p) => p.includes("path on the machine")), machine.join(" | "));

const prose = await artifactWith("search-index.json", JSON.stringify({ text: "RECORD CORRECTION (Tier 0, F-24): the earlier text was wrong." }));
check("a review record's prose and finding identifier are problems", prose.some((p) => p.includes("correction prose")) && prose.some((p) => p.includes("finding identifier")), prose.join(" | "));

const bare = await artifactWith("search-index.json", JSON.stringify({ items: [{ name: "Form F-1 (intake)" }] }));
check("a bare finding-shaped token in member content is not a problem", !bare.some((p) => p.includes("internal-material")), bare.join(" | "));

console.log(`publication-gate.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
