/* The Connect editor contract generator (ops/contract.mjs): three faults found by the
 * CodeRabbit PR #15 review (T15-4–T15-6, Q-1493). The fields tables interpolated their
 * descriptions raw, bypassing the generator's own cell() pipe-escaping, so the showIf
 * row's `equals | in | includes` split into extra table cells. The confidential row
 * promised backups leave confidential answers out, unqualified, while
 * netlify/lib/backup.mjs includes them when BACKUP_CONFIDENTIAL=include. And
 * docs/EXTENDING.md stated the opposite placeholder rule from the contract and the
 * code (src/shared/text.mjs: an edit may keep or drop a placeholder, used as written).
 * The cases: every generated table row carries the same number of unescaped pipes as
 * the rest of its table, the showIf conditions stay in one cell, the confidential row
 * names the backup qualifier, and the two docs state the same placeholder rule. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contract } from "../ops/contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const unescapedPipes = (line) => (line.match(/(?<!\\)\|/g) || []).length;

test("contract: every table row has the same cell count as its table", () => {
  const lines = contract().split("\n");
  let group = [];
  const problems = [];
  const flush = () => {
    if (group.length > 1) {
      const want = unescapedPipes(group[0]);
      for (const line of group) if (unescapedPipes(line) !== want) problems.push(line);
    }
    group = [];
  };
  for (const line of lines) {
    if (line.startsWith("|")) group.push(line);
    else flush();
  }
  flush();
  assert.deepEqual(problems, []);
});

test("contract: the showIf conditions stay in one cell", () => {
  const row = contract().split("\n").find((l) => l.includes("`showIf`"));
  assert.ok(row, "showIf row exists");
  assert.equal(unescapedPipes(row), 3);
  assert.ok(row.includes("equals \\| in \\| includes"));
});

test("contract: the confidential row names the backup qualifier", () => {
  const row = contract().split("\n").find((l) => l.includes("`confidential`"));
  assert.ok(row, "confidential row exists");
  assert.match(row, /BACKUP_CONFIDENTIAL/);
  assert.match(row, /unless .* is set to `include`/);
});

test("contract and EXTENDING.md state the same placeholder rule", () => {
  assert.ok(contract().includes("may be kept or dropped as the editor chooses"));
  const extending = fs.readFileSync(path.join(ROOT, "docs", "EXTENDING.md"), "utf8");
  assert.ok(!extending.includes("keep their placeholders through any edit, or the edit is refused"));
  assert.ok(extending.includes("may keep or drop their placeholders"));
});
