/* Q-2481: the note editor dialog's white surface spans the normal content-container
   width — the page width every .wrap uses (tokens.css --page) — with no narrower
   inner container, per Nicholas's direction of 19 Dec 2026. The word editor dialog
   keeps its own width; only the note dialog carries the modifier. blocks.css
   carries the editor ruleset twice, so the modifier must stand after the last
   .edit-dialog width rule to win the cascade. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const css = fs.readFileSync(new URL("../src/styles/blocks.css", import.meta.url), "utf8");
const edit = fs.readFileSync(new URL("../src/client/edit.js", import.meta.url), "utf8");

test("Q-2481: the note dialog is built with the wide modifier, the word dialog without it", () => {
  assert.match(edit, /const noteBox = el\("dialog", \{ className: "edit-dialog edit-dialog--note" \}\)/, "the note editor dialog carries edit-dialog--note");
  assert.match(edit, /const box = el\("dialog", \{ className: "edit-dialog" \}\)/, "the word editor dialog is unchanged");
});

test("Q-2481: the modifier stretches the dialog to the normal container width, after the last base rule", () => {
  const rule = ".edit-dialog--note { width: min(var(--page), calc(100vw - 2 * var(--s4))); }";
  const lastBase = css.lastIndexOf(".edit-dialog { width: min(64rem,");
  const lastMod = css.lastIndexOf(rule);
  assert.ok(lastBase >= 0, "the base .edit-dialog width rule is present");
  assert.ok(lastMod > lastBase, "a modifier rule stands after the last base rule, so it wins the cascade at desktop and mobile widths alike");
});
