/* The accessibility gate (ops/a11y.mjs) launches Chromium on every check run,
   including the default run the pull-request workflows make. A workflow that
   runs the check must therefore install the Playwright Chromium browser
   first: `npm install --ignore-scripts` installs the playwright package but
   no browser, so without the install step the gate cannot execute in CI and
   its failures (or its absence) are invisible to the merge decision. This
   test pins that invariant for every workflow that runs the check. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const INSTALL = "playwright install";
const CHROMIUM = "chromium";

/* Each workflow that runs the check, and the text of the step that runs it:
   the browser install must appear earlier in the file than that step. */
const CASES = [
  { file: ".github/workflows/pr-gate.yml", runStep: "node ops/pr-gate.mjs" },
  { file: ".github/workflows/checks.yml", runStep: "node ops/check.mjs" },
  { file: ".github/workflows/nightly.yml", runStep: "node ops/check.mjs" },
];

test("the accessibility gate launches Chromium, so CI must install it", () => {
  assert.match(read("ops/a11y.mjs"), /chromium\.launch\(\)/,
    "ops/a11y.mjs no longer launches Chromium; this test's premise is gone and the CI steps should be revisited");
});

for (const { file, runStep } of CASES) {
  test(`${file} installs the Playwright Chromium browser before running the check`, () => {
    const yml = read(file);
    const installAt = yml.indexOf(INSTALL);
    assert.ok(installAt !== -1, `${file} has no Playwright install step; the accessibility gate cannot run there`);
    const installLine = yml.slice(installAt, yml.indexOf("\n", installAt));
    assert.ok(installLine.includes(CHROMIUM), `${file}'s Playwright install step does not name Chromium: ${installLine.trim()}`);
    const runAt = yml.indexOf(runStep);
    assert.ok(runAt !== -1, `${file} no longer runs ${runStep}; update this test's case list`);
    assert.ok(installAt < runAt, `${file} installs the browser after the check runs; the install step must come first`);
  });
}
