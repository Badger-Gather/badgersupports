/* Q-3353: spill-logo honors the site's own reduced-motion setting (the a11y-motion class),
   not only the OS media query, initially and when it changes mid-move. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/client/spill-logo.js"), "utf8");

test("reduceMotion reads the a11y-motion class as well as the OS query", () => {
  assert.match(src, /const reduceMotion = \(\) => matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches \|\| document\.documentElement\.classList\.contains\("a11y-motion"\)/);
});

test("the OS query change still stops every staged logo", () => {
  assert.match(src, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.addEventListener\("change", \(e\) => \{\s*if \(!e\.matches\) return;\s*stopAllStages\(\);\s*\}\)/);
  assert.match(src, /const stopAllStages = \(\) =>/);
});

test("a mid-move a11y-motion class change stops every staged logo", () => {
  assert.match(src, /new MutationObserver\(\(\) => \{ if \(document\.documentElement\.classList\.contains\("a11y-motion"\)\) stopAllStages\(\); \}\)/);
  assert.match(src, /\.observe\(document\.documentElement, \{ attributes: true, attributeFilter: \["class"\] \}\)/);
});
