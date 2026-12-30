/* Q-3289: the edit bar's Refresh handler must check every partial-failure field
 * the refresh route can return on a 200 — publishError, purgeError,
 * searchIndexError, sharedError, noteError — and name the failed parts in its
 * message, instead of reporting full success. The route's response fields are
 * unchanged. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
const text = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));

const FIELDS = ["publishError", "purgeError", "searchIndexError", "sharedError", "noteError"];

test("Q-3289: the Refresh handler checks every partial-failure field the route can return", () => {
  const handler = src.slice(src.indexOf("const refresh = el(\"button\""), src.indexOf("const bar = el(\"div\""));
  for (const f of FIELDS) assert.ok(handler.includes(`"${f}"`), `the handler checks ${f}`);
  assert.match(handler, /failedParts\.length/, "any partial failure takes the failure path");
  assert.match(handler, /edit\.refreshPartial/, "the failed parts are named in the result message");
  assert.ok(handler.indexOf("failedParts.length") < handler.indexOf("edit.refreshed"),
    "the partial-failure path runs before success is reported");
});

test("Q-3289: every named part has editable words", () => {
  const entries = text.text || text;
  for (const k of ["edit.refreshPartial", "edit.refreshPart.publish", "edit.refreshPart.purge",
    "edit.refreshPart.searchIndex", "edit.refreshPart.shared", "edit.refreshPart.note"]) {
    assert.ok(entries[k]?.text, `${k} is in the text table`);
  }
  assert.match(entries["edit.refreshPartial"].text, /\{\{parts\}\}/, "the message carries the named parts");
});
