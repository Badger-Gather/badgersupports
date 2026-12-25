import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
test("Q-3337: event save carries programme.body from the existing record", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /programme: prTitle\.value\.trim\(\) \? \{ program: program\.value, title: prTitle\.value\.trim\(\), body: ev\?\.programme\?\.body \|\| \[\]/, "read() preserves programme.body (form has no programme-body field)");
});
