import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../src/client/carousel.js", import.meta.url), "utf8");
test("Q-3313: carousel honors the site Reduce motion setting", () => {
  assert.match(src, /a11y-motion/);
  assert.match(src, /const reduce = \(\) => matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches \|\| document\.documentElement\.classList\.contains\("a11y-motion"\)/);
});
test("Q-3313: carousel removes its document listener on detach", () => {
  assert.match(src, /removedNodes/);
  assert.match(src, /disposers\.get\(/);
  assert.match(src, /document\.removeEventListener\("visibilitychange", onVisibility\)/);
});
