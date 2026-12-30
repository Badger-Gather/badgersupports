/* The drawn focus box is off by default for every visitor (owner, 30 November 2026, the same
   ruling SPILL and Connect carry): no stylesheet rule draws an outline on plain :focus, so a
   mouse click — or the focus a script sets on a heading, a panel, or the error summary so a
   screen reader lands on it — draws no box. Keyboard focus keeps its ring: the :focus-visible
   rules are untouched, and this file holds both halves so neither can drift. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

// Every stylesheet, block ones (src/styles/blocks/) included, comments stripped.
const allCss = () => fs.readdirSync(path.join(ROOT, "src/styles"), { recursive: true })
  .filter((f) => f.endsWith(".css"))
  .map((f) => fs.readFileSync(path.join(ROOT, "src/styles", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))
  .join("\n");

const rules = () => [...allCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));

test("no rule draws an outline on plain :focus — a click draws no box", () => {
  const drawn = [];
  for (const { sel, body } of rules()) {
    // plain :focus only: :focus-visible and :focus-within are the keyboard/contains paths and stay
    if (!/:focus(?![-\w])/.test(sel)) continue;
    for (const d of body.matchAll(/(?:^|[;\s])outline(?:-(?:width|style|color))?\s*:\s*([^;}]+)/g)) {
      const v = d[1].trim();
      if (v === "none" || v === "0" || /^0(px)?\b/.test(v)) continue;
      drawn.push(`${sel} { outline: ${v} }`);
    }
  }
  assert.deepEqual(drawn, [], "the drawn box may only ever come from :focus-visible");
});

test("the announcement targets a script focuses wear no ring", () => {
  const css = allCss();
  assert.match(css, /\.error-summary:focus\s*\{\s*outline: none;?\s*\}/, "the error summary is announced, not ringed");
  assert.match(css, /\.done-panel h2:focus, \.done-panel h3:focus\s*\{\s*outline: none;?\s*\}/, "the confirmation heading is announced, not ringed");
});

test("Q-2571: the resource count keeps a visible indicator when a script moves focus to it", () => {
  const css = allCss();
  assert.doesNotMatch(css, /\.res-count:focus\s*\{\s*outline: none;?\s*\}/, "no copy of the bare outline:none rule stands — resources.js moves focus to .res-count on the last reveal");
  assert.match(css, /\.res-count:focus\s*\{[^}]*text-decoration: underline/, "plain (script-set) focus is underlined, so the move is visible even when :focus-visible does not apply");
  assert.match(css, /\.res-count:focus-visible\s*\{\s*outline: 3px solid var\(--focus-ring\)/, "keyboard focus on the count keeps the standard ring");
});

test("keyboard focus keeps its ring: the :focus-visible rules stand", () => {
  const css = allCss();
  assert.match(css, /:focus-visible\s*\{\s*outline: 3px solid var\(--focus-ring\)/, "the global keyboard ring in base.css");
  const field = css.match(/\.field input:focus-visible[^,{]*,[^{]*\{([^}]*)\}/)?.[1] || "";
  assert.match(field, /outline:\s*3px solid var\(--focus-ring\)/, "the form fields' rule in forms.css lays the keyboard ring on, not just names the selector");
});
