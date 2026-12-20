/* The notes store's two guarantees, at the store seam (lib/notes.mjs + lib/published.mjs),
 * without a database: a write's version check is atomic with the write itself (T14-MF1),
 * and a failed read is never taken for an empty document (T14-MF2). Nobody in this file
 * is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import { useStore, memoryStore, editorNotesGet, editorNotesSet } from "../netlify/lib/published.mjs";
import { listNotes, saveNote, removeNote, clearNotes, markCopied } from "../netlify/lib/notes.mjs";

const who = { name: "Robin Example", sub: "fictional-robin" };
const NOTE = {
  page: { name: "Home", route: "/" },
  anchor: { kind: "edit-target", id: "page:pg-home:b-home-hero/title", text: "You are not alone." },
  selector: "main > section > h1",
  pos: { dx: 0.92, dy: 0.18 },
  fingerprint: "0123456789abcdef",
  text: "First note.",
};

test("two editors writing from the same read: exactly one lands, the other is refused 409", async () => {
  useStore(memoryStore());
  const results = await Promise.allSettled([
    saveNote(who, { version: 0, ...NOTE }),
    saveNote(who, { version: 0, ...NOTE, text: "A second editor, writing from the same read." }),
  ]);
  const landed = results.filter((r) => r.status === "fulfilled");
  const refused = results.filter((r) => r.status === "rejected");
  assert.equal(landed.length, 1, "exactly one of the two writes lands");
  assert.equal(refused.length, 1);
  assert.equal(refused[0].reason.status, 409);
  assert.equal(refused[0].reason.code, "notes.conflict");
  assert.equal(refused[0].reason.extra.version, 1, "the refusal carries the document as it now stands");
  assert.equal(refused[0].reason.extra.notes.length, 1);
  const doc = await editorNotesGet();
  assert.equal(doc.version, 1, "the document advanced exactly once");
  assert.equal(doc.notes.length, 1, "no note was silently dropped or merged");
  assert.equal(doc.notes[0].text, landed[0].value.notes[0].text, "the stored note is the one that landed");
});

test("a write landing between the read and the write is refused by the store check, for save, remove and clear alike", async () => {
  for (const [name, run] of [
    ["save", (id) => saveNote(who, { version: 1, ...NOTE, text: "Stale words." })],
    ["remove", (id) => removeNote(who, { version: 1, id })],
    ["clear", (id) => clearNotes(who, { version: 1, scope: "all" })],
  ]) {
    const base = memoryStore();
    useStore(base);
    const made = await saveNote(who, { version: 0, ...NOTE });
    const snapshot = await base.getEntry("editor-notes");
    /* A store that hands every read the snapshot above, while writes go to the real
       store: the read a writer starts from is genuine, and another editor's write
       lands underneath it before its own write is attempted. */
    useStore({
      kind: "memory",
      get: (k) => base.get(k),
      set: (k, v) => base.set(k, v),
      getEntry: async () => snapshot,
      setEntry: (k, v, c) => base.setEntry(k, v, c),
    });
    await base.set("editor-notes", { schema: "bss.notes/1", version: 2, notes: made.notes });
    await assert.rejects(() => run(made.notes[0].id), (e) => e.status === 409 && e.code === "notes.conflict", `${name}: refused by the atomic check, not the pre-check`);
    const doc = await base.get("editor-notes");
    assert.equal(doc.version, 2, `${name}: the newer document was not replaced`);
    assert.equal(doc.notes.length, 1);
  }
});

test("a failed read refuses every notes operation and writes nothing", async () => {
  let sets = 0;
  useStore({
    get: async () => { throw new Error("fictional store outage"); },
    set: async () => { sets += 1; },
  });
  for (const [name, run] of [
    ["list", () => listNotes(who)],
    ["save", () => saveNote(who, { version: 0, ...NOTE })],
    ["remove", () => removeNote(who, { version: 0, id: "n000000000000" })],
    ["clear", () => clearNotes(who, { version: 0, scope: "all" })],
    ["markCopied", () => markCopied(who, { copied: {} })],
  ]) {
    await assert.rejects(run, (e) => e.status === 503 && e.code === "notes.unavailable", `${name}: refused, not served an empty document`);
  }
  assert.equal(sets, 0, "nothing was written over a document that could not be read");
});

test("a stored value that is not a notes document refuses, and is left untouched", async () => {
  useStore(memoryStore());
  await editorNotesSet({ schema: "bss.notes/999", version: 7, notes: [] });
  await assert.rejects(() => saveNote(who, { version: 0, ...NOTE }), (e) => e.code === "notes.unavailable");
  await assert.rejects(() => listNotes(who), (e) => e.code === "notes.unavailable");
  const doc = await editorNotesGet();
  assert.equal(doc.version, 7, "the stored value was not replaced by an empty document");
});

test("a confirmed-absent key still reads as the empty document at version 0", async () => {
  useStore(memoryStore());
  const list = await listNotes(who);
  assert.equal(list.version, 0);
  assert.deepEqual(list.notes, []);
  const made = await saveNote(who, { version: 0, ...NOTE });
  assert.equal(made.version, 1, "the first note creates the document");
});
