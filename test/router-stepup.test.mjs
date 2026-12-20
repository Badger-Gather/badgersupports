/* The publish step-up on the two doors Q-1469 covers (PR #14 T14-M1, T14-M3; DS-22, DS-23):
   the edits and records exports hand out the complete publish file only after the publish
   gate, in either representation, and a page change the structure calls publish-level passes
   the publish gate classified from the same snapshot the change is applied from — never from
   an earlier read, and never on scope possession alone. Sessions are rows written directly,
   as in records.test.mjs; with no Connect configured here the gate's freshness half is what
   answers. The people here are fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q, one } from "../netlify/lib/db.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { HttpError } from "../netlify/lib/http.mjs";
import { build } from "../ops/build.mjs";
import { useDist } from "../netlify/lib/pages.mjs";
import { usePurger } from "../netlify/lib/published.mjs";
import { changeStructure, structureNow } from "../netlify/lib/structure.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ip = () => ({ ip: "203.0.113.9" });
const get = (pathname, cookie) => new Request(ORIGIN + pathname, { headers: { accept: "application/json", ...(cookie ? { cookie } : {}) } });
const staffPost = (pathname, body, cookie) => post(pathname, body, { headers: { cookie } });

/* A session row as the sign-in callback would leave it, aged as asked: the scopes are the
   session's own, and auth_at is when the person last proved themselves to Connect. */
async function session(scopes, authMinutesAgo = 0) {
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  await q("INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method, auth_at, seen_at) VALUES ($1, 'u-test-0001', 'Robin Example', $2::jsonb, now() + interval '1 hour', 'connect', now() - $3::int * interval '1 minute', now())",
    [hash, JSON.stringify(scopes), authMinutesAgo]);
  return `bss_staff=${token}`;
}

const refusal = async (res) => [res.status, (await res.json()).error];

/* ------------------------------------------------------------------ the exports (M1) */

test("the edits file passes the publish gate in both representations (Q-1469)", async () => {
  await freshServer();
  const fresh = await session(["site.edit", "site.publish"]);
  for (const p of ["/api/staff/edits", "/api/staff/edits?download=1"]) {
    assert.equal((await handle(get(p, fresh), ip())).status, 200, `a fresh publisher: ${p}`);
  }
  const plain = await (await handle(get("/api/staff/edits", fresh), ip())).json();
  assert.ok("edits" in plain && "waiting" in plain, "the plain answer carries the complete file, so it is gated like the file");

  const stale = await session(["site.edit", "site.publish"], 11);
  for (const p of ["/api/staff/edits", "/api/staff/edits?download=1"]) {
    assert.deepEqual(await refusal(await handle(get(p, stale), ip())), [403, "auth.fresh"], `an eleven-minute-old authentication: ${p}`);
  }

  const editor = await session(["site.edit"]);
  for (const p of ["/api/staff/edits", "/api/staff/edits?download=1"]) {
    assert.deepEqual(await refusal(await handle(get(p, editor), ip())), [403, "staff.forbidden"], `no publishing scope: ${p}`);
  }
});

/* The records door with a saved structure, in the shape records.test.mjs sets up. */
const FLOOR_SITE = { schema: "bss.site/1", name: "Badger Supports", description: "The build's description.", safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid", footer: { accessibilityEmail: "a11y@example.org" } };
const FLOOR_PLACE = { schema: "bss.place/1", id: "lcm", published: true, name: "The old room name", short: "LCM", building: "Hall", where: "Kitchen", address: "1 Example St", links: [], steps: [{ id: "s-1", text: "A step.", photo: null }], note: "", aliases: [], source: "file" };
const FLOOR_MOOD = { schema: "bss.mood/1", moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine."] }] };

async function savedRecords() {
  await freshServer();
  useContent({
    schema: "bss.server/1", site: structuredClone(FLOOR_SITE), mood: structuredClone(FLOOR_MOOD),
    media: { items: [] }, text: {}, editable: {},
    render: { floor: { site: structuredClone(FLOOR_SITE) }, places: { lcm: structuredClone(FLOOR_PLACE) }, hubEvents: [] },
  });
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, 'event', NULL, 'u-test-0001', 'Robin Example')",
    [JSON.stringify({ schema: "bss.structure/1", pages: {}, menu: null, removed: [], entries: {}, settings: { name: "The New Name" }, rooms: {}, events: {} })]);
}

test("the records file passes the publish gate in both representations (Q-1469)", async () => {
  await savedRecords();
  const fresh = await session(["site.edit", "site.publish"]);
  for (const p of ["/api/staff/records", "/api/staff/records?download=1"]) {
    assert.equal((await handle(get(p, fresh), ip())).status, 200, `a fresh publisher: ${p}`);
  }
  const plain = await (await handle(get("/api/staff/records", fresh), ip())).json();
  assert.equal(plain.settings.name, "The New Name", "the plain answer carries the saved records themselves");
  assert.equal(plain.waiting, 1);

  const stale = await session(["site.edit", "site.publish"], 11);
  for (const p of ["/api/staff/records", "/api/staff/records?download=1"]) {
    assert.deepEqual(await refusal(await handle(get(p, stale), ip())), [403, "auth.fresh"], `an eleven-minute-old authentication: ${p}`);
  }
});

/* ------------------------------------------------------------------ page changes (M3) */

let pagesBuild = null;
/* One real build for the page cases, a fresh database and store for each. */
async function pagesSite() {
  await freshServer();
  if (!pagesBuild) {
    const out = path.join(ROOT, "local/test-build-stepup");
    await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", edits: {} });
    pagesBuild = { out, content: JSON.parse(fs.readFileSync(path.join(out, "_server/server.json"), "utf8")) };
  }
  useContent(pagesBuild.content);
  useDist(pagesBuild.out);
  usePurger(async () => {});
}

test("changeStructure runs its gate on the scope its own snapshot classifies, and writes for the person the gate returns (Q-1469)", async () => {
  await pagesSite();
  const who = { sub: "u-test-0001", name: "Robin Example", scopes: ["site.edit", "site.publish"] };
  const v0 = (await structureNow()).version;
  const seen = [];
  let refuse = true;
  const gate = async (scope, person) => {
    seen.push(scope);
    if (refuse) throw new HttpError(403, "auth.fresh");
    return { ...person, sub: "u-test-0002", name: "Robin Example, as Connect now names them" };
  };
  await assert.rejects(
    changeStructure(who, { action: "retire", page: "pg-press", expected: v0 }, gate),
    (e) => e.status === 403 && e.code === "auth.fresh",
    "the gate's refusal stops the change");
  assert.deepEqual(seen, ["site.publish"], "retiring a live page is classified publish-level from the applying snapshot");
  assert.equal((await structureNow()).version, v0, "nothing was written while the gate refused");

  refuse = false;
  const r = await changeStructure(who, { action: "retire", page: "pg-press", expected: v0 }, gate);
  assert.equal(r.version, String(Number(v0) + 1), "with the gate passed, the change lands");
  const row = await one("SELECT edited_by, edited_name FROM site_structure ORDER BY id DESC LIMIT 1");
  assert.deepEqual({ ...row }, { edited_by: "u-test-0002", edited_name: "Robin Example, as Connect now names them" },
    "the change is written for the person the gate returned, not the stale snapshot of them");
});

test("a publish-level page change through the router passes the publish gate; a word-level one does not (Q-1469)", async (t) => {
  await pagesSite();
  t.after(() => usePurger(null));
  const stale = await session(["site.edit", "site.publish"], 11);
  const v0 = (await structureNow()).version;

  const refused = await handle(staffPost("/api/staff/pages", { action: "retire", page: "pg-press", expected: v0 }, stale), ip());
  assert.deepEqual(await refusal(refused), [403, "auth.fresh"], "retiring a live page asks for a recent authentication");
  assert.equal((await structureNow()).version, v0, "the refused change wrote nothing");

  const added = await handle(staffPost("/api/staff/pages", { action: "add", expected: v0, title: "Spring Retreat", path: "/programs/spring-retreat/" }, stale), ip());
  assert.equal(added.status, 200, "adding a draft is word-level: the same stale session may, as before");

  const fresh = await session(["site.edit", "site.publish"]);
  const v1 = (await structureNow()).version;
  const retired = await handle(staffPost("/api/staff/pages", { action: "retire", page: "pg-press", expected: v1 }, fresh), ip());
  assert.equal(retired.status, 200, "a fresh publisher retires the page");
});
