/* CR29 (CodeRabbit final review, Public PRs #27–#29) — cluster E: client-side
   editor, forms and staff fixes. Unit tests where the module is importable
   (text block, form render); source-shape tests for the browser modules, in
   the style of test/q3288-notes-conflict.test.mjs. Nobody in this file is a
   real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText, makeT } from "../src/shared/text.mjs";
import { renderForm } from "../src/render/form.mjs";
import { loadContent } from "../ops/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const registry = JSON.parse(read("content/text.json"));
const ctx = (data = {}) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20", builtPaths: ["/about/", "/badger/", "/b/", "/alpha/"] });
const occurrences = (s, needle) => s.split(needle).length - 1;

test("P28-21: a link named in two parts of one paragraph is spliced in once", () => {
  const out = String(renderBlock({ id: "b-x", type: "text", title: "Words", body: ["Alpha B Alpha"], links: [{ label: "B", href: "/b/" }, { label: "Alpha", href: "/alpha/" }] }, ctx()));
  assert.equal(occurrences(out, 'href="/alpha/"'), 1, "the Alpha link stands once, not once per part");
  assert.equal(occurrences(out, 'href="/b/"'), 1, "the B link stands once");
  assert.ok(!out.includes("more-links"), "both links were used inline, so no pill row stands");
});

test("P28-22: the era variant splices named links into its paragraphs; only unused links stand as pills", () => {
  const out = String(renderBlock({ id: "b-era", type: "text", title: "2020 — The First Year", variant: "era",
    body: ["Badger Supports began small. Then it grew."],
    links: [{ label: "Badger Supports", href: "/about/" }, { label: "Elsewhere", href: "/badger/" }] }, ctx()));
  assert.match(out, /<p class="era-lead"><a[^>]*href="\/about\/"/, "the lead carries its named link inline");
  assert.equal(occurrences(out, 'href="/about/"'), 1, "the named link is not repeated as a pill");
  assert.equal(occurrences(out, 'href="/badger/"'), 1, "the unused link stands as the one pill");
});

test("P28-23: a preview form's Send control renders disabled; a live form's does not", () => {
  const c = loadContent({ edits: {} });
  const t = makeT(c.text);
  const def = c.forms["workshop-request"];
  const preview = String(renderForm(def, { t, preview: true }));
  assert.match(preview, /<button type="submit" class="btn" data-submit disabled>/, "the preview Send cannot natively submit");
  const live = String(renderForm(def, { t }));
  assert.match(live, /<button type="submit" class="btn" data-submit>/, "the live Send renders enabled as before");
  const form = read("src/client/form.js");
  assert.match(form, /if \(preview && submit\) submit\.disabled = false;/, "enhance() enables the preview Send once its handler is installed");
});

test("P27-21 + P29-8: the send-success drop is instance-owned and a failed drop reaches the confirmation", () => {
  const form = read("src/client/form.js");
  assert.match(form, /const draftGone = draft \? draft\.drop\(\) : true;/, "the drop's result is read on a successful send");
  assert.match(form, /if \(!draftGone && host && seat >= 0\) \{[\s\S]*?form\.draft\.clearFailed[\s\S]*?draft\.forceDrop\(\)/, "a failed drop puts the draft-clear warning and its clear control on the confirmation panel");
  assert.match(form, /let instance = null;/, "the draft instance token is held per tab");
  assert.match(form, /store\.write\(\{ version: def\.version, savedAt, answers, instance: fresh \}\)/, "the instance is written with the record");
  assert.match(form, /drop: \(\) => remove\(true\), forceDrop: \(\) => remove\(false\)/, "lifecycle drops are owned-only; the explicit clear is not");
  assert.match(form, /if \(saved\.version !== def\.version\) \{ if \(!saved\.instance\) store\.drop\(\); return; \}/, "a version-mismatch drop leaves another tab's instance in place");
});

test("P28-19: enhance() seeds the shown-error record from server-rendered markup, sharing swapForm()'s seeding", () => {
  const form = read("src/client/form.js");
  assert.match(form, /function seedShownErrors\(next\) \{/, "one shared seeding function stands");
  assert.match(form, /seedShownErrors\(next\);\n  enhance\(next/, "swapForm seeds through it");
  assert.match(form, /form\.noValidate = true;\n  seedShownErrors\(form\);/, "enhance() seeds it on first load");
});

test("P29-19: a new file selection clears the previous file name with the file id", () => {
  const form = read("src/client/form.js");
  assert.match(form, /id\.value = "";\n    \/\* The name goes with the id:[\s\S]*?delete box\.dataset\.fileName;/, "dataset.fileName is deleted alongside the id clearing");
});

test("P27-40 + P27-41: the calendar opens on Chicago's month and a day press moves focus into the list", () => {
  const src = read("src/client/campus-events.js");
  assert.match(src, /new Date\(`\$\{dayKey\.format\(new Date\(\)\)\}T12:00:00Z`\)/, "the initial month derives from the Chicago day key, not the UTC month");
  assert.match(src, /setView\("list"\); render\(\); count\.focus\(\{ preventScroll: true \}\);/, "after a day press, focus lands on the result count in the list view");
});

test("P27-44: the email popup is shown without showModal, so the Safety Exit stays live in one press", () => {
  const src = read("src/client/email.js");
  assert.ok(!src.includes("pop.showModal()"), "the popup never opens as a modal");
  assert.match(src, /pop\.show\(\);/, "the popup opens non-modally");
  assert.match(src, /pop\.addEventListener\("keydown", \(e\) => \{ if \(e\.key === "Escape"\) pop\.close\(\); \}\);/, "Escape still closes the non-modal popup");
});

test("P27-52 + P27-53: workshops guard the fragment decode and follow hashchange", () => {
  const src = read("src/client/workshops.js");
  assert.match(src, /try \{ hashId = location\.hash \? decodeURIComponent\(location\.hash\.slice\(1\)\) : ""; \} catch \{ return -1; \}/, "a malformed fragment names no panel instead of throwing");
  assert.match(src, /window\.addEventListener\("hashchange", \(\) => \{/, "a hashchange listener selects the new fragment's panel");
});

test("P27-46: replacing the resources list re-points the dialog opener to the same resource's new summary", () => {
  const src = read("src/client/resources.js");
  assert.match(src, /const openerId = dialogOpener\?\.closest\?\.\("\[data-res\]"\)\?\.dataset\.res \|\| null;/, "the opener's resource id is recorded before the swap");
  assert.match(src, /dialogOpener = card\?\.querySelector\("\.res-more > summary"\) \|\| list\.querySelector\("\.res-more > summary"\) \|\| null;/, "the opener is re-pointed to the new summary or a connected fallback");
});

test("P27-47 (tier-2, staff sign-in): the signed-out branch of check() clears the retry note", () => {
  const src = read("src/client/staff-signin.js");
  assert.match(src, /else \{ before\("signIn"\); note\(""\); \}/, "a completed signed-out check clears the checking note");
});

test("P29-17 + P28-18 + P29-28: edit.js field baselines, discard prompt visibility and the note-click recheck", () => {
  const src = read("src/client/edit.js");
  assert.match(src, /d\.status\.hidden = false;\n  d\.actions\.hidden = false;\n  d\.original\.hidden = false;/, "showEntry initialises the three hidden flags before recording the baseline");
  const ask = src.slice(src.indexOf("const askEditDiscard"), src.indexOf("cancel.addEventListener"));
  assert.match(ask, /showField\(\);\n    const keep/, "askEditDiscard restores the field view before writing the prompt");
  const guard = src.slice(src.indexOf("Switching targets with unsaved words"), src.indexOf("showEntry(entry, from);"));
  assert.match(guard, /showField\(\);\n    d\.status\.replaceChildren/, "the open() switch guard restores the field view before writing the prompt");
  const click = src.slice(src.indexOf("async function noteClick"), src.indexOf("/* The page's name for a note"));
  assert.match(click, /fingerprint: await fingerprintOf\(elm\),\n  \};\n  \/\* The mode is rechecked after the wait:[\s\S]*?if \(!notesOn \|\| !editing\) return;/, "noteClick rechecks the mode after the fingerprint await");
});

test("P27-48: a successful refresh updates me.waiting and the waiting-count line", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /me\.waiting = r\.body\.waiting;\n    line\.textContent = me\.waiting \?/, "the refresh handler carries the reply's waiting count into the line");
});

test("P27-49: a pages save snapshots open drawers and restores them across the redraw", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /const snapshotDrawers = \(exceptButton\) => \{/, "drawers are snapshotted before the redraw");
  assert.match(src, /const snaps = snapshotDrawers\(button\);\n    problem\.hidden = true;/, "send() snapshots before load() redraws");
  assert.match(src, /await load\(\);\n    restoreDrawers\(snaps\);/, "the drawers are restored after the redraw");
  assert.match(src, /drawer\.dataset\.opener = lastOpener;/, "a drawer remembers the action that opened it");
});

test("P27-51: the versions restore checks publication errors before announcing success", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /back\.status === 200 && \(back\.body\.publishError \|\| back\.body\.purgeError \|\| back\.body\.searchIndexError\)/, "the restore reply's error fields are checked on a 200");
});

test("P28-20: the rights card renders unknownRefs on their own labelled line, with its text key standing", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /req\.outcome\.unknownRefs[\s\S]*?staff\.rights\.unknownLine/, "unknownRefs render beside deliveredRefs under the new key");
  assert.ok(registry.text["staff.rights.unknownLine"], "the unknownLine key stands in the text catalogue");
  assert.ok(registry.text["staff.rights.deliveredLine"], "the deliveredLine key still stands beside it");
});

test("P27-64: a same-event 409 shows the newer event beside the draft and offers both choices", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /const mineChanged = !!\(ev\?\.id && fresh && JSON\.stringify\(fresh\) !== startedRecord\);/, "a same-event change is told apart from another event's");
  assert.match(src, /if \(mineChanged\) showConflict\(fresh\);/, "the same-event conflict shows the recovery, not the plain line");
  assert.match(src, /if \(conflictFresh\) \{ seenVersion = list\.version; conflictFresh = null; \}/, "pressing Save again after the conflict adopts the fresh version — the explicit overwrite");
  assert.match(src, /useNewer\.addEventListener\("click", \(\) => \{ open = eventForm\(fresh\); draw\(\); open\.first\.focus\(\); \}\);/, "the newer version can be taken instead of the draft");
  for (const key of ["staff.events.conflictMine", "staff.events.conflictNewer", "staff.events.conflictUseNewer"]) assert.ok(registry.text[key], `${key} stands in the text catalogue`);
});
