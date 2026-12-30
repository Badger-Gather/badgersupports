/* Q-3499: the barrier-report process document (docs/ACCESSIBILITY-BARRIER-REPORTS.md)
   keeps apart what the published statements promise and the internal targets
   beyond them, and it carries the escalation path the statements promise.
   These are source checks over the document's own words: a future edit that
   blends the two again, or drops the escalation route, fails here. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const doc = fs.readFileSync(path.join(ROOT, "docs", "ACCESSIBILITY-BARRIER-REPORTS.md"), "utf8");

test("Q-3499: the published promise is stated as an aim, in the statement's words", () => {
  assert.match(doc, /aim to reply within 2 business days/, "the reply standard carries the published 'aim to' wording");
  assert.match(doc, /provide the content another way, within 10 business days/, "the fix standard carries the published wording");
  assert.ok(!/\*\*Reply within 2 business days\*\*/.test(doc), "the standard is not restated as a flat commitment");
});

test("Q-3499: the same-day rule is labelled an internal target, not a published promise", () => {
  const at = doc.indexOf("same day");
  assert.ok(at >= 0, "the same-day rule is present");
  const around = doc.slice(Math.max(0, at - 400), at + 400);
  assert.match(around, /internal/i, "the same-day rule is marked internal where it stands");
  assert.match(doc, /never quoted to a reporter as a promise/, "the document bars quoting a target as a promise");
});

test("Q-3499: the escalation path the statements promise is defined", () => {
  assert.match(doc, /## Escalation/, "an escalation section stands in the document");
  const section = doc.slice(doc.indexOf("## Escalation")).replace(/\s+/g, " ");
  assert.match(section, /accessibility@badgersupports\.org/, "the escalation is asked for at the address the statements name");
  assert.match(section, /request an accessibility escalation/, "the route is the statement's own: ask for an accessibility escalation");
  assert.match(section, /sites' owner takes the escalation/, "who takes an escalation is named");
  assert.match(section, /log entry records the escalation/, "the escalation is recorded in the log");
});
