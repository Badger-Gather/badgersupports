/* CodeRabbit round 23 (Public PR #18) batch 3: source-level permanent checks
   for the client faults that only reproduce in a browser session. Each test
   names its card and pins the exact pattern the fault lived in. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Q-2544: the Hub Events programme photos never read an undeclared field", () => {
  const src = read("src/client/staff.js");
  assert.ok(!/\bps2\b/.test(src), "no reference to the undeclared ps2 remains");
  assert.match(src, /photos: \[ps1\.value, ev\?\.programme\?\.photos\?\.\[1\], ev\?\.programme\?\.photos\?\.\[2\]\]/,
    "programme photos the form does not edit are carried from the record, as the highlights photos are");
});
