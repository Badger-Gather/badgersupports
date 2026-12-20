/* The versioning convention (adopted 28 Nov 2026): the build stamps what it is
   (ops/build-info.mjs), package.json's version and the version history's newest heading
   agree (ops/version-check.mjs), and a publish takes one line in PUBLISHES.md
   (ops/record-publish.mjs). Each piece is a case here, on made-up trees where a tree is
   needed, and the last case holds this repository itself to the convention. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildInfo, siteVersion } from "../ops/build-info.mjs";
import { newestHistoryVersion, versionProblems } from "../ops/version-check.mjs";
import { publishLine, appendPublish, parseArg, sameCommit } from "../ops/record-publish.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tempRoot(pkg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-versioning-"));
  if (pkg !== undefined) fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
  return dir;
}

test("buildInfo: Netlify's commit and context win when the build runs there", () => {
  const root = tempRoot({ name: "x", version: "1.2.3" });
  const info = buildInfo({ production: true, today: "2026-11-28", root, env: { COMMIT_REF: "f2f4888abcdef", CONTEXT: "production" } });
  assert.deepEqual(info, { version: "1.2.3", commit: "f2f4888", built: "2026-11-28", context: "production" });
});

test("buildInfo: a checkout with no readable commit says unknown, and the kind names the context", () => {
  const missing = path.join(os.tmpdir(), "bss-versioning-no-such-root");
  const info = buildInfo({ root: missing, env: {} });
  assert.equal(info.commit, "unknown");
  assert.equal(info.version, null);
  assert.equal(info.context, "prototype");
  assert.equal(buildInfo({ production: true, root: missing, env: {} }).context, "production");
});

test("siteVersion: package.json's version, or null when it carries none", () => {
  assert.equal(siteVersion(tempRoot({ version: "0.9.0" })), "0.9.0");
  assert.equal(siteVersion(tempRoot({ name: "x" })), null);
});

test("newestHistoryVersion: the first versioned heading, or none", () => {
  assert.equal(newestHistoryVersion("# T\n\n## Unreleased\n\n## [1.0.0] — next\n\n## [0.9.0] - 2026-11-01\n"), "1.0.0");
  assert.equal(newestHistoryVersion("# T\n\n## Unreleased\n\n## 2026-11-05 — Development period\n"), null);
});

test("versionProblems: agreement passes, disagreement names both numbers", () => {
  const root = tempRoot({ version: "1.0.0" });
  fs.mkdirSync(path.join(root, "docs"));
  fs.writeFileSync(path.join(root, "docs", "VERSION-HISTORY.md"), "# H\n\n## Unreleased\n\n## [1.0.0] — next\n");
  assert.deepEqual(versionProblems(root), []);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.1.0" }));
  const problems = versionProblems(root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /1\.1\.0/);
  assert.match(problems[0], /1\.0\.0/);
});

test("publishLine: the fixed form, with a version and without one", () => {
  assert.equal(
    publishLine({ date: "2026-11-28", version: "1.0.0", commit: "f2f4888", deploy: "6b056645" }),
    "2026-11-28 · Public v1.0.0 · commit f2f4888 · Netlify deploy 6b056645");
  assert.equal(
    publishLine({ date: "2026-11-24", version: null, commit: "87d8057", deploy: "6b056645" }),
    "2026-11-24 · Public (pre-versioning) · commit 87d8057 · Netlify deploy 6b056645");
});

test("appendPublish: the line heads the list, and a repeat writes nothing", () => {
  const dir = tempRoot(undefined);
  const file = path.join(dir, "PUBLISHES.md");
  fs.writeFileSync(file, "# Publishes\n\n## Publishes\n\n2026-11-24 · Public (pre-versioning) · commit 87d8057 · Netlify deploy aaa\n");
  const entry = { date: "2026-11-28", version: "1.0.0", commit: "f2f4888", deploy: "bbb" };
  assert.equal(appendPublish(entry, file), true);
  const once = fs.readFileSync(file, "utf8");
  assert.ok(once.indexOf("commit f2f4888") < once.indexOf("commit 87d8057"), "the new line stands first");
  assert.equal(appendPublish(entry, file), false);
  assert.equal(fs.readFileSync(file, "utf8"), once);
});

test("parseArg: the documented space form and the equals form both name a value (T13-23)", () => {
  assert.equal(parseArg(["--deploy", "6b056645"], "deploy"), "6b056645");
  assert.equal(parseArg(["--deploy=6b056645"], "deploy"), "6b056645");
  assert.equal(parseArg(["--commit=abc=def"], "commit"), "abc=def");
  assert.equal(parseArg(["--date", "2026-11-28", "--deploy", "6b056645"], "deploy"), "6b056645");
  assert.equal(parseArg(["--deploy"], "deploy"), null);
  assert.equal(parseArg(["--deploy", "--commit", "f2f4888"], "deploy"), null);
  assert.equal(parseArg(["--deploy="], "deploy"), null);
  assert.equal(parseArg(["--deployx", "6b056645"], "deploy"), null);
  assert.equal(parseArg([], "deploy"), null);
});

test("sameCommit: a short SHA and the full SHA of one commit match (T13-24)", () => {
  assert.equal(sameCommit("f2f4888", "f2f4888abcdef0123456789abcdef01234567"), true);
  assert.equal(sameCommit("F2F4888ABCDEF0123456789ABCDEF01234567", "f2f4888"), true);
  assert.equal(sameCommit("f2f4888", "f2f4888"), true);
  assert.equal(sameCommit("f2f4888", "87d8057abcdef0123456789abcdef01234567"), false);
  assert.equal(sameCommit("f2f", "f2f4888"), false);
  assert.equal(sameCommit("", "f2f4888"), false);
});

test("appendPublish: re-recording with the full SHA after the short SHA writes nothing (T13-24)", () => {
  const dir = tempRoot(undefined);
  const file = path.join(dir, "PUBLISHES.md");
  fs.writeFileSync(file, "# Publishes\n\n## Publishes\n\n");
  const shortEntry = { date: "2026-11-28", version: "1.0.0", commit: "f2f4888", deploy: "bbb" };
  assert.equal(appendPublish(shortEntry, file), true);
  const once = fs.readFileSync(file, "utf8");
  assert.equal(appendPublish({ ...shortEntry, commit: "f2f4888abcdef0123456789abcdef01234567" }, file), false);
  assert.equal(fs.readFileSync(file, "utf8"), once);
  assert.equal(appendPublish({ ...shortEntry, commit: "f2f4888abcdef0123456789abcdef01234567", deploy: "ccc" }, file), true);
  assert.equal(appendPublish({ ...shortEntry, commit: "87d8057", deploy: "bb" }, file), true);
  assert.equal(appendPublish({ ...shortEntry, deploy: "bb" }, file), true);
});

test("this repository keeps the convention: package.json and the history agree", () => {
  assert.deepEqual(versionProblems(ROOT), []);
  assert.equal(siteVersion(ROOT), newestHistoryVersion(fs.readFileSync(path.join(ROOT, "docs", "VERSION-HISTORY.md"), "utf8")));
});
