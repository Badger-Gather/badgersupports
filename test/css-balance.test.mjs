/* The stylesheet brace-balance check (ops/css-balance.mjs): a closing brace lost from
   blocks.css put every rule after it behind a desktop-only gate — all of forms.css
   included — and shipped twice (repaired by hand once, 9f70e7c; found again by the
   spacing audit, 3 December 2026). The cases: balanced text passes, a lost brace is
   named, a stray closing brace is named, braces in comments and strings are not
   blocks, and this repository's own stylesheets are held to the rule. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { braceBalance, cssBalanceProblems } from "../ops/css-balance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("braceBalance: a balanced stylesheet reads zero", () => {
  assert.equal(braceBalance(".a { color: red; } @media (min-width: 1px) { .b { margin: 0; } }"), 0);
});

test("braceBalance: a lost closing brace reads one", () => {
  assert.equal(braceBalance("@media (min-width: 1px) { .a { color: red; } .b { margin: 0; }"), 1);
});

test("braceBalance: braces in comments and strings are not blocks", () => {
  assert.equal(braceBalance('/* a { note } */ .a { content: "}"; } /* { */'), 0);
});

test("cssBalanceProblems: an unbalanced stylesheet in a made-up tree is named", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-css-balance-"));
  fs.mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "styles", "a.css"), ".a { color: red; }\n");
  fs.writeFileSync(path.join(dir, "src", "styles", "b.css"), "@media (min-width: 1px) { .b { margin: 0; }\n");
  const problems = cssBalanceProblems(dir);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /b\.css/);
});

test("cssBalanceProblems: a stray closing brace in a made-up tree is named", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-css-balance-"));
  fs.mkdirSync(path.join(dir, "src", "styles"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "styles", "a.css"), ".a { color: red; } }\n.b { margin: 0; }\n");
  const problems = cssBalanceProblems(dir);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /a\.css/);
});

test("cssBalanceProblems: this repository's stylesheets balance", () => {
  assert.deepEqual(cssBalanceProblems(ROOT), []);
});
