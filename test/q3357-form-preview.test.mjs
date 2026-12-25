/* Q-3357: a preview form cannot natively POST to the real intake endpoint;
   a live form keeps its method and action. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderForm } from "../src/render/form.mjs";
import { makeT, resolveText } from "../src/shared/text.mjs";

const t = makeT(resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url)))));
const def = JSON.parse(fs.readFileSync(new URL("../content/forms/resource-problem.json", import.meta.url)));

test("a preview form carries no live action and no post method", () => {
  const out = String(renderForm(def, { t, preview: true }));
  assert.match(out, /data-preview=""/);
  assert.doesNotMatch(out, /action="\/api\/forms\//);
  assert.doesNotMatch(out, /method="post"/i);
});

test("a live form still posts to its intake endpoint", () => {
  const out = String(renderForm(def, { t }));
  assert.match(out, new RegExp(`action="/api/forms/${def.key}/submit"`));
  assert.match(out, /method="post"/i);
});
