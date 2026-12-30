/* Q-3307: (1) formSwitch and formSettings clear the form's CDN tags through
 * clearTags — the delayed second clear the other save paths use — not
 * purgeTags directly. (2) The wording/settings coordination (settings
 * validated and the version conflict refused before the wording write to
 * Connect) already stands on this tree; this file pins its ordering so a
 * later edit cannot silently move the wording write back ahead of the
 * checks. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "netlify/lib/router.mjs"), "utf8");
const between = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));

test("Q-3307: formSwitch clears through clearTags with the request context", () => {
  const fn = between("async function formSwitch", "/* The programs with the state of the forms");
  assert.match(fn, /async function formSwitch\(req, \[key\], context, who\)/);
  assert.match(fn, /await clearTags\(context, await formTags\(key\)\)/);
  assert.doesNotMatch(fn, /await purgeTags\(/, "no direct purge remains in formSwitch");
});

test("Q-3307: formSettings clears through clearTags with the request context", () => {
  const fn = between("async function formSettings", "async function editSourceRoute");
  assert.match(fn, /async function formSettings\(req, \[key\], context, who\)/);
  assert.match(fn, /await clearTags\(context, await formTags\(key\)\)/);
  assert.doesNotMatch(fn, /await purgeTags\(/, "no direct purge remains in formSettings");
});

test("Q-3307: the settings checks still run before the wording write", () => {
  const fn = between("async function formSettings", "async function editSourceRoute");
  const validateAt = fn.indexOf("validateFormSettings(body)");
  const versionAt = fn.indexOf('throw new HttpError(409, "settings.conflict")');
  const wordsAt = fn.indexOf("await saveStaffWords(key, words, who)");
  assert.ok(validateAt > -1 && versionAt > validateAt && wordsAt > versionAt,
    "validation, then the version-conflict refusal, then the wording write");
});
