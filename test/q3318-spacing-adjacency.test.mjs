/* Q-3318: the spacing scan filtered page.blocks to text blocks before its
 * junction loop, so two text sections separated by a non-text block were
 * treated as adjacent and a mixed-run junction was reported where there is
 * none. Adjacency must be computed on the unfiltered block sequence; a real
 * adjacent mixed junction must still be reported. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spacingProblems } from "../ops/check-spacing.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3318-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function fixtureRoot(name, pages) {
  const root = path.join(TMP, name);
  fs.mkdirSync(path.join(root, "src", "styles"), { recursive: true });
  fs.mkdirSync(path.join(root, "content", "pages"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "styles", "blocks.css"),
    ".text-block.is-boxed.frame--quiet {}\n.text-block.is-boxed.frame--panel {}\n");
  for (const page of pages) {
    fs.writeFileSync(path.join(root, "content", "pages", `${page.id}.json`), JSON.stringify(page));
  }
  return root;
}

const framedText = { type: "text", id: "first", frame: "quiet" };
const boxedText = { type: "text", id: "second", boxed: true };

test("Q-3318: a non-text block between text blocks breaks the junction", () => {
  const root = fixtureRoot("separated", [
    { id: "separated", blocks: [framedText, { type: "image", id: "photo" }, boxedText] },
  ]);
  const found = spacingProblems(root).filter((f) => f.includes("mixed framed and boxed"));
  assert.deepEqual(found, [], `no junction is reported across the image block:\n${found.join("\n")}`);
});

test("Q-3318: truly adjacent mixed text blocks still report their junction", () => {
  const root = fixtureRoot("adjacent", [
    { id: "adjacent", blocks: [framedText, boxedText] },
  ]);
  const found = spacingProblems(root).filter((f) => f.includes("mixed framed and boxed"));
  assert.equal(found.length, 1, `the real junction is still detected:\n${found.join("\n")}`);
  assert.match(found[0], /junction at second/);
});
