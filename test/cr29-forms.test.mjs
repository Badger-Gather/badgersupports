/* CR29 (CodeRabbit final review, Public PR #30) — four forms.mjs corrections:
   P30-6 the delivery-form walk returns diagnostics instead of throwing on a
   non-array questions value; P30-7 a condition operand written as a JSON number
   matches the cleaned (string) answer; P30-8 question maps read own properties
   only, so an id like "constructor" is an ordinary unanswered question;
   P30-9 a full supported links answer fits the raw bound for its question. */

import test from "node:test";
import assert from "node:assert/strict";
import { definitionProblems, validateAnswers, visibility, conditionHolds } from "../src/shared/forms.mjs";

const base = (questions, extra = {}) => ({
  schema: "bss.form/1", key: "test-form", version: 1, title: "Test form", state: "closed", closedMessage: "Closed.",
  sections: [{ id: "main", title: "Main", questions }],
  ...extra,
});

test("P30-6: a delivery form with a non-array questions value returns diagnostics, never throws", () => {
  const def = { ...base([]), key: "email-list", sections: [{ id: "main", title: "Main", questions: {} }] };
  const problems = definitionProblems(def);
  assert.ok(Array.isArray(problems) && problems.length > 0, "diagnostics are returned");
  assert.ok(problems.some((p) => p.code === "delivery-required" && p.at === "email"), "the missing delivery question is named");
});

test("P30-7: a numeric condition operand matches the cleaned string answer", () => {
  assert.equal(conditionHolds({ question: "count", equals: 2 }, { count: "2" }), true);
  assert.equal(conditionHolds({ question: "count", in: [2, 3] }, { count: "3" }), true);
  assert.equal(conditionHolds({ question: "count", equals: 2 }, { count: "4" }), false);
  const def = base([
    { id: "count", type: "number", label: "How many", required: true },
    { id: "detail", type: "short", label: "Tell us more", required: true, showIf: { question: "count", equals: 2 } },
  ]);
  const missing = validateAnswers(def, { count: "2" });
  assert.equal(missing.errors.detail, "required", "the follow-up is live, so its required error stands");
  const given = validateAnswers(def, { count: "2", detail: "Two of us" });
  assert.equal(given.ok, true);
  assert.equal(given.answers.detail, "Two of us");
});

test("P30-8: a question id naming a prototype member reads as an ordinary blank", () => {
  const def = base([
    { id: "constructor", type: "short", label: "Optional note" },
    { id: "follow", type: "short", label: "Follow-up", required: true, showIf: { question: "constructor", equals: "" } },
  ]);
  const vis = visibility(def, {});
  assert.ok(vis.questions.has("follow"), "the follow-up conditioned on the blank is live");
  const result = validateAnswers(def, {});
  assert.equal(result.errors.follow, "required", "the required error is not lost to the prototype chain");
  assert.equal(Object.hasOwn(result.answers, "constructor"), false, "no inherited value is carried as an answer");
  const boxes = base([{ id: "toString", type: "checkboxes", label: "Pick", options: [{ id: "a", label: "A" }] }]);
  assert.doesNotThrow(() => validateAnswers(boxes, {}), "a checkboxes question named toString validates");
});

test("P30-9: the maximum supported links answer validates as one string", () => {
  const link = `https://example.com/${"a".repeat(1900)}`;
  const answer = Array.from({ length: 10 }, () => link).join("\n");
  assert.ok(answer.length > 16384, "the fixture answer exceeds the single-value bound");
  const def = base([{ id: "links", type: "links", label: "Links", required: true, maxLinks: 10 }]);
  const result = validateAnswers(def, { links: answer });
  assert.equal(result.ok, true, `the full links answer is accepted (errors: ${JSON.stringify(result.errors)})`);
  assert.equal(result.answers.links.length, 10);
});
