/* Q-2681 (P19-56): the staff Try again run is scoped by the caller's forms for
   the ingest, receipt, notice and backup kinds, but the rights-mail queue is
   global, not a form. A form-scoped retry must neither force rights mail out
   of back-off nor receive its totals; only an unscoped run (forms null)
   carries rights mail, as before. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "netlify/lib/deliver.mjs"), "utf8");
const forced = src.slice(src.indexOf("const receiptsR"), src.indexOf("} finally", src.indexOf("const receiptsR")));

test("Q-2681: a form-scoped forced run never calls deliverRightsMail", () => {
  assert.match(forced, /forms === null \? await deliverRightsMail\(\{ limit, force: true \}\) : null/,
    "rights mail is forced only on an unscoped run");
  assert.ok(!/const rightsR = await deliverRightsMail/.test(forced),
    "no unconditional forced rights-mail call remains in the forced run");
});

test("Q-2681: a form-scoped forced run neither counts nor reports rights mail", () => {
  assert.match(forced, /\.\.\.\(rightsR \? \[rightsR\] : \[\]\)/, "the sent/failed totals include rights mail only when it ran");
  assert.match(forced, /\.\.\.\(rightsR \? \{ rightsMail: rightsR \} : \{\}\)/, "the rightsMail breakdown is returned only when it ran");
  assert.ok(!/backup: backupR, rightsMail: rightsR/.test(forced), "no unconditional rightsMail field remains in the forced reply");
});
