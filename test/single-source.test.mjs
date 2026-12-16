/* One home for every word (combine audit, candidate 5): the shipped files are the floor and the
   edit button's saved words are laid over them, and neither path may lose the other's change
   without a word. The edits file records the floor each edit was saved against; a build that
   would lay an edit over a word the files changed since refuses, naming the word and where the
   saved edit lives. */

import test from "node:test";
import assert from "node:assert/strict";
import { loadContent } from "../ops/build.mjs";
import { readEditsFile, readEditsFloors, floorOf } from "../src/shared/edits.mjs";
import { freshServer } from "./helpers.mjs";
import { saveEdit, editsFile } from "../netlify/lib/edits.mjs";
import { serverContent } from "../netlify/lib/content.mjs";

const SKIP = "text:page.skip";
const HERO = "page:pg-home:b-home-hero/title";

/* The files as they stand, with no saved words laid over them. */
const plain = () => loadContent({ edits: {}, editsFloors: {} });

test("an edits file's floors are read with its edits, and a file with none reads as before", () => {
  const file = { schema: "bss.edits/1", edits: { [SKIP]: "Skip to the page" }, floors: { [SKIP]: "Skip to Content" } };
  assert.deepEqual(readEditsFile(file), { [SKIP]: "Skip to the page" });
  assert.deepEqual(readEditsFloors(file), { [SKIP]: "Skip to Content" });
  assert.deepEqual(readEditsFloors({ schema: "bss.edits/1", edits: {} }), {});
  assert.throws(() => readEditsFloors({ schema: "bss.edits/1", edits: {}, floors: { [SKIP]: 3 } }), /floors must be/);
  assert.throws(() => readEditsFile({ schema: "nope", edits: {} }), /an edits file must be/);
});

test("an edit whose recorded floor still matches the files is laid over as before", () => {
  const stood = floorOf(SKIP, plain().floor);
  const c = loadContent({ edits: { [SKIP]: "Skip to the page" }, editsFloors: { [SKIP]: stood } });
  assert.equal(c.text["page.skip"], "Skip to the page");
});

test("a build refuses an edit over a word the files changed since it was saved", () => {
  const fileWords = floorOf(HERO, plain().floor);
  let err = null;
  try {
    loadContent({ edits: { [HERO]: "Saved on the site" }, editsFloors: { [HERO]: "The words the files held before" } });
  } catch (e) { err = e; }
  assert.ok(err, "the build refuses");
  assert.match(err.message, /page:pg-home:b-home-hero\/title/, "names the word");
  assert.ok(err.message.includes(`"${fileWords}"`), "names the words the files hold now");
  assert.ok(err.message.includes('"Saved on the site"'), "names the saved edit's words");
  assert.ok(err.message.includes('"The words the files held before"'), "names the floor the edit was saved against");
  assert.match(err.message, /edit button's saved words/, "says where the winning edit lives");
});

test("an edit the files have since come to agree with loses nothing and is let through", () => {
  const fileWords = floorOf(SKIP, plain().floor);
  const c = loadContent({ edits: { [SKIP]: fileWords }, editsFloors: { [SKIP]: "The words the files held before" } });
  assert.equal(c.text["page.skip"], fileWords);
});

test("an edits file with no floors is laid over as it always was", () => {
  const c = loadContent({ edits: { [SKIP]: "Skip to the page" }, editsFloors: {} });
  assert.equal(c.text["page.skip"], "Skip to the page");
});

test("the downloaded edits file records the floor each edit was saved against", async () => {
  await freshServer();
  const map = serverContent().editable;
  const who = { sub: "fictional-editor", name: "Fictional Editor" };
  await saveEdit(who, { target: SKIP, expected: map[SKIP].shown, value: "Skip to the page" });
  const file = await editsFile();
  assert.deepEqual(file.edits, { [SKIP]: "Skip to the page" });
  assert.deepEqual(file.floors, { [SKIP]: map[SKIP].shown });
});
