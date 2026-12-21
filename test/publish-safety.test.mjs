/* Q-2483: the publish-safety guard against a self-referential node_modules link,
   against fixture trees only. No real tree is touched. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nodeModulesSelfLinkProblems, publishSafetyProblems } from "../ops/publish-safety.mjs";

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

test("Q-2483: node_modules/node_modules as a real entry resolving into the tree fails", () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, "node_modules", "node_modules"));
  assert.equal(nodeModulesSelfLinkProblems(root).length, 1);
});
