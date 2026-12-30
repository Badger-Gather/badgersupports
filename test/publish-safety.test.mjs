/* Q-2483: the publish-safety guard against a self-referential node_modules link,
   against fixture trees only. No real tree is touched. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrationNumberProblems, nodeModulesSelfLinkProblems, publishSafetyProblems } from "../ops/publish-safety.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "publish-safety-"));
  fs.writeFileSync(path.join(root, "netlify.toml"), '[build]\n  command = "node ops/build.mjs"\n');
  fs.mkdirSync(path.join(root, "node_modules", "some-package"), { recursive: true });
  return root;
}

test("Q-2483: a clean tree and a worktree-style node_modules symlink pass", () => {
  const root = fixture();
  assert.deepEqual(nodeModulesSelfLinkProblems(root), []);
  assert.deepEqual(publishSafetyProblems(root), []);
  const linked = fixture();
  const target = path.join(linked, "elsewhere-modules");
  fs.mkdirSync(target);
  fs.rmSync(path.join(linked, "node_modules"), { recursive: true });
  fs.symlinkSync(target, path.join(linked, "node_modules"), "dir");
  assert.deepEqual(nodeModulesSelfLinkProblems(linked), [], "a worktree's node_modules symlink to another checkout is the standing sharing pattern, not the fault");
});

test("Q-2483: node_modules/node_modules as a symlink into the tree fails loudly", () => {
  const root = fixture();
  fs.symlinkSync(path.join(root, "node_modules"), path.join(root, "node_modules", "node_modules"), "dir");
  const problems = nodeModulesSelfLinkProblems(root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /node_modules\/node_modules/);
  assert.ok(publishSafetyProblems(root).some((p) => p.includes("node_modules/node_modules")), "the guard rides in publishSafetyProblems, the publish gate's own list");
});

test("Q-2680: migration numbers are compared as numbers, so 015_ and 15_ collide", () => {
  const root = fixture();
  const dir = path.join(root, "netlify", "database", "migrations");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "015_first.sql"), "select 1;\n");
  assert.deepEqual(migrationNumberProblems(root), [], "a single zero-padded number is no collision");
  fs.writeFileSync(path.join(dir, "15_second.sql"), "select 2;\n");
  const problems = migrationNumberProblems(root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /migration number 15 is shared by 015_first\.sql, 15_second\.sql/);
  fs.writeFileSync(path.join(dir, "016_other.sql"), "select 3;\n");
  assert.equal(migrationNumberProblems(root).length, 1, "a distinct number adds no new problem");
});

test("Q-3312: an ordinary nested node_modules directory is not a self-link", () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, "node_modules", "node_modules"));
  assert.deepEqual(nodeModulesSelfLinkProblems(root), [], "a real descendant directory resolves deeper into the tree, not back into itself");
  assert.deepEqual(publishSafetyProblems(root), []);
});
