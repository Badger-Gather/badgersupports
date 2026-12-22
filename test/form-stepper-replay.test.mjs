/* Q-2551 (P18-19, P18-49, P18-50) — three form.js minors kept by source scan,
   in the manner of test/fetch-deadlines.test.mjs (the stepper, the error
   summary and the send are browser code driven end to end by
   ops/interact-forms.mjs):
   - the stepper must look its headings up at the level the form renders
     (headTag), never a literal "h2";
   - an error-summary link must select the step holding its question;
   - a retry whose answers changed after a send with no answer must take a
     fresh idempotency key, so its receipt cannot disagree with what the
     server stored under the original key. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/form.js"), "utf8");
const stepper = src.slice(src.indexOf("function makeStepper("), src.indexOf("const headTag"));

test("Q-2551: the stepper uses the rendered heading level throughout", () => {
  assert.ok(stepper.length > 0, "stepper found");
  assert.doesNotMatch(stepper, /querySelector\("h2"\)/, "no literal h2 lookup in the stepper");
  assert.match(stepper, /querySelector\(headTag\(form\)\)/, "headings are looked up through headTag");
});

test("Q-2551: an error-summary link selects its question's step", () => {
  const summary = src.slice(src.indexOf("function syncSummary("), src.indexOf("function setFieldError("));
  assert.match(summary, /addEventListener\("click", \(\) => \{ form\._stepper\?\.reveal\(/, "the link reveals the step before the fragment lands");
});

test("Q-2551: changed answers after an unanswered send take a fresh idempotency key", () => {
  assert.match(src, /unanswered && JSON\.stringify\(submitted\) !== JSON\.stringify\(unanswered\)\) \{ idem\.value = newKey\(\)/,
    "the key rotates when the retry's snapshot differs");
  assert.match(src, /catch \{\s*unanswered = submitted;/, "a send with no answer records its snapshot");
});
