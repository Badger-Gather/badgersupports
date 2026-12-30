import test from "node:test";
import assert from "node:assert/strict";
import { kindAt, pageValues, valueProblem } from "../src/shared/edits.mjs";
import { ICONS } from "../src/render/icons.mjs";

test("Q-3335: icons array entries are validated as icon values", () => {
  assert.deepEqual(kindAt("text", ["icons", "0"], "not-a-real-icon"), { kind: "icon", options: ICONS });
  const page = { id: "pg-x", blocks: [{ id: "b1", type: "text", title: "T", body: ["Words."], icons: ["not-a-real-icon"] }] };
  const vals = pageValues(page);
  const entry = vals.find((v) => v.target.endsWith("icons:0") || v.target.includes("icons"));
  assert.ok(entry, `icons entry offered in pageValues: ${JSON.stringify(vals)}`);
  assert.equal(entry.kind, "icon");
  assert.equal(valueProblem(entry.kind, "not-a-real-icon", { options: entry.options }), "edit.choice");
  assert.equal(valueProblem(entry.kind, ICONS[0], { options: entry.options }), null);
});
