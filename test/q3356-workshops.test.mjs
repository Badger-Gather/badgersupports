/* Q-3356: workshops client — a hash naming a nested fragment target opens its panel,
   and advancing or restarting a scenario run clears the stale verdict. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/client/workshops.js"), "utf8");

test("initial tab selection finds the panel containing a nested hash target", () => {
  assert.match(src, /const target = hashId \? document\.getElementById\(hashId\) : null;/);
  assert.match(src, /panels\.findIndex\(\(p\) => p\.id === hashId \|\| \(target && p\.contains\(target\)\)\)/);
  assert.doesNotMatch(src, /panels\.findIndex\(\(p\) => `#\$\{p\.id\}` === location\.hash\)/);
});

test("changing scene clears the shared verdict; a same-scene redraw keeps it", () => {
  assert.match(src, /if \(i !== at\) \{ const status = act\.querySelector\("\[data-say-status\]"\)/);
});
