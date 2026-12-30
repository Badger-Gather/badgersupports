/* Q-1495 (PR #16, T16-2): the version-history bullet accounting in
   .version-history/version_history.py layout() must include a wrapped bullet's
   continuation lines. Before the fix, layout() recorded only the line a bullet
   starts on, so an edit touching only continuation text was invisible to the
   incremental check that compares the old and new layout() output. These cases
   drive the real layout() through python3, the same interpreter ops/check.mjs
   uses for the history review. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PROGRAM = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("vh", ".version-history/version_history.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
notes = m.layout(sys.stdin.read())
out = sorted([cat, text, period] for (cat, text), periods in notes.items() for period in periods)
print(json.dumps(out))
`;

function layout(markdown) {
  const r = spawnSync("python3", ["-c", PROGRAM], { cwd: ROOT, input: markdown, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || "layout() run failed");
  return JSON.parse(r.stdout);
}

const WRAPPED = `## Unreleased

### Added

- A wrapped bullet whose second half
  carries the continuation text.
`;

test("a wrapped bullet is accounted with its continuation lines folded in", () => {
  assert.deepEqual(layout(WRAPPED), [
    ["Added", "A wrapped bullet whose second half carries the continuation text.", "Unreleased"],
  ]);
});

test("an edit touching only a continuation line changes the accounting", () => {
  const edited = WRAPPED.replace("carries the continuation text.", "was rewritten entirely here.");
  assert.notDeepEqual(layout(edited), layout(WRAPPED));
  assert.deepEqual(layout(edited), [
    ["Added", "A wrapped bullet whose second half was rewritten entirely here.", "Unreleased"],
  ]);
});

test("an unindented (lazy) continuation line is part of its bullet too", () => {
  assert.deepEqual(layout(WRAPPED.replace("  carries", "carries")), layout(WRAPPED));
});

test("prose outside a bullet is not folded into one", () => {
  const md = `## Unreleased

A period introduction paragraph.

### Added

- A single-line bullet.

A paragraph after a blank line is not part of the bullet.
`;
  assert.deepEqual(layout(md), [["Added", "A single-line bullet.", "Unreleased"]]);
});

test("single-line bullets keep their exact previous accounting", () => {
  const md = `## Unreleased

### Fixed

- One line only.
* A star bullet on one line.
`;
  assert.deepEqual(layout(md), [
    ["Fixed", "A star bullet on one line.", "Unreleased"],
    ["Fixed", "One line only.", "Unreleased"],
  ]);
});

/* ---- P19-40 (Q-2669): every relative source link in the history resolves ---- */
test("version history: every relative link target exists in the tree", async () => {
  const fs = await import("node:fs");
  const text = fs.readFileSync(path.join(ROOT, "docs", "VERSION-HISTORY.md"), "utf8");
  const missing = [];
  for (const m of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:)/.test(target)) continue;
    if (!fs.existsSync(path.resolve(ROOT, "docs", target))) missing.push(target);
  }
  assert.deepEqual(missing, [], `broken source links: ${missing.join(", ")}`);
});
