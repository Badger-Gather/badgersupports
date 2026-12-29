/* Q-3120: ops/editable.mjs readCode() treated every word, including
   `return`, as an operand, so `return /'/g;` skipped the regex branch,
   treated the regex's quote as a string opener, and could swallow a later
   html template. Expression-start keywords such as `return` are now
   recognised, so the regex branch is taken after them. The Q-2672 cases
   (regex after assignment, division after an operand) keep working. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlTemplates } from "../ops/editable.mjs";

test("Q-3120: a regex after return does not hide a later html template", () => {
  const src = "function clean(s) { return s.replace(/'/g, \"\"); }\nconst x = html`<p>Hello</p>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<p>Hello</p>"]);
});

test("Q-3120: the return form and the assignment form both return their templates", () => {
  const returned = "function f() { return /'/g; }\nfunction g() { return html`<p>Returned</p>`; }\n";
  assert.deepEqual(htmlTemplates(returned), ["<p>Returned</p>"], "a template returned after a regex that follows return is found");
  const assigned = "const re = /'/g;\nconst x = html`<p>Assigned</p>`;\n";
  assert.deepEqual(htmlTemplates(assigned), ["<p>Assigned</p>"], "the assignment form Q-2672 covered still works");
});

test("Q-3120: a regex after other expression-start keywords is taken as a regex", () => {
  const src = "const ok = typeof /'/g === \"object\";\nconst x = html`<span>World</span>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<span>World</span>"]);
});

test("Q-3120: division after a returned operand is not mistaken for a regex", () => {
  const src = "function f(a, b) { return a / b; }\nconst z = html`<em>After</em>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<em>After</em>"]);
});
