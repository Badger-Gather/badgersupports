/* Q-3367: the words entrance used animation fill "both"; the forwards fill kept the
   final keyframe's translate: 0 0 in force indefinitely, overriding the word-pill
   hover/selected translate lift. The entrance must end without retaining a fill
   that suppresses the lift; the entrance animation itself is unchanged. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/words.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("the entrance animation retains no forwards fill over the lift (Q-3367)", () => {
  const m = css.match(/\.words-anim\.words-in \.word-cloud > \*\s*\{([^}]*)\}/);
  assert.ok(m, "entrance rule present");
  assert.match(m[1], /animation:\s*word-rise/, "the entrance animation itself is unchanged");
  assert.ok(!/animation:[^;]*\b(both|forwards)\b/.test(m[1]), "no retained forwards fill");
  assert.match(m[1], /opacity:\s*1/, "resting opacity is explicit once the fill is gone");
});

test("the hover and selected lifts still exist (Q-3367)", () => {
  assert.match(css, /\.word-pill:hover\s*\{[^}]*translate:\s*0 -2px/);
  assert.match(css, /\.word-pill\[aria-selected="true"\]\s*\{[^}]*translate:\s*0 -2px/);
});
