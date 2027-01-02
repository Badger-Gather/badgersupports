/* PUB-L10 — staff panels keep their content on a revisit: the standing
   content stays, "Refreshing…" shows beside the heading, the new content
   swaps in only when its response lands, unsaved edits are never discarded
   by a refresh, and an older response never replaces newer work.
   Source-shape scans for the browser module, in the manner of
   test/q3305-search-address-first.test.mjs; behaviour in a real browser is
   ops/interact-staff.mjs. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const src = read("src/client/staff.js");
const count = (s, needle) => s.split(needle).length - 1;

test("PUB-L10: the shared panel refresh keeps content, sequences responses and guards edits", () => {
  const start = src.indexOf("function panelRefresh(");
  assert.ok(start >= 0, "the panel refresh helper exists");
  const helper = src.slice(start, src.indexOf("\nfunction ", start + 1) > start ? src.indexOf("\nfunction ", start + 1) : src.indexOf("\n/*", start + 1));
  assert.match(helper, /t\("staff\.refreshing"\)/, "the Refreshing… line comes from the text table");
  assert.match(helper, /if \(has\) note\.hidden = false/, "the note shows only on a revisit, when content already stands");
  assert.match(helper, /if \(mine !== seq\) return false/, "a response older than the newest request for the panel is dropped");
  assert.match(helper, /v\.length === snap\.length && v\.every\(\(x, i\) => x === snap\[i\]\)/, "a landing response is dropped while the panel's controls hold unsaved changes");
  assert.match(helper, /addEventListener\("submit", \(\) => \{ snap = values\(\); \}, true\)/, "submitting a form in the panel marks its values as the ones being saved, not as unsaved edits");
});

test("PUB-L10: every panel that blanks its body on first load goes through the helper on revisit", () => {
  assert.ok(count(src, "panelRefresh(section,") >= 10,
    `forms, programs, pages, settings, rooms, events, ribbons, versions, callers and rights panels use it (found ${count(src, "panelRefresh(section,")})`);
  assert.ok(count(src, "panel.begin()") + count(src, "panel.begin();") >= 10, "each panel load takes a sequence number");
  assert.ok(count(src, "panel.land(") >= 10, "each panel load checks its sequence and edits before applying");
  assert.ok(count(src, 'el("p", { textContent: t("staff.pages.loading") })') >= 7, "first loads still open on the existing loading line (seven panel bodies, plus the sections list's own loading line)");
  assert.ok(count(src, 't("staff.pages.loading")') >= 8, "every first-load loading line is still drawn from the text table");
  assert.ok(count(src, 'el("p", { textContent: t("staff.rights.loading") })') >= 1, "the rights panel keeps its own first-load line");
});

test("PUB-L10: the delivery pop-up and the sections box keep their standing content", () => {
  assert.match(src, /detailBox\.hasContent && detailBox\.shownFor === f/, "the pop-up blanks only on a first opening or for another form");
  assert.match(src, /detailBox\.seq !== mine/, "a superseded delivery read is dropped");
  assert.match(src, /const revisit = shownFor === p && !!now;/, "the sections box treats a re-showing of the same page as a revisit");
  assert.match(src, /await load\(null, revisit \? captureDraft\(\) : null\)/, "a sections revisit carries the editor's draft over the fresh state");
});

test("PUB-L10: the Refreshing… wording is in the text table", () => {
  const registry = JSON.parse(read("content/text.json"));
  assert.equal(registry.text["staff.refreshing"].text, "Refreshing…");
});
