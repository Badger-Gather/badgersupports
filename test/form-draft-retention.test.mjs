/* Q-3232 (26 Dec 2026): the on-device form draft keeps the approved retention
   rule — seven days from the first save, edits never extend it, an older draft
   is cleared on the visit that finds it and never restored, and a confidential
   question's answers are never written to the device at all. The browser
   behaviour is exercised in ops/interact-forms.mjs; these tests pin the
   invariants in the shared definition, the published browser definition and
   the client source so a future edit cannot quietly drop one again. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { draftForm, draftExcluded } from "../src/shared/forms.mjs";
import { publicDefinition } from "../src/render/form.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const form = read("src/client/form.js");
const texts = JSON.parse(read("content/text.json")).text;

test("Q-3232: a confidential question's controls are excluded from the draft, by name", () => {
  const def = {
    key: "staff-application",
    sections: [{ id: "s", questions: [
      { id: "name", type: "short" },
      { id: "commitments", type: "long", confidential: true },
      { id: "prefs", type: "rank", confidential: true, allowOther: true, options: [{ id: "a" }, { id: "b" }] },
      { id: "essay", type: "long" },
    ] }],
  };
  assert.equal(draftForm(def), true);
  assert.deepEqual(draftExcluded(def).sort(), ["commitments", "prefs__other", "prefs.a", "prefs.b"].sort());
});

test("Q-3232: the real staff application's confidential commitments answer is never drafted", () => {
  const def = JSON.parse(read("content/forms/staff-application.json"));
  assert.ok(draftExcluded(def).includes("commitments"),
    "staff-application commitments (confidential) must be in the draft exclusion list");
});

test("Q-3232: the browser definition carries the exclusion names and never the confidential flag", () => {
  const def = JSON.parse(read("content/forms/staff-application.json"));
  const pub = publicDefinition(def);
  assert.ok(Array.isArray(pub.noDraft) && pub.noDraft.includes("commitments"));
  assert.doesNotMatch(JSON.stringify(pub), /"confidential":/,
    "the reason for an exclusion never crosses to the browser — only the control names do");
});

test("Q-3232: the client keeps a draft for seven days from its first save, no longer", () => {
  assert.match(form, /const DRAFT_TTL_MS = 7 \* 24 \* 60 \* 60 \* 1000;/,
    "the seven-day limit is a named constant");
  assert.match(form, /if \(draftExpired\(saved\.savedAt\)\) \{ store\.drop\(\); return; \}/,
    "restore drops a past-limit draft instead of applying it");
  assert.match(form, /savedAt = prev && !draftExpired\(prev\.savedAt\) \? prev\.savedAt : new Date\(\)\.toISOString\(\);/,
    "a later save reuses the first-save time only while the draft is within its limit");
  assert.match(form, /const noDraft = new Set\(def\.noDraft \|\| \[\]\);/,
    "the client reads the exclusion names from the published definition");
});

test("Q-3232: the note beside the form states the seven-day limit", () => {
  assert.match(texts["form.draft.note"]?.text || "", /7 days from when you first saved it/,
    "the draft note tells the visitor the limit the code enforces");
});
