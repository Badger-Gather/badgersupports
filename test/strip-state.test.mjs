/* The announcement strip's state line in the edit box (combine candidate 9, 3 Dec 2026): the box
   already holds the strip's switch and dates as values, but nothing said whether the strip is on.
   The server now flags the strip's entries (netlify/lib/edits.mjs, stripPrefixes) so the box can
   state it from those same values (src/client/edit.js). Nothing else about an entry changes, and
   no other section is flagged. Built once from the shipped content, like published.test.mjs. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { freshPglite, useAdapter } from "../netlify/lib/db.mjs";
import { editEntry, editSource, saveEdit } from "../netlify/lib/edits.mjs";

const OUT = path.join(ROOT, "local", "test-build-strip-state");
await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20", edits: {} });
const SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server", "server.json"), "utf8"));

useAdapter(await freshPglite());
useContent(SERVER);
useStore(memoryStore());

const PAGES = SERVER.render.floor.pages;
const stripPage = PAGES.find((p) => (p.blocks || []).some((b) => b.type === "announcement"));
const stripBlock = stripPage.blocks.find((b) => b.type === "announcement");
const PREFIX = `page:${stripPage.id}:${stripBlock.id}/`;
const TEXT = `${PREFIX}text`;
const ENABLED = `${PREFIX}enabled`;
const plainPage = PAGES.find((p) => p.id !== stripPage.id && (p.blocks || []).length && !(p.blocks || []).some((b) => b.type === "announcement"));

test("the strip's words and values are flagged, and nothing else is", async () => {
  const entries = await editSource(stripPage.id);
  const byTarget = new Map(entries.map((e) => [e.target, e]));
  assert.equal(byTarget.get(TEXT)?.strip, true, "the strip's words carry the flag");
  assert.equal(byTarget.get(ENABLED)?.strip, true, "the strip's switch carries the flag");
  for (const e of entries) {
    if (!e.target.startsWith(PREFIX)) assert.equal(e.strip, undefined, `no flag outside the strip: ${e.target}`);
  }
  const other = entries.find((e) => e.target.startsWith(`page:${stripPage.id}:`) && !e.target.startsWith(PREFIX));
  assert.ok(other, "the page has another section to compare");
  assert.equal(other.strip, undefined, "another section on the same page is not flagged");
});

test("a page with no announcement strip has no flagged entries", async () => {
  const entries = await editSource(plainPage.id);
  assert.ok(entries.length, "the page has entries");
  assert.ok(entries.every((e) => e.strip === undefined), "none is flagged");
});

test("the strip's date entries stand among its entries, each carrying the flag", async () => {
  const entries = await editSource(stripPage.id);
  for (const e of entries) {
    if (e.target.startsWith(PREFIX)) assert.equal(e.strip, true, `every strip entry carries the flag: ${e.target}`);
  }
  const dates = entries.filter((e) => e.target.startsWith(PREFIX) && e.kind === "date");
  assert.ok(dates.length, "the strip has date entries among its values");
  assert.ok(dates.some((e) => e.target === `${PREFIX}endsOn`), "the strip's end date is one of them");
  for (const e of dates) assert.equal((await editEntry(e.target)).strip, true, `${e.target}: the date entry read on its own carries the flag`);
});

test("one entry read back after a save keeps the flag, and the flag is the only addition", async () => {
  const before = await editEntry(TEXT);
  assert.equal(before.strip, true);
  assert.deepEqual(Object.keys(before).sort(), ["current", "original", "shown", "strip", "target", "waiting", "where"],
    "an unsaved strip entry's full shape: the word, its three states, its section, and the flag — nothing else");
  assert.equal(before.shown, before.original, "an unsaved word shows as the files hold it");
  assert.equal(before.current, before.original, "and stands as its current value");
  assert.equal(before.waiting, false, "nothing waits on an unsaved entry");
  assert.equal(before.where, "Announcement strip", "the entry names its section");
  const neighbour = (await editSource(stripPage.id)).find((e) => e.target.startsWith(`page:${stripPage.id}:`) && !e.target.startsWith(PREFIX));
  assert.equal((await editEntry(neighbour.target)).strip, undefined, "a neighbouring section's entry has no flag");
  const who = { sub: "fictional-editor", name: "Fictional Editor" };
  const now = await editEntry(ENABLED);
  const flipped = now.current === "false" ? "true" : "false";
  await saveEdit(who, { target: ENABLED, expected: now.current, value: flipped });
  const after = await editEntry(ENABLED);
  assert.equal(after.current, flipped, "the saved switch value is what a fresh read of the entry returns");
  assert.deepEqual(Object.keys(after).sort(), ["at", "by", "current", "kind", "original", "shown", "strip", "target", "waiting"],
    "a saved strip entry's full shape: the value fields, its kind, the flag, and who saved it when — nothing else");
  assert.equal(after.kind, "boolean", "the switch entry keeps its kind");
  assert.equal(after.by, "Fictional Editor", "the saved entry names its saver");
  assert.equal(after.waiting, true, "the saved value waits: no published revision carries it yet");
  assert.equal((await editEntry(TEXT)).strip, true, "still flagged after the switch is saved");
  assert.equal(after.strip, true, "the switch entry itself is flagged");
});
