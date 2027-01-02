/* PUB-03 regression: a heading-only match shown by the slim tier must survive the
   full tier's arrival. The slim hay is title+headings; the full hay must be a
   superset of it (title+headings+text), or the full tier's filter deletes a
   result the visitor was already reading. The matcher and indexEntry are
   extracted from the shipped source, as in search-adversarial.test.mjs. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const balanced = (src, from, open, close) => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if (src[i] === open) depth++;
    else if (src[i] === close) { depth--; if (!depth) return i; }
  }
  throw new Error("unbalanced from " + from);
};
const headPart = (src) => src.slice(0, src.indexOf("for (const box of")).replace(/^import[^;]+;/gm, "");
const grab = (src, marker, open, close) => {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `extraction: ${marker} not found`);
  const start = src.indexOf(open, at);
  return src.slice(at, balanced(src, start, open, close) + 1);
};

const searchSrc = read("../src/client/search.js");
const S = new Function(`${headPart(searchSrc)}; return { words, stemOf, hitsWord };`)();
const indexEntry = new Function("words", "stemOf", "return " + grab(searchSrc, "const indexEntry = ", "{", "}").replace(/^const indexEntry = /, ""))(S.words, S.stemOf);

/* A page whose only trace of the query word is a heading. */
const page = { path: "/example/", title: "Example Page", heads: "Quietroom bookings", text: "Body words about something else entirely." };

test("a heading-only match survives the full tier's arrival (PUB-03)", () => {
  const slim = indexEntry(page, true);
  const full = indexEntry(page, false);
  assert.ok(S.hitsWord("quietroom", slim.hay, slim.haySet), "the slim tier matches the heading-only word");
  assert.ok(S.hitsWord("quietroom", full.hay, full.haySet), "the full tier still matches the heading-only word — the result does not go backwards");
});

test("the full tier's haystack is a superset of the slim tier's (PUB-03)", () => {
  const slim = indexEntry(page, true);
  const full = indexEntry(page, false);
  for (const w of slim.haySet) assert.ok(full.haySet.has(w), `slim word "${w}" is in the full haystack`);
  assert.ok(full.haySet.has("body"), "the full tier also carries the body words");
});
