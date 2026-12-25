/* Notes mode's endpoints, end to end through the router against a fresh database: who may read
 * and write notes, the version guard that keeps two editors from dropping each other's notes,
 * and the shape of a note. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q } from "../netlify/lib/db.mjs";
import { currentRevision, editorNotesGet, editorCopiedGet } from "../netlify/lib/published.mjs";
import { build } from "../ops/build.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function session(scopes, name = "Robin Example") {
  const id = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-notes',$2,$3::jsonb,now()+interval '1 hour')",
    [crypto.createHash("sha256").update(id).digest("hex"), name, JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}

const get = (path_, cookie) => handle(new Request(ORIGIN + path_, { headers: { accept: "application/json", ...(cookie ? { cookie } : {}) } }), { ip: "192.0.2.96" });
const send = (path_, body, cookie) => handle(post(path_, body, { headers: cookie ? { cookie } : {} }), { ip: "192.0.2.96" });

const NOTE = {
  page: { name: "Home", route: "/" },
  anchor: { kind: "edit-target", id: "page:pg-home:b-home-hero/title", text: "You are not alone." },
  selector: "main > section > h1",
  pos: { dx: 0.92, dy: 0.18 },
  fingerprint: "0123456789abcdef",
  text: "This line is also the Connect home heading.",
};

test("notes refuse anyone who may not edit, and anyone signed out", async () => {
  await freshServer();
  const reader = await session(["forms.read:*"]);
  for (const [name, r] of [
    ["list, signed out", await get("/api/staff/notes")],
    ["list, a reader", await get("/api/staff/notes", reader)],
    ["save, signed out", await send("/api/staff/notes/save", { version: 0, ...NOTE })],
    ["save, a reader", await send("/api/staff/notes/save", { version: 0, ...NOTE }, reader)],
    ["remove, a reader", await send("/api/staff/notes/remove", { version: 0, id: "n000000000000" }, reader)],
    ["clear, a reader", await send("/api/staff/notes/clear", { version: 0, scope: "all" }, reader)],
  ]) {
    assert.ok(r.status === 401 || r.status === 403, `${name}: refused (${r.status})`);
  }
  assert.equal(await editorNotesGet(), null, "a refused write stores nothing");
});

test("a note is created with its author, read back by another editor, and changed in place", async () => {
  await freshServer();
  const robin = await session(["site.edit"], "Robin Example");
  const avery = await session(["site.edit"], "Avery Example");

  const made = await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin);
  assert.equal(made.status, 200);
  const doc = await made.json();
  assert.equal(doc.version, 1);
  assert.equal(doc.notes.length, 1);
  const note = doc.notes[0];
  assert.ok(note.id, "the server names the note");
  assert.equal(note.author, "Robin Example", "the author is the editor who wrote it");
  assert.equal(note.state, "open");
  assert.equal(note.fingerprint, NOTE.fingerprint);
  assert.ok(note.createdAt);

  const seen = await (await get("/api/staff/notes", avery)).json();
  assert.equal(seen.notes.length, 1, "notes are shared: another editor reads the same list");
  assert.equal(seen.notes[0].text, NOTE.text);

  const changed = await send("/api/staff/notes/save", { version: 1, id: note.id, text: "Changed words." }, avery);
  assert.equal(changed.status, 200);
  const after = (await changed.json()).notes[0];
  assert.equal(after.text, "Changed words.");
  assert.equal(after.fingerprint, NOTE.fingerprint, "rewording a note leaves its fingerprint as made");
  assert.equal(after.author, "Robin Example", "and its author");

  const cleared = await send("/api/staff/notes/save", { version: 2, id: note.id, state: "cleared" }, robin);
  assert.equal(cleared.status, 200);
  const done = (await cleared.json()).notes[0];
  assert.equal(done.state, "cleared");
  assert.ok(done.clearedAt, "a cleared note says when");
});

test("a stale version is refused with the document as it stands, and drops nothing", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  const first = await (await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin)).json();
  const firstNote = first.notes[0];
  const stale = await send("/api/staff/notes/save", { version: 0, ...NOTE, text: "A second editor, writing from the first read." }, robin);
  assert.equal(stale.status, 409);
  const body = await stale.json();
  assert.equal(body.error, "notes.conflict");
  assert.equal(body.version, 1);
  assert.equal(body.notes.length, 1, "the refusal carries the list as it stands, and the first note survives");
  assert.deepEqual(body.notes.map((n) => [n.id, n.text]), [[firstNote.id, NOTE.text]], "the note that survives the conflict is the first editor's note, word for word");
  const retry = await send("/api/staff/notes/save", { version: body.version, ...NOTE, text: "A second editor, writing from the first read." }, robin);
  assert.equal(retry.status, 200);
  const retried = await retry.json();
  assert.equal(retried.notes.length, 2);
  assert.deepEqual(retried.notes.map((n) => n.text), [NOTE.text, "A second editor, writing from the first read."], "the retry adds the second editor's note beside the first, neither replacing the other");
  assert.equal(retried.notes[0].id, firstNote.id, "the first note keeps its id through the retry");
  assert.ok(retried.notes[1].id && retried.notes[1].id !== firstNote.id, "and the retried note is a note of its own");
});

test("a note that is not shaped like a note is refused", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  const bad = [
    [{ ...NOTE, text: "  " }, "empty words"],
    [{ ...NOTE, text: "x".repeat(2001) }, "words too long"],
    [{ ...NOTE, page: { name: "Home", route: "https://elsewhere.test/" } }, "a route off the site"],
    [{ ...NOTE, anchor: { kind: "guess", id: "", text: "" } }, "an anchor of no kind"],
    [{ ...NOTE, pos: { dx: 1.4, dy: 0.5 } }, "a position outside the box"],
    [{ ...NOTE, fingerprint: "not-a-digest" }, "a fingerprint that is no digest"],
    [{ page: NOTE.page }, "half a note"],
  ];
  for (const [body, name] of bad) {
    const r = await send("/api/staff/notes/save", { version: 0, ...body }, robin);
    assert.equal(r.status, 400, `${name}: refused`);
  }
  const noVersion = await send("/api/staff/notes/save", { ...NOTE }, robin);
  assert.equal(noVersion.status, 400, "a write with no version is refused");
  assert.equal(await editorNotesGet(), null, "nothing refused was stored");
});

test("remove takes one note; clear takes the cleared, or all", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  let doc = await (await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin)).json();
  doc = await (await send("/api/staff/notes/save", { version: doc.version, ...NOTE, text: "A second note." }, robin)).json();
  const [first, second] = doc.notes;
  doc = await (await send("/api/staff/notes/save", { version: doc.version, id: first.id, state: "cleared" }, robin)).json();

  const gone = await send("/api/staff/notes/remove", { version: doc.version, id: "n000000000000" }, robin);
  assert.equal(gone.status, 404, "removing a note that is not there says so");

  doc = await (await send("/api/staff/notes/clear", { version: doc.version, scope: "cleared" }, robin)).json();
  assert.deepEqual(doc.notes.map((n) => n.id), [second.id], "clearing the cleared leaves the open note");

  doc = await (await send("/api/staff/notes/remove", { version: doc.version, id: second.id }, robin)).json();
  assert.equal(doc.notes.length, 0, "remove takes the one note");

  doc = await (await send("/api/staff/notes/save", { version: doc.version, ...NOTE }, robin)).json();
  doc = await (await send("/api/staff/notes/clear", { version: doc.version, scope: "all" }, robin)).json();
  assert.equal(doc.notes.length, 0, "clear all takes every note");
});

test("notes are kept beside the published revision, never in it, and reach no visitor", async () => {
  await freshServer();
  const out = path.join(ROOT, "local/test-build-notes");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", edits: {} });
  useContent(JSON.parse(fs.readFileSync(path.join(out, "_server/server.json"), "utf8")));
  useDist(out);
  const robin = await session(["site.edit"]);
  const secret = "A note only editors should ever see.";
  const made = await (await send("/api/staff/notes/save", { version: 0, ...NOTE, text: secret }, robin)).json();
  const note = made.notes[0];
  assert.equal(await currentRevision(), null, "writing a note publishes nothing");
  const doc = await editorNotesGet();
  assert.equal(doc.schema, "bss.notes/1");
  assert.equal(doc.notes.length, 1);
  /* Publish a revision the way an editor does, then read the revision and a visitor's page:
     the note stands beside neither. */
  const source = await (await get("/api/staff/edit/source?page=pg-home", robin)).json();
  const hero = source.entries.find((e) => e.target === "page:pg-home:b-home-hero/title");
  assert.ok(hero, "the home page's title can be edited");
  const saved = await send("/api/staff/edit/save", { target: hero.target, expected: hero.current, value: "Words a visitor may see" }, robin);
  assert.equal(saved.status, 200);
  const revision = await currentRevision();
  assert.equal(revision.n, 1, "the edit is the published revision");
  assert.ok(!JSON.stringify(revision).includes(secret), "the published revision carries no note's words");
  assert.ok(!JSON.stringify(revision).includes(note.id), "and no note's id");
  const page = await handlePage(new Request(ORIGIN + "/", { headers: { accept: "text/html" } }), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
  assert.equal(page.status, 200, "a visitor's home page answers");
  const shown = await page.text();
  assert.ok(shown.includes("Words a visitor may see"), "the page carries the published words");
  assert.ok(!shown.includes(secret), "and no note's words reach the visitor");
  assert.ok(!shown.includes(note.id), "and no note's id");
  /* The only code that can ask for the notes is the edit tool's: no renderer, page script or
     other client file names the endpoints, so no signed-out page can carry a note. */
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(mjs|js)$/.test(e.name) && fs.readFileSync(p, "utf8").includes("/api/staff/notes")) hits.push(path.relative(ROOT, p));
    }
  };
  walk(path.join(ROOT, "src"));
  assert.deepEqual(hits, ["src/client/edit.js"]);
});

/* The copied marker: one record per editor, written when they copy, read back with the
   list, and never another editor's. Sessions here carry distinct subjects, as real
   sign-ins do. */
async function sessionSub(sub, scopes, name) {
  const id = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,$2,$3,$4::jsonb,now()+interval '1 hour')",
    [crypto.createHash("sha256").update(id).digest("hex"), sub, name, JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}
const copiedKeyOf = (sub) => crypto.createHash("sha256").update(sub).digest("hex").slice(0, 32);

test("the copied marker is the caller's own: written on copy, read back with the list", async () => {
  await freshServer();
  const robin = await sessionSub("fictional-robin", ["site.edit"], "Robin Example");
  const avery = await sessionSub("fictional-avery", ["site.edit"], "Avery Example");
  const made = await (await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin)).json();
  const note = made.notes[0];

  const before = await (await get("/api/staff/notes", avery)).json();
  assert.deepEqual(before.copied, {}, "an editor who has copied nothing has an empty marker");

  const marked = await send("/api/staff/notes/copied", { copied: { [note.id]: "0123abcd" } }, avery);
  assert.equal(marked.status, 200);
  assert.deepEqual((await marked.json()).copied, { [note.id]: "0123abcd" });

  const after = await (await get("/api/staff/notes", avery)).json();
  assert.deepEqual(after.copied, { [note.id]: "0123abcd" }, "the marker comes back with the list");

  const robins = await (await get("/api/staff/notes", robin)).json();
  assert.deepEqual(robins.copied, {}, "one editor's marker is never another's");

  const stored = await editorCopiedGet(copiedKeyOf("fictional-avery"));
  assert.equal(stored.schema, "bss.notes-copied/1");
  assert.deepEqual(stored.copied, { [note.id]: "0123abcd" }, "the record sits beside the notes document, under the editor's own key");
  assert.equal(await currentRevision(), null, "writing a marker publishes nothing");
});

test("the copied marker refuses anyone who may not edit, and a malformed marker", async () => {
  await freshServer();
  const robin = await sessionSub("fictional-robin", ["site.edit"], "Robin Example");
  const reader = await sessionSub("fictional-reader", ["forms.read:*"], "Reader Example");
  const made = await (await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin)).json();
  const note = made.notes[0];

  const out = await send("/api/staff/notes/copied", { copied: { [note.id]: "0123abcd" } });
  assert.ok(out.status === 401 || out.status === 403, `signed out: refused (${out.status})`);
  const read = await send("/api/staff/notes/copied", { copied: { [note.id]: "0123abcd" } }, reader);
  assert.ok(read.status === 401 || read.status === 403, `a reader: refused (${read.status})`);

  for (const [name, body] of [
    ["no marker at all", {}],
    ["a marker that is a list", { copied: [] }],
    ["an id of no shape", { copied: { x: "0123abcd" } }],
    ["a hash of no shape", { copied: { [note.id]: "not-a-hash" } }],
  ]) {
    const r = await send("/api/staff/notes/copied", body, robin);
    assert.equal(r.status, 400, `${name}: refused`);
  }
  assert.equal(await editorCopiedGet(copiedKeyOf("fictional-robin")), null, "a refused marker stores nothing");
  assert.equal(await editorCopiedGet(copiedKeyOf("fictional-reader")), null, "and a refused editor has no record");
});

test("a marker names only notes the document holds, and a later copy replaces it whole", async () => {
  await freshServer();
  const robin = await sessionSub("fictional-robin", ["site.edit"], "Robin Example");
  const made = await (await send("/api/staff/notes/save", { version: 0, ...NOTE }, robin)).json();
  const note = made.notes[0];

  const marked = await send("/api/staff/notes/copied", { copied: { [note.id]: "0123abcd", nabcdef012345: "89abcdef" } }, robin);
  assert.equal(marked.status, 200);
  assert.deepEqual((await marked.json()).copied, { [note.id]: "0123abcd" }, "an id the document does not hold is dropped");

  const again = await send("/api/staff/notes/copied", { copied: {} }, robin);
  assert.equal(again.status, 200);
  assert.deepEqual((await again.json()).copied, {}, "copying with no open notes leaves an empty marker");
  const readBack = await (await get("/api/staff/notes", robin)).json();
  assert.deepEqual(readBack.copied, {}, "and a later read of the list returns that empty marker, not the one it replaced");
  const storedBack = await editorCopiedGet(copiedKeyOf("fictional-robin"));
  assert.equal(storedBack.schema, "bss.notes-copied/1");
  assert.deepEqual(storedBack.copied, {}, "and the stored record reads back empty too");
});

test("Q-1411: note saves and removes act only on the opening that asked, and the fingerprint reads no padding or margins", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const save = src.slice(src.indexOf("async function saveNote"), src.indexOf("async function removeNote"));
  const remove = src.slice(src.indexOf("async function removeNote"), src.indexOf("/* ---------- the notes list"));
  assert.match(save, /notesWrite\("\/api\/staff\/notes\/save", body\);\n  \/\* A late answer/, "the save's answer is commented as bound to its opening");
  assert.match(save, /if \(noteOpened !== mine\) \{/, "a late save answer leaves a reopened dialog alone");
  assert.match(remove, /if \(noteOpened !== mine\) \{/, "a late remove answer leaves a reopened dialog alone");
  const styles = src.slice(src.indexOf("const FP_STYLES"), src.indexOf("async function fingerprintOf"));
  assert.ok(!/padding-|margin-/.test(styles), "the fingerprint's computed styles include no padding or margins");
});

test("Q-2543: the note fingerprint reads no computed style the site's own accessibility settings move", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const styles = src.slice(src.indexOf("const FP_STYLES"), src.indexOf("async function fingerprintOf"));
  for (const prop of ["color", "background-color", "font-size", "line-height", "letter-spacing"]) {
    assert.ok(!styles.includes(`"${prop}"`), `the fingerprint reads no ${prop}, which a local accessibility setting moves`);
  }
});

test("Q-2549: a late successful note save or remove still refreshes the shared pins and bar", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const save = src.slice(src.indexOf("async function saveNote"), src.indexOf("async function removeNote"));
  const remove = src.slice(src.indexOf("async function removeNote"), src.indexOf("/* ---------- the notes list"));
  for (const [name, fn] of [["save", save], ["remove", remove]]) {
    const guard = fn.slice(fn.indexOf("if (noteOpened !== mine)"));
    assert.ok(guard.indexOf("drawPins()") > -1 && guard.indexOf("drawPins()") < guard.indexOf("return;"), `a late ${name} answer redraws the pins before returning`);
    assert.ok(guard.indexOf("drawBar()") > -1 && guard.indexOf("drawBar()") < guard.indexOf("return;"), `a late ${name} answer redraws the bar before returning`);
  }
});

test("Q-1412: copies acknowledge only on success and mark the clipboard snapshot, target switches ask before discarding, a pending Notes activation dies with editing, and refresh reports a failed publish or purge", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const copy = src.slice(src.indexOf("async function copyNotes"), src.indexOf("async function markCopied"));
  assert.match(copy, /const snapshot = openNotes\(\)\.map\(\(n\) => \[n\.id, textHash\(n\.text\)\]\)/, "the copied versions are snapshotted before the clipboard awaits");
  assert.match(copy, /if \(reached\) \{ await markCopied\(snapshot\); clearedUnseen = 0; \}/, "the marker and the cleared count move only when the copy reached the clipboard");
  const mark = src.slice(src.indexOf("async function markCopied"), src.indexOf("/* ---------- the bar"));
  assert.match(mark, /const copied = Object\.fromEntries\(snapshot\);/, "the marker is written from the snapshot, not the live notes");
  const open = src.slice(src.indexOf("function open(entry, from)"), src.indexOf("function showEntry"));
  assert.match(open, /ui\.dialog\.value\.value !== opened\.initial/, "switching targets checks the box for unsaved words");
  assert.match(open, /edit\.discard\.ask/, "the switch asks with the close guard's own words");
  const toggle = src.slice(src.indexOf("async function toggleNotes"), src.indexOf("function notesOff"));
  assert.match(toggle, /if \(!await loadNotes\(\)\) return;\n  \/\* Editing may have ended[\s\S]*?if \(!editing\) return;/, "the activation is cancelled when editing ended during the load");
  assert.match(src, /\["publishError", "edit\.refreshPart\.publish"\],[\s\S]*?\["purgeError", "edit\.refreshPart\.purge"\],[\s\S]*?\["searchIndexError", "edit\.refreshPart\.searchIndex"\],[\s\S]*?\["sharedError", "edit\.refreshPart\.shared"\],[\s\S]*?\["noteError", "edit\.refreshPart\.note"\]/, "Q-3289 (widening Q-3265): the refresh handler checks every partial-failure field the route can return");
  assert.match(src, /if \(failedParts\.length\) \{ say\(t\("edit\.refreshPartial", \{ parts: failedParts\.join\(", "\) \}\)\); return; \}/, "a refresh with a partial failure names the failed parts instead of reporting success");
  assert.match(src, /if \(r\.body\.publishError\) say\(t\("edit\.savedFailed"\)\);/, "Q-3331: a save answer carrying a publishError is reported as failed, not plainly saved");
  assert.match(src, /else if \(r\.body\.purgeError\) say\(t\("edit\.savedStale"\)\);/, "Q-3331: a save answer carrying only a purgeError is reported as stale, not plainly saved");
  assert.match(src, /else if \(r\.body\.searchIndexError\) say\(t\("edit\.savedSearch"\)\);/, "Q-3331: a save answer carrying only a searchIndexError is reported as search-stale, not plainly saved");
});

test("Q-2480: a note-save refusal carries a reference the person can quote, and the client shows it", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  const stale = await send("/api/staff/notes/save", { version: 99, ...NOTE }, robin);
  assert.equal(stale.status, 409);
  const body = await stale.json();
  assert.equal(body.error, "notes.conflict");
  assert.match(body.ref || "", /^E\d{3}$/, "the conflict refusal carries an E### reference");
  assert.equal(body.version, 0, "the conflict payload keeps its version field");
  assert.ok(Array.isArray(body.notes), "the conflict payload keeps its notes field");
  const shape = await send("/api/staff/notes/save", { version: 0, ...NOTE, text: "  " }, robin);
  assert.equal(shape.status, 400);
  const shapeBody = await shape.json();
  assert.match(shapeBody.ref || "", /^E\d{3}$/, "a shape refusal also carries a reference");
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const save = src.slice(src.indexOf("async function saveNote"), src.indexOf("async function removeNote"));
  assert.match(save, /edit\.error\.reference/, "the note-save failure line renders the reference");
  assert.match(save, /r\.body\.ref/, "the client reads the reference from the refusal body");
  const text = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));
  assert.ok(text.text["edit.error.reference"]?.text?.includes("{{ref}}"), "the reference wording is an editable text key carrying the reference");
});
