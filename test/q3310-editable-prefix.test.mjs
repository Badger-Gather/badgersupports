/* Q-3310: dynamically referenced key families (t(`family.${x}`)) were checked
 * only for existence in the registry, never against CLIENT_TEXT, so a client
 * file could use a family the page is never sent and the report still passed.
 * The fixture is the pure delivery predicate editableReport now applies to
 * every client file's prefixes, plus the real report over this tree, whose
 * client files' families are all delivered. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { editableReport, prefixSent } from "../ops/editable.mjs";

test("Q-3310: an undelivered dynamic key family is not sent", () => {
  assert.equal(prefixSent("undelivered.family.", ["other.*", "exact.key"]), false);
  assert.equal(prefixSent("undelivered.family.", []), false);
});

test("Q-3310: a family covered by an equal or ancestor wildcard is sent", () => {
  assert.equal(prefixSent("form.status.", ["form.status.*"]), true, "equal wildcard");
  assert.equal(prefixSent("form.status.detail.", ["form.status.*"]), true, "ancestor wildcard covers a sub-family");
  assert.equal(prefixSent("staff.pages.error.", ["staff.*"]), true, "a broad wildcard covers the family");
});

test("Q-3310: an exact key or a narrower wildcard does not deliver a family", () => {
  assert.equal(prefixSent("form.status.", ["form.status.one"]), false, "one exact key is not the family");
  assert.equal(prefixSent("form.", ["form.status.*"]), false, "a narrower wildcard is not the family");
});

test("Q-3310: the real editable report names no undelivered family on this tree", () => {
  const r = editableReport();
  const undelivered = r.problems.filter((p) => p.includes("does not send that family"));
  assert.deepEqual(undelivered, [], `every client family in the tree is delivered:\n${r.problems.join("\n")}`);
});
