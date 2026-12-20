/* DS-32: a shared note must never become an oracle for staff-only activity. A note's page
 * route is refused when it names the staff page, and the edit client resolves a note's
 * selector only on the note's own public page, never on the staff page and never into the
 * editor's own UI — so one editor's browser can never be made to test a selector against
 * staff-only DOM and persist the answer as a shared cleared state for every other editor.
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
import { editorNotesGet } from "../netlify/lib/published.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function session(scopes, name = "Robin Example") {
  const id = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-q1502',$2,$3::jsonb,now()+interval '1 hour')",
    [crypto.createHash("sha256").update(id).digest("hex"), name, JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}

const get = (path_, cookie) => handle(new Request(ORIGIN + path_, { headers: { accept: "application/json", ...(cookie ? { cookie } : {}) } }), { ip: "192.0.2.97" });
const send = (path_, body, cookie) => handle(post(path_, body, { headers: cookie ? { cookie } : {} }), { ip: "192.0.2.97" });

const NOTE = {
  page: { name: "Home", route: "/" },
  anchor: { kind: "edit-target", id: "page:pg-home:b-home-hero/title", text: "You are not alone." },
  selector: "main > section > h1",
  pos: { dx: 0.92, dy: 0.18 },
  fingerprint: "0123456789abcdef",
  text: "Pinned to a public page.",
};

test("a note targeting the staff page is refused and stores nothing", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  for (const route of ["/staff", "/staff/", "/staff/records", "/staff/?x=1"]) {
    const r = await send("/api/staff/notes/save", { version: 0, ...NOTE, page: { name: "Staff", route } }, robin);
    assert.equal(r.status, 400, `${route}: refused`);
  }
  assert.equal(await editorNotesGet(), null, "a refused staff-targeted note stores nothing");
});

test("a note on a public page whose name merely starts with the same letters still works", async () => {
  await freshServer();
  const robin = await session(["site.edit"]);
  const made = await send("/api/staff/notes/save", { version: 0, ...NOTE, page: { name: "Staff Picks", route: "/staff-picks" } }, robin);
  assert.equal(made.status, 200, "the segment-exact check leaves other routes alone");
  const doc = await made.json();
  assert.equal(doc.notes.length, 1);
  assert.equal(doc.notes[0].page.route, "/staff-picks");
  const seen = await (await get("/api/staff/notes", robin)).json();
  assert.equal(seen.notes.length, 1, "an ordinary public note is still shared as before");
});

test("the edit client scopes selector resolution to the note's own public page", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/edit.js"), "utf8");
  const body = src.slice(src.indexOf("function candidatesOf"), src.indexOf("const resolveAnchor"));
  assert.ok(body.length > 0, "candidatesOf is found in the edit client");
  assert.match(body, /note\.page\.route !== here\(\)/, "a note's selector resolves only on the page the note belongs to");
  assert.match(body, /onStaffPage\(\)/, "selector resolution never runs on the staff page, so a stored staff-targeted note can never be fingerprint-checked there");
  assert.match(body, /closest\("\[data-edit-ui\]"\)/, "a selector match inside the editor's own UI is not a candidate");
  assert.match(src, /const onStaffPage = \(\) => here\(\) === "\/staff" \|\| here\(\)\.startsWith\("\/staff\/"\)/,
    "the staff page is named by its exact route segment");
});
