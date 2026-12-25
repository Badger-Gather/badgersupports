/* Q-3358: the spacing preset reaches h3, and the panel reduced-motion rule stills
   ::backdrop and ::details-content like the system media query does. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const base = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/styles/base.css"), "utf8");
test("h3 takes the a11y-spacing preset", () => {
  assert.match(base, /html\.a11y-spacing h1, html\.a11y-spacing h2, html\.a11y-spacing h3,/);
});
test("panel reduced motion names ::backdrop and ::details-content", () => {
  assert.match(base, /html\.a11y-motion \*, html\.a11y-motion \*::before, html\.a11y-motion \*::after, html\.a11y-motion ::backdrop, html\.a11y-motion ::details-content \{ transition: none !important; animation: none !important;/);
});
test("the system reduced-motion block is unchanged", () => {
  assert.match(base, /@media \(prefers-reduced-motion: reduce\) \{\s+\/\*[\s\S]*?\*, \*::before, \*::after, ::backdrop, ::details-content \{ transition: none !important;/);
});
