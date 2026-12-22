/* Q-2672 (P19-46): htmlTemplates must handle regular-expression literals
   before string delimiters — a quote inside a regex must not be treated as
   a string opener that swallows later templates. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlTemplates } from "../ops/editable.mjs";

test("Q-2672: a quote inside a regex literal does not hide a later html template", () => {
  const src = "const re = /'/g;\nconst x = html`<p>Hello</p>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<p>Hello</p>"]);
});

test("Q-2672: a character class and escaped slash in a regex are skipped whole", () => {
  const src = "const re = /[/\\\"]+/;\nconst y = html`<span>World</span>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<span>World</span>"]);
});

test("Q-2672: division after an operand is not mistaken for a regex", () => {
  const src = "const n = a / b;\nconst z = html`<em>After</em>`;\n";
  assert.deepEqual(htmlTemplates(src), ["<em>After</em>"]);
});
