/* Q-2569 (P18-9, P18-42) — definitionProblems must return its diagnostics, not
   throw, when a collection's shape has already failed; and withResources must
   offer only the resources the viewer itself would show. */

import test from "node:test";
import assert from "node:assert/strict";
import { definitionProblems, withResources } from "../src/shared/forms.mjs";

const base = (questions) => ({
  schema: "bss.form/1", key: "test-form", version: 1, title: "Wall note", state: "closed", closedMessage: "Closed.",
  sections: [{ id: "main", title: "Main", questions }],
});

test("Q-2569: a non-array collection returns its diagnostic instead of throwing", () => {
  const defs = [
    base([{ id: "note", type: "choice", label: "Pick", required: true, options: { 0: { id: "a", label: "A" } } }]),
    base([{ id: "note", type: "resource", label: "Pick", required: true, resources: { id: "x" } }]),
    { ...base([]), sections: [{ id: "main", title: "Main", questions: { id: "note" } }] },
    base([
      { id: "first", type: "choice", label: "First", options: [{ id: "a", label: "A" }] },
      { id: "note", type: "long", label: "Note", showIf: { question: "first", in: { bad: true } } },
    ]),
  ];
  for (const def of defs) {
    const problems = definitionProblems(def);
    assert.ok(Array.isArray(problems) && problems.length > 0, "problems are returned, not thrown");
  }
  const codes = definitionProblems(defs[0]).map((p) => p.code);
  assert.ok(codes.includes("options-missing"), "the shape failure itself is the recorded diagnostic");
});

test("Q-2569: withResources offers only viewer-visible resources", () => {
  const def = base([{ id: "note", type: "resource", label: "Pick", required: true }]);
  const out = withResources(def, [
    { id: "own", name: "Own" },
    { id: "ok", name: "Approved", source: { kind: "kb", status: "approved" } },
    { id: "held", name: "Held back", source: { kind: "kb", status: "pending" } },
    { id: "ext", name: "External", source: { kind: "other" } },
  ]);
  const offered = out.sections[0].questions[0].resources.map((r) => r.id);
  assert.deepEqual(offered.sort(), ["ok", "own"], "a sourced record is offered only under its approval, as in the viewer");
});
