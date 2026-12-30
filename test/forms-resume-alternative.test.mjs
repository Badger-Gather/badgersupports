/* Q-3230 / Q-3231: the applications advertise an Alternative Submission(s)
   field beside the required resume upload. An applicant who fills that
   field instead of uploading must be able to submit; an applicant who
   does neither must still be stopped. Nobody in this file is a real
   person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { definitionProblems, validateAnswers, readRaw, questionById } from "../src/shared/forms.mjs";

const load = (k) => JSON.parse(fs.readFileSync(new URL(`../content/forms/${k}.json`, import.meta.url)));
const SOME_ID = "A".repeat(32);

test("volunteer application: the advertised resume alternative is submittable on its own (Q-3230)", () => {
  const def = load("volunteer-application");
  assert.deepEqual(definitionProblems(def), []);
  assert.equal(questionById(def, "resume").requiredUnless, "alt_links");
  const withAlt = validateAnswers(def, readRaw(def, { alt_links: "https://drive.google.com/example-resume" }));
  assert.equal(withAlt.errors.resume, undefined, "alternative filled: no resume error");
  const withNeither = validateAnswers(def, readRaw(def, {}));
  assert.equal(withNeither.errors.resume, "required", "neither given: resume still required");
  const withUpload = validateAnswers(def, readRaw(def, { resume: SOME_ID }));
  assert.equal(withUpload.errors.resume, undefined, "upload given: behaves as before");
});

test("a requiredUnless naming no real question is a definition problem (Q-3230)", () => {
  const def = load("volunteer-application");
  const broken = JSON.parse(JSON.stringify(def));
  questionById(broken, "resume").requiredUnless = "no_such_question";
  assert.ok(definitionProblems(broken).some((p) => p.code === "required-unless-target"));
});

test("staff application: the advertised resume alternative is submittable on its own (Q-3231)", () => {
  const def = load("staff-application");
  assert.deepEqual(definitionProblems(def), []);
  assert.equal(questionById(def, "resume").requiredUnless, "alt_links");
  const withAlt = validateAnswers(def, readRaw(def, { alt_links: "https://drive.google.com/example-resume" }));
  assert.equal(withAlt.errors.resume, undefined, "alternative filled: no resume error");
  const withNeither = validateAnswers(def, readRaw(def, {}));
  assert.equal(withNeither.errors.resume, "required", "neither given: resume still required");
  const withUpload = validateAnswers(def, readRaw(def, { resume: SOME_ID }));
  assert.equal(withUpload.errors.resume, undefined, "upload given: behaves as before");
});
