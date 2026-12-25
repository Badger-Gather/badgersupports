/* Q-3364: .ribbon-white took its fill from var(--paper), which flips to a dark warm
   grey under html.a11y-dark, so white ribbon artwork rendered dark in the dark
   theme. The white fill (and its light shade bands) must be a fixed white. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/ribbons.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("white ribbon artwork uses a fixed light fill, independent of the theme (Q-3364)", () => {
  const m = css.match(/\.ribbon-white\s*\{\s*--ribbon-fill:\s*([^;]+);/);
  assert.ok(m, ".ribbon-white sets --ribbon-fill");
  assert.match(m[1].trim(), /^#(?:FFF|FFFFFF)$/i, "fill is a fixed white, not var(--paper)");
  const bands = css.match(/\.ribbon-white \.ribbon-a[34][^{]*\{[^}]*\}/g) || [];
  assert.ok(bands.length >= 2, "the white scope pins its light shade bands");
  for (const b of bands) assert.ok(!b.includes("var(--paper)"), "shade bands must not mix against --paper");
});

test("non-white ribbon colours are untouched (Q-3364 must-not-change)", () => {
  assert.match(css, /\.ribbon-red\s*\{\s*--ribbon-fill:\s*var\(--ribbon-red\);?\s*\}/);
  assert.match(css, /\.ribbon-blue\s*\{\s*--ribbon-fill:\s*var\(--ribbon-blue\);?\s*\}/);
});
