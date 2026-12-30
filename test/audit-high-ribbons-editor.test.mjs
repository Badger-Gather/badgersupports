/* The Ribbons part of the staff page (src/client/staff.js): registered as a view but,
   before this, in no sidebar group and in no overview card, so no account could reach
   it; and its rows carried a ribbon's sources through a save unseen, so a ribbon added
   there — sent with no sources — was refused by the set's own rule (a coloured ribbon
   needs at least one source) every time. Source-shape tests for the browser module, in
   the style of test/cr29-client.test.mjs; the end-to-end save is proven against the dev
   server in the build record. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const staff = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));

test("the Ribbons view stands in the sidebar's website group", () => {
  assert.ok(staff.includes('["staff.nav.group.website", ["pages", "words", "ribbons", "versions"]]'),
    "ribbons is grouped with the website views, so the sidebar draws it");
});

test("the overview names the Ribbons and Program Requests views, with their lines", () => {
  assert.ok(staff.includes('ribbons: "staff.ribbons.title"'), "the overview's titles carry the Ribbons view");
  assert.ok(staff.includes('programs: "staff.programs.title"'), "and the Program Requests view");
  assert.ok(staff.includes('ribbons: t("staff.overview.tool.ribbons")'), "the Ribbons card has its line");
  assert.ok(staff.includes('programs: t("staff.overview.tool.programs")'), "the Program Requests card has its line");
});

test("a ribbon's sources are edited in its row, and a save sends what the editor holds", () => {
  assert.ok(staff.includes('t("staff.ribbons.references.add")'), "a row can gain a source");
  assert.ok(staff.includes('t("staff.ribbons.references.remove")'), "and lose one");
  assert.ok(staff.includes("references: f.readRefs()"), "collect reads the sources from the row's own boxes");
  assert.ok(!staff.includes("references: r.references || [] };"), "no source travels through a save unseen any longer");
});

test("the words the editor gained are in the site's text, in the staff group", () => {
  for (const key of ["staff.ribbons.field.references", "staff.ribbons.help.references", "staff.ribbons.references.label",
    "staff.ribbons.references.href", "staff.ribbons.references.add", "staff.ribbons.references.remove",
    "staff.overview.tool.ribbons", "staff.overview.tool.programs"]) {
    assert.equal(registry.text[key]?.group, "staff", `${key} is carried as staff text, editable in the site's own editor`);
    assert.ok(registry.text[key]?.text, `${key} has its words`);
  }
});
