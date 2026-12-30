/* Q-3368: the final era segment's line kept top: calc(-1 * var(--s6)) from the shared
   rule but capped its height at .7rem, so it covered only the first .7rem above the
   section and stopped well short of its heading dot. It must extend from above the
   section to the dot (.7rem into the wrap). Non-final segments are unchanged. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/text.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("the final timeline segment extends to its heading dot (Q-3368)", () => {
  const m = css.match(/\.is-era:not\(:has\(\+ \.is-era\)\) \.wrap::before\s*\{([^}]*)\}/);
  assert.ok(m, "final-segment rule present");
  assert.match(m[1], /height:\s*calc\(var\(--s6\) \+ \.7rem\)/, "line runs from above the section to the dot");
});

test("non-final segments are unchanged (Q-3368 must-not-change)", () => {
  assert.match(css, /\.is-era \.wrap::before\s*\{[^}]*top:\s*calc\(-1 \* var\(--s6\)\);[^}]*bottom:\s*calc\(-1 \* var\(--s6\)\)/);
  assert.match(css, /\.text-block:not\(\.is-era\) \+ \.is-era \.wrap::before\s*\{\s*top:\s*\.7rem;?\s*\}/);
});
