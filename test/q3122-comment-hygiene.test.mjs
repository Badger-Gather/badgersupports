/* Q-3122: code comments state rules, invariants and failure behaviour (CLAUDE.md
   Rule 4). A dated owner attribution — an owner/Nicholas mention with a calendar
   date within the same comment passage, in either order — belongs in the commit
   or the decision record, never in a live source comment. This check scans the
   live non-test source files under src/ and fails on any such passage. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MONTH = String.raw`(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*`;
const DATE = String.raw`(?:\d{1,2}\s+${MONTH}\s+\d{4}|${MONTH}\s+\d{1,2},?\s+\d{4})`;
const PATTERN = new RegExp(String.raw`(?:owner|Nicholas)[\s\S]{0,60}?${DATE}|${DATE}[\s\S]{0,60}?(?:owner|Nicholas)`, "i");

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(?:js|mjs|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("Q-3122: no live source comment carries a dated owner attribution", () => {
  const offenders = [];
  for (const file of sourceFiles(path.join(ROOT, "src"))) {
    const text = fs.readFileSync(file, "utf8");
    const m = text.match(PATTERN);
    if (m) offenders.push(`${path.relative(ROOT, file)}: ${JSON.stringify(m[0].slice(0, 80))}`);
  }
  assert.deepEqual(offenders, [], `dated owner attributions remain:\n${offenders.join("\n")}`);
});
