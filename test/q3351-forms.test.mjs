import test from "node:test";
import assert from "node:assert/strict";
import { definitionProblems, validateAnswers, visibility } from "../src/shared/forms.mjs";
const base = (questions, extra = {}) => ({ schema: "bss.form/1", key: "test-form", version: 1, title: "Test", state: "open", sections: [{ id: "s1", title: "One", questions }], ...extra });
test("Q-3351: a non-string type coercing to a type name is not a type", () => {
  const def = base([{ id: "q1", type: ["short"], label: "Name" }]);
  assert.ok(definitionProblems(def).some((p) => p.code === "type-unknown"));
  const def2 = base([{ id: "q1", type: { toString: () => "short" }, label: "Name" }]);
  assert.ok(definitionProblems(def2).some((p) => p.code === "type-unknown"));
});
test("Q-3351: the agree-duplicate pass returns problems instead of throwing on malformed entries", () => {
  const def = base([{ id: "a1", type: "agree", label: "Agree", doc: "privacy-policy", required: true }]);
  def.sections.push(null, { id: "s2", title: "Two", questions: "not-an-array" }, { id: "s3", title: "Three", questions: [null, 42] });
  assert.doesNotThrow(() => definitionProblems(def));
  assert.ok(Array.isArray(definitionProblems(def)));
});
test("Q-3351: a dependent matching the blank value survives the settle pass", () => {
  const def = base([
    { id: "ctrl", type: "short", label: "Control" },
    { id: "dep", type: "short", label: "Dependent", showIf: { question: "ctrl", equals: "" } },
  ]);
  const out = validateAnswers(def, { ctrl: "", dep: "Kept words" });
  assert.equal(out.answers.dep, "Kept words");
  assert.ok(visibility(def, out.answers).questions.has("dep"), "the renderer's reading agrees");
  assert.ok(visibility(def, {}).questions.has("dep"), "an omitted blank reads as blank");
});
