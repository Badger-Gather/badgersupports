/* ARTIFACT CENSUS — what shipped code actually fetches, proven from the
 * assembled output.
 *
 * The rule this carries: a claim that a published file is required, or that
 * an excluded file is safe to exclude, is proven by a census of the
 * assembled artifact — never accepted on assertion. On the Gather site the
 * claim "the hosting configuration must publish" stood until a census of
 * the published tree showed no shipped file fetches it, while the one
 * configuration file shipped code does fetch was the one that had to stay.
 * This script is that census for this site's output.
 *
 *   node ops/artifact-census.mjs [output-dir]     (default: dist)
 *
 * It enumerates every literal fetch target in the shipped browser files and
 * classifies each one: a function route, an external address, a published
 * file that exists, a target constructed at runtime (a literal prefix with
 * an interpolated tail — reported, not judged), or UNRESOLVED — a literal
 * target that is none of those, which is a broken dependency claim and
 * fails the run. It then lists the shipped data files and which of them any
 * shipped file names: a data file nothing names is not thereby condemned
 * (a page may fetch it by a constructed name), but the release decision
 * that keeps it should know it is keeping it on construction, not on a
 * literal reference.
 *
 * Run it over a candidate's built output before the publication decision,
 * and keep its output with the release record. */

import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] || "dist");
if (!fs.existsSync(dir)) {
  console.error(`artifact-census: no such directory: ${dir} — build first (node ops/build.mjs)`);
  process.exit(2);
}

const files = [];
(function walk(d) {
  for (const name of fs.readdirSync(d)) {
    const p = path.join(d, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else files.push(path.relative(dir, p).split(path.sep).join("/"));
  }
})(dir);
const fileSet = new Set(files);

const browserFiles = files.filter((f) => /\.(js|mjs|html)$/i.test(f));
const targets = new Map(); // target -> Set of files naming it
for (const rel of browserFiles) {
  const s = fs.readFileSync(path.join(dir, rel), "utf8");
  for (const m of s.matchAll(/fetch\(\s*['"`]([^'"`]+)['"`]/g)) {
    const t = m[1];
    if (!targets.has(t)) targets.set(t, new Set());
    targets.get(t).add(rel);
  }
}

const classes = { function: [], external: [], published: [], constructed: [], unresolved: [] };
for (const [t, from] of targets) {
  const entry = `${t}  (from ${[...from].slice(0, 3).join(", ")}${from.size > 3 ? `, +${from.size - 3} more` : ""})`;
  if (t.includes("${")) classes.constructed.push(entry);
  else if (t.startsWith("/.netlify/functions/") || t === "/api" || t.startsWith("/api/") || t.startsWith("/api?")) classes.function.push(entry);
  else if (/^(?:https?:)?\/\//i.test(t)) classes.external.push(entry);
  else {
    const rel = t.replace(/^\.\//, "").replace(/^\//, "").split(/[?#]/)[0];
    if (fileSet.has(rel) || fileSet.has(rel.replace(/\/?$/, "/index.html")) || fileSet.has(rel + ".json")) classes.published.push(entry);
    else classes.unresolved.push(entry);
  }
}

const allText = browserFiles.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
const dataFiles = files.filter((f) => /\.json$/i.test(f));
const named = [], unnamed = [];
for (const f of dataFiles) (allText.includes(path.basename(f)) ? named : unnamed).push(f);

console.log(`artifact-census: ${files.length} published files, ${targets.size} literal fetch targets in ${browserFiles.length} browser files`);
for (const [name, list] of Object.entries(classes)) {
  console.log(`  ${name}: ${list.length}`);
  for (const e of list) console.log(`    ${e}`);
}
console.log(`  data files named by shipped code: ${named.length}${named.length ? ` (${named.join(", ")})` : ""}`);
console.log(`  data files named by no shipped file: ${unnamed.length}${unnamed.length ? ` (${unnamed.join(", ")})` : ""} — kept on constructed-name fetches, not literal references; the release decision should know which`);
if (classes.unresolved.length) {
  console.error(`artifact-census: ${classes.unresolved.length} literal fetch target(s) resolve to nothing published and no function route — a dependency claim fails`);
  process.exit(1);
}
console.log("artifact-census: every literal fetch target resolves");
