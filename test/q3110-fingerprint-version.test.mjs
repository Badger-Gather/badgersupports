/* Q-3110: a note's fingerprint used to be a bare hash of inputs that include
 * FP_STYLES, with no version marker, so any change to FP_STYLES changed every
 * fingerprint and notes pinned to unchanged elements could be treated as
 * stale. The fingerprint format is now versioned ("fp<n>:<hash>"): a stored
 * fingerprint written under an older format — or a bare pre-version hash —
 * is not checkable against the current format and its note stays open.
 * Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q } from "../netlify/lib/db.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");

async function session() {
  const id = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-q3110',$2,$3::jsonb,now()+interval '1 hour')",
    [crypto.createHash("sha256").update(id).digest("hex"), "Robin Example", JSON.stringify(["site.edit"])]);
  return `bss_staff=${id}`;
}
const get = (p, cookie) => handle(new Request(ORIGIN + p, { headers: { accept: "application/json", cookie } }), { ip: "192.0.2.110" });
const send = (p, body, cookie) => handle(post(p, body, { headers: { cookie } }), { ip: "192.0.2.110" });

const NOTE = {
  page: { name: "Home", route: "/" },
  anchor: { kind: "edit-target", id: "page:pg-home:b-home-hero/title", text: "You are not alone." },
  selector: "main > section > h1",
  pos: { dx: 0.92, dy: 0.18 },
  text: "Pinned to an element that did not change.",
};

/* The version helpers, taken from the client source and evaluated as written,
   so the test pins the shipped logic, not a copy of it. */
function clientHelpers(source) {
  const start = source.indexOf("const FP_VERSION");
  const end = source.indexOf("async function fingerprintOf");
  assert.ok(start >= 0 && end > start, "the fingerprint version block is found in edit.js");
  const block = source.slice(start, end);
  return new Function(`${block}; return { FP_VERSION, versionedFingerprint, fingerprintVersion, fingerprintCheckable };`)();
}

test("Q-3110: fingerprintOf writes the versioned format", () => {
  const fn = src.slice(src.indexOf("async function fingerprintOf"), src.indexOf("async function loadNotes"));
  assert.match(fn, /return versionedFingerprint\(/, "the digest fingerprintOf returns carries the format version marker");
  const h = clientHelpers(src);
  assert.equal(h.versionedFingerprint("0123456789abcdef"), `fp${h.FP_VERSION}:0123456789abcdef`);
  assert.equal(h.versionedFingerprint(""), "", "with no digest the fingerprint stays empty, as before");
});

test("Q-3110: only a current-format fingerprint is checkable; older formats stay open", () => {
  const h = clientHelpers(src);
  assert.equal(h.fingerprintCheckable(`fp${h.FP_VERSION}:0123456789abcdef`), true, "a fingerprint of the current format can be checked");
  assert.equal(h.fingerprintCheckable(`fp${h.FP_VERSION + 1}:0123456789abcdef`), false, "a fingerprint of another format version cannot be checked against this one");
  assert.equal(h.fingerprintVersion("fp1:0123456789abcdef"), 1);
  assert.equal(h.fingerprintCheckable("0123456789abcdef"), false, "a bare pre-version hash names no format, so it is not checkable");
  assert.equal(h.fingerprintCheckable(""), false);
});

test("Q-3110: an FP_STYLES change leaves unchanged elements' notes open", () => {
  /* Simulate the next FP_STYLES change: a property added to the list in a
     copy of the shipped source. The versioned format and the entry check
     must together leave a note pinned under the older format open: the
     check clears no note by fingerprint, and an older-format fingerprint
     is not checkable against the changed list's format. */
  const changed = src.replace('const FP_STYLES = ["font-family",', 'const FP_STYLES = ["font-family", "word-spacing",');
  assert.notEqual(changed, src, "the simulated FP_STYLES change applied");
  const check = changed.slice(changed.indexOf("async function checkNotes()"), changed.indexOf("async function toggleNotes()"));
  assert.ok(!/fingerprint/.test(check), "checkNotes clears no note by fingerprint, however FP_STYLES changes");
  const before = clientHelpers(src);
  const fpBefore = before.versionedFingerprint("0123456789abcdef");
  const after = clientHelpers(changed.replace(`const FP_VERSION = ${before.FP_VERSION};`, `const FP_VERSION = ${before.FP_VERSION + 1};`));
  assert.equal(after.fingerprintCheckable(fpBefore), false,
    "a note pinned under the older format is not checkable after the change, so it stays open until it can be checked safely");
});

test("Q-3110: the notes store accepts and keeps versioned and legacy fingerprints, open", async () => {
  await freshServer();
  const robin = await session();
  const versioned = await send("/api/staff/notes/save", { version: 0, ...NOTE, fingerprint: "fp1:0123456789abcdef" }, robin);
  assert.equal(versioned.status, 200, "a versioned fingerprint is accepted");
  const legacy = await send("/api/staff/notes/save", { version: 1, ...NOTE, fingerprint: "0123456789abcdef" }, robin);
  assert.equal(legacy.status, 200, "a legacy bare fingerprint is still accepted");
  const doc = await (await get("/api/staff/notes", robin)).json();
  assert.deepEqual(doc.notes.map((n) => [n.fingerprint, n.state]), [
    ["fp1:0123456789abcdef", "open"],
    ["0123456789abcdef", "open"],
  ], "both notes are stored as written and stay open");
  const bad = await send("/api/staff/notes/save", { version: 2, ...NOTE, fingerprint: "fp:0123456789abcdef" }, robin);
  assert.equal(bad.status, 400, "a malformed version marker is still refused");
});
