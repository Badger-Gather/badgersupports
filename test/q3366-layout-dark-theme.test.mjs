/* Q-3366: (1) .signin-pop-close coloured var(--paper) sits on the fixed red
   .signin-pop-band; --paper goes dark under html.a11y-dark, leaving a dark icon on
   red. (2) The current-page nav hover used var(--red-deep) on var(--red-tint);
   in dark the tint is dark and red-deep is not overridden, so the hover label was
   dark red on a dark tint. Both must stay readable in dark; light is unchanged. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/layout.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => { const m = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}")); return m ? m[1] : ""; };

test("the sign-in close icon is a fixed light colour on the fixed red band (Q-3366)", () => {
  assert.match(rule(".signin-pop-close"), /color:\s*#[Ff]{3}(?:[Ff]{3})?\b/, "close colour is fixed white, not var(--paper)");
  assert.match(rule(".signin-pop-band"), /background:\s*var\(--red\)/, "band stays the fixed red");
});

test("the current-page hover stays readable in the dark theme (Q-3366)", () => {
  const dark = rule('html.a11y-dark .site-header .nav a[aria-current="page"]:hover');
  assert.ok(dark, "a dark-theme current-page hover rule exists");
  assert.match(dark, /color:\s*var\(--ink\)/, "dark hover takes the ink (light in dark)");
  assert.match(rule('.site-header .nav a[aria-current="page"]:hover'), /color:\s*var\(--red-deep\)/, "light hover unchanged");
  assert.match(rule('.site-header .nav a[aria-current="page"]'), /background:\s*var\(--red-tint\)/, "light current bubble unchanged");
});
