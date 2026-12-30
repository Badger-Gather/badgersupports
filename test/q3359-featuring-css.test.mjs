/* Q-3359: the featuring card minimum is capped at the available width. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/styles/blocks/featuring.css"), "utf8");
test("the featuring grid minimum shrinks to the container width", () => {
  assert.match(css, /grid-template-columns: repeat\(auto-fill, minmax\(min\(15rem, 100%\), 1fr\)\)/);
  assert.doesNotMatch(css, /minmax\(15rem, 1fr\)/);
});
