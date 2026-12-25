/* Q-3305: the search page's apply() returned at the !pages guard before the
 * ?q= address sync, so typing while the index loaded — or after it failed —
 * never reached the URL. The sync now happens before the guard, exactly once.
 * Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/search.js"), "utf8");
const apply = src.slice(src.indexOf("const apply = () => {"), src.indexOf("/* The index read carries the shared deadline"));

test("Q-3305: the ?q= sync runs before the index guard, once", () => {
  const syncAt = apply.indexOf('url.searchParams.set("q"');
  const guardAt = apply.indexOf("if (!pages)");
  assert.ok(syncAt > -1 && guardAt > -1 && syncAt < guardAt, "the address sync precedes the !pages return");
  assert.equal((apply.match(/history\.replaceState/g) || []).length, 1, "the sync happens in one place");
  assert.match(apply, /else url\.searchParams\.delete\("q"\)/, "clearing the box still clears the address");
});
