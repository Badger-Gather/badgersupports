import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../src/client/form.js", import.meta.url), "utf8");
test("Q-3316: swapForm seeds _shownErrors from the replacement markup's shown errors", () => {
  assert.match(src, /next\._shownErrors = \{\}/);
  assert.match(src, /next\.querySelectorAll\("\.field\.has-error"\)/);
});
test("Q-3316: a rate-limited reply keeps the submitted snapshot for the retry comparison", () => {
  assert.match(src, /unanswered = body\?\.error === "rate\.limited" \? submitted : null/);
});
