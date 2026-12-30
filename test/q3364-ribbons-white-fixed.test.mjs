/* Q-3364: .ribbon-white took its fill from var(--paper), which flips to a dark warm
   grey under html.a11y-dark, so white ribbon artwork rendered dark in the dark
   theme. The white fill (and its light shade bands) must be a fixed white: --cream,
   the one token tokens.css defines as #FFFFFF and html.a11y-dark never overrides.
   The fill is named through the token because the colours gate keeps every hex
   in tokens.css; the token's own definition and its freedom from a dark override
   are pinned here, so the fixed white is still proven, not assumed. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/ribbons.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = fs.readFileSync(path.join(ROOT, "src/styles/tokens.css"), "utf8");

test("the fixed white is a token defined once and never dark-overridden (Q-3364)", () => {
  assert.match(tokens, /--cream:\s*#FFFFFF;/, "--cream is white where tokens.css defines it");
  const dark = tokens.slice(tokens.indexOf("html.a11y-dark"));
  assert.ok(!/--cream\s*:/.test(dark), "no dark-theme rule redefines --cream");
});

test("white ribbon artwork uses a fixed light fill, independent of the theme (Q-3364)", () => {
  const m = css.match(/\.ribbon-white\s*\{\s*--ribbon-fill:\s*([^;]+);/);
  assert.ok(m, ".ribbon-white sets --ribbon-fill");
  assert.equal(m[1].trim(), "var(--cream)", "fill is the fixed white token, not var(--paper)");
  const bands = css.match(/\.ribbon-white \.ribbon-a[34][^{]*\{[^}]*\}/g) || [];
  assert.ok(bands.length >= 2, "the white scope pins its light shade bands");
  for (const b of bands) {
    assert.ok(!b.includes("var(--paper)"), "shade bands must not mix against --paper");
    assert.ok(b.includes("var(--cream)"), "shade bands mix against the fixed white token");
  }
});

test("non-white ribbon colours are untouched (Q-3364 must-not-change)", () => {
  assert.match(css, /\.ribbon-red\s*\{\s*--ribbon-fill:\s*var\(--ribbon-red\);?\s*\}/);
  assert.match(css, /\.ribbon-blue\s*\{\s*--ribbon-fill:\s*var\(--ribbon-blue\);?\s*\}/);
});
