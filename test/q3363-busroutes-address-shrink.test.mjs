/* Q-3363: .bus-address-line input { flex: 1 } set no min-width: 0, so the input's
   automatic minimum could force the flex row (input + 44px remove button) to
   overflow. The input must be able to shrink within its row; the remove button
   keeps its size. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks/busroutes.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => { const m = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}")); return m ? m[1] : ""; };

test("the bus address input can shrink within its row (Q-3363)", () => {
  assert.match(rule(".bus-address-line input"), /min-width:\s*0/, "input needs min-width: 0");
  assert.match(rule(".bus-address-line input"), /flex:\s*1/, "input still grows to fill the row");
});

test("the remove button keeps its 44px size (Q-3363 must-not-change)", () => {
  assert.match(rule(".bus-remove"), /width:\s*44px/);
  assert.match(rule(".bus-remove"), /height:\s*44px/);
});
