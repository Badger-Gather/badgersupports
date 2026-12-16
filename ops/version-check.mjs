/* The version currency check (versioning convention, adopted 28 Nov 2026): package.json's
 * version and the newest versioned heading in docs/VERSION-HISTORY.md must agree.
 *
 * The version lives in package.json; the history's newest ## [X.Y.Z] heading is the same fact
 * in the record a person reads. A publish that bumps one and not the other fails the site's
 * checks (ops/check.mjs) instead of drifting. Read-only: this never writes either file.
 */

import fs from "node:fs";
import path from "node:path";

/* The version in the first ## [X.Y.Z] heading of the history, or null when it carries none.
 * The history stands newest first, so the first versioned heading is the newest. */
export function newestHistoryVersion(markdown) {
  const m = String(markdown).match(/^## \[(\d+\.\d+\.\d+)\]/m);
  return m ? m[1] : null;
}

/* Problems, as sentences; an empty list is a pass. */
export function versionProblems(root) {
  const problems = [];
  let version = null;
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version || null;
    if (!version) problems.push("package.json carries no version");
  } catch (e) {
    problems.push(`package.json could not be read: ${e.message}`);
  }
  let heading = null;
  try {
    heading = newestHistoryVersion(fs.readFileSync(path.join(root, "docs", "VERSION-HISTORY.md"), "utf8"));
    if (!heading) problems.push("docs/VERSION-HISTORY.md carries no versioned heading (## [X.Y.Z])");
  } catch (e) {
    problems.push(`docs/VERSION-HISTORY.md could not be read: ${e.message}`);
  }
  if (version && heading && version !== heading) {
    problems.push(`package.json says ${version}; the newest version heading in docs/VERSION-HISTORY.md says ${heading} — bump both in the same commit`);
  }
  return problems;
}
