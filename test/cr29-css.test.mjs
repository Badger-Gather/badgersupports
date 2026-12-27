/* CR29 (CodeRabbit final review, Public PR #30) — P30-10: no rule may force the
   resource search field onto its own row. The field's own flexible basis
   (flex: 1 1 10rem) is what lets Filters share the row and drop under it only
   when both cannot fit, as the stylesheet's own comment promises. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");

test("P30-10: the resource search field keeps its flexible basis inside the search row", () => {
  assert.ok(!/\.res-search-row \.res-field\s*\{[^}]*flex-basis:\s*100%/.test(css),
    "no .res-search-row .res-field rule sets flex-basis: 100%");
  assert.match(css, /\.res-field \{[^}]*flex: 1 1 10rem/, "the field's flexible basis stands");
});
