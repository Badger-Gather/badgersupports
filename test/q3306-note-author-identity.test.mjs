/* Q-3306: a note stores the author's stable identity (who.sub) beside the
 * display name, and the client's "my notes" judgement compares identity —
 * two editors sharing a display name, or one editor renamed, no longer
 * misattribute notes. Existing notes' display is unchanged.
 * Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { saveNote, listNotes } from "../netlify/lib/notes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOTE = {
  page: { name: "Home", route: "/" },
  anchor: { kind: "edit-target", id: "page:pg-home:b-home-hero/title", text: "You are not alone." },
  selector: "main > section > h1",
  pos: { dx: 0.92, dy: 0.18 },
  fingerprint: "0123456789abcdef",
  text: "A note from one of two editors with the same display name.",
};

test("Q-3306: two authors sharing a display name store distinct identities", async () => {
  useStore(memoryStore());
  const robin = { name: "Same Name", sub: "fictional-one" };
  const avery = { name: "Same Name", sub: "fictional-two" };
  await saveNote(robin, { version: 0, ...NOTE });
  const doc = await saveNote(avery, { version: 1, ...NOTE, text: "The other editor's note." });
  const [a, b] = doc.notes;
  assert.equal(a.author, "Same Name", "the display name is stored as before");
  assert.equal(b.author, "Same Name");
  assert.equal(a.authorId, "fictional-one", "the stable identity is stored beside it");
  assert.equal(b.authorId, "fictional-two");
  const listed = await listNotes(robin);
  assert.equal(listed.notes.length, 2, "both notes read back with their identities");
});

test("Q-3306: the client compares identity, falling back to the name for older notes", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  assert.match(src, /note\.authorId \? note\.authorId === \(me\?\.sub \|\| ""\) : note\.author === \(me\?\.name \|\| ""\)/);
  const me = fs.readFileSync(path.join(ROOT, "netlify/lib/router.mjs"), "utf8");
  assert.match(me, /ok: true, name: who\.name, sub: who\.sub,/, "the me answer carries the caller's identity for the comparison");
});
