/* The personal-data scan (ops/personal-data.mjs, behind check.mjs gate "nothing
   private in the repository"): a planted non-allowlist address and a planted
   phone pattern are reported by file and line, the planted values never appear
   in the findings, the allowed domains pass, and this repository's own tree
   passes. The planted values are assembled from parts so this file's own text
   carries no scannable copy of them. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isAllowedEmail, personalDataProblems, scanPersonalData } from "../ops/personal-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PLANTED_ADDRESS = ["zz-planted", "@", "private-domain-zz", ".", "com"].join("");
const PLANTED_PHONE = ["608", "555", "0142"].join("-");

test("personalData: a planted address and phone are named by file and line, never by value", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-personal-data-"));
  const file = path.join(dir, "fixture.txt");
  fs.writeFileSync(file, `first line\nreach ${PLANTED_ADDRESS} or ${PLANTED_PHONE} today\n`);
  const problems = personalDataProblems(dir, [file]);
  assert.equal(problems.length, 2);
  assert.ok(problems.every((p) => p.startsWith("fixture.txt:2:")));
  const printed = problems.join("\n");
  assert.ok(!printed.includes(PLANTED_ADDRESS));
  assert.ok(!printed.includes(PLANTED_PHONE));
});

test("personalData: the organisation's, the university's and the fixture domains pass", () => {
  const allowed = [
    "team@badgersupports.org",
    "team@badgerspill.org",
    "team@supportbadgers.org",
    "name@wisc.edu",
    "office@dept.wisc.edu",
    "avery@example.org",
    "avery@example.com",
  ];
  for (const address of allowed) assert.equal(isAllowedEmail(address), true, address);
  assert.deepEqual(scanPersonalData("ok.txt", allowed.join("\n")), []);
});

test("personalData: a lookalike domain does not pass", () => {
  const lookalike = ["team", "@", "evilbadgersupports", ".", "org"].join("");
  assert.equal(isAllowedEmail(lookalike), false);
  assert.equal(scanPersonalData("x.txt", lookalike).length, 1);
});

test("personalData: the resource directory is exempt from the address scan but not the credential scan", () => {
  const text = `reach ${PLANTED_ADDRESS}\n`;
  assert.deepEqual(scanPersonalData("resources.json", text, { directory: true }), []);
  assert.equal(scanPersonalData("resources.json", text, { directory: false }).length, 1);
});

test("personalData: this repository's tree passes", () => {
  const skip = ["node_modules", "dist", "local", "_work"];
  const walk = (dir) => {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.includes(e.name) || e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(p));
      else out.push(p);
    }
    return out;
  };
  const files = walk(ROOT).filter((f) => /\.(mjs|js|json|css|md|sql|toml|html|txt)$/.test(f));
  assert.deepEqual(personalDataProblems(ROOT, files), []);
});
