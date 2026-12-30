import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ribbonProblems } from "../src/render/blocks/ribbons.mjs";
const read = (p) => JSON.parse(fs.readFileSync(new URL("../" + p, import.meta.url)));
const block = () => structuredClone(read("content/pages/ribbons.json").blocks.find((b) => b.id === "b-rb-causes"));
test("Q-3344: validation accepts only meaning-key formats the lookup can match", () => {
  assert.deepEqual(ribbonProblems(block()), [], "shipped underscore keys pass");
  const hyphen = block(); hyphen.meanings["bright-green"] = hyphen.meanings.bright_green; delete hyphen.meanings.bright_green;
  assert.ok(ribbonProblems(hyphen).some((x) => /unknown ribbon bright-green/.test(x)), JSON.stringify(ribbonProblems(hyphen)));
  const under = block(); assert.ok(under.meanings.bright_green, "fixture uses underscore form");
  assert.deepEqual(ribbonProblems(under), []);
});
