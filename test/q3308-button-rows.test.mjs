/* Q-3308: two Minor defects in ops/check-button-rows.mjs.
 * (1) A quoted "aria-live" prop name is a masked string literal, so the scan
 *     missed it and read the node as ariaLive:false — a stacked pair separated
 *     only by that live region was not stepped over and was missed.
 * (2) flatten dropped every bare string child regardless of content, so a row
 *     carrying words beside its buttons read as a pure action row.
 * Fixtures are synthetic client files in a temp root; the scan's pass/fail
 * vocabulary is unchanged. */

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buttonRowFindings } from "../ops/check-button-rows.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "q3308-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function fixtureRoot(name, source) {
  const root = path.join(TMP, name);
  fs.mkdirSync(path.join(root, "src", "client"), { recursive: true });
  fs.mkdirSync(path.join(root, "content"), { recursive: true });
  fs.writeFileSync(path.join(root, "content", "text.json"), JSON.stringify({ text: {} }));
  fs.writeFileSync(path.join(root, "src", "client", "fixture.js"), source);
  return root;
}

const row = (label) => `el("div", { className: "staff-actions" }, el("button", {}, "${label}"))`;

test("Q-3308: a quoted aria-live region between two action rows is stepped over", () => {
  const root = fixtureRoot("quoted-live", [
    `const view = el("div", {},`,
    `  ${row("Save")},`,
    `  el("div", { "aria-live": "polite" }),`,
    `  ${row("Delete")});`,
    "",
  ].join("\n"));
  const found = buttonRowFindings(root);
  assert.equal(found.length, 1, `the stacked pair is reported:\n${found.join("\n")}`);
  assert.match(found[0], /two action rows are stacked/);
});

test("Q-3308: a row with a non-empty text child is not a pure action row", () => {
  const root = fixtureRoot("mixed-row", [
    `const view = el("div", {},`,
    `  el("div", { className: "staff-actions" }, el("button", {}, "Save"), "Words beside the button"),`,
    `  ${row("Delete")});`,
    "",
  ].join("\n"));
  const found = buttonRowFindings(root);
  assert.deepEqual(found, [], `the mixed row is a working row, so no stacked pair is reported:\n${found.join("\n")}`);
});

test("Q-3308: an empty string child still renders as nothing", () => {
  const root = fixtureRoot("empty-string", [
    `const view = el("div", {},`,
    `  el("div", { className: "staff-actions" }, el("button", {}, "Save"), ""),`,
    `  ${row("Delete")});`,
    "",
  ].join("\n"));
  const found = buttonRowFindings(root);
  assert.equal(found.length, 1, `the pure pair is still reported:\n${found.join("\n")}`);
});
