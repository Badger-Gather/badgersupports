/* The records file and its write-back: the records the staff page saves — the site's settings,
   the feeling check-in's set, rooms' words and photos, whole Hub events — carried to a publish
   as content/records.json and written back into the files that hold them (src/shared/records.mjs,
   ops/write-back.mjs, netlify/lib/structure.mjs recordsFile). The people here are fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyRecords, writeBackProblems, staleRecords, RECORDS_SCHEMA } from "../src/shared/records.mjs";
import { cleanHubEvent } from "../src/shared/structure.mjs";
import { writeBack, readTree, recordsStandingProblems, stringifyLike, preserveStandingBundle } from "../ops/write-back.mjs";
import { freshServer, ORIGIN } from "./helpers.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { q } from "../netlify/lib/db.mjs";
import { recordsFile, recordsWaiting } from "../netlify/lib/structure.mjs";
import { handle } from "../netlify/lib/router.mjs";

const CTX = { media: new Set(), places: {} };

const SITE = { schema: "bss.site/1", name: "Old Name", description: "The old description.", safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid", nav: [{ id: "home" }], footer: { accessibilityEmail: "old@example.org", columns: [{ id: "c1" }] } };
const MOOD = { schema: "bss.mood/1", provenance: "A note about where the set came from.", analytics: "never", moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine."] }], after: "Thanks.", afterHref: null };
const PLACE = { schema: "bss.place/1", id: "room-a", published: true, name: "Room A", short: "A", building: "Hall", where: "Kitchen", address: "1 Example St", links: [{ label: "Map", href: "https://example.org/" }], steps: [{ id: "s-1", text: "The old step.", photo: null }], note: "", aliases: [], source: "file" };
const EVENT = { schema: "bss.hubevent/1", id: "picnic", path: "/initiatives/picnic/", hidden: false, order: 2, title: "Picnic", description: "", label: "", lead: "", body: [], details: [], photos: [], primary: null, links: [], peopleTitle: "", people: [], highlights: null, programme: null, gallery: [], place: null, directionsTitle: "" };
const HUB = { schema: "bss.hubevents/1", about: "The file's own words about itself.", events: [EVENT] };
const FILES = () => structuredClone({ site: SITE, mood: MOOD, hub: HUB, places: { "room-a": PLACE } });

/* ------------------------------------------------------------------ the merges */

test("the saved settings land at their file places, and nothing else in site.json moves", () => {
  const files = FILES();
  const out = applyRecords(files, { schema: RECORDS_SCHEMA, version: "3", settings: { name: "New Name", accessibilityEmail: "new@example.org", craftLayout: "row" } });
  assert.equal(out.site.name, "New Name");
  assert.equal(out.site.footer.accessibilityEmail, "new@example.org");
  assert.equal(out.site.craftLayout, "row");
  assert.equal(out.site.description, "The old description.");
  assert.deepEqual(out.site.nav, SITE.nav);
  assert.deepEqual(out.site.footer.columns, SITE.footer.columns);
  assert.equal(files.site.name, "Old Name", "the files given are not changed in place");
});

test("the feeling check-in's set replaces the mood file's set, and the rest of the file stands", () => {
  const moods = [{ id: "tired", emoji: "😴", label: "Tired", color: "#a40000", messages: ["Rest."] }];
  const out = applyRecords(FILES(), { schema: RECORDS_SCHEMA, version: "3", mood: { moods } });
  assert.deepEqual(out.mood.moods, moods);
  assert.equal(out.mood.provenance, MOOD.provenance);
  assert.equal(out.mood.after, MOOD.after);
});

test("a room's saved words and step words land in its file record; the rest of the record stands", () => {
  const bundle = { schema: RECORDS_SCHEMA, version: "3", rooms: { "room-a": { name: "Room A, renamed", steps: { "s-1": { text: "The new step." } } } } };
  const files = FILES();
  assert.deepEqual(staleRecords(files, bundle, CTX).map((s) => s.kind), ["room"], "the room is stale before the write-back");
  const out = applyRecords(files, bundle);
  assert.equal(out.places["room-a"].name, "Room A, renamed");
  assert.equal(out.places["room-a"].steps[0].text, "The new step.");
  assert.equal(out.places["room-a"].published, true);
  assert.deepEqual(out.places["room-a"].links, PLACE.links);
  assert.deepEqual(out.places["room-a"].aliases, PLACE.aliases);
  assert.deepEqual(staleRecords(out, bundle, CTX), [], "and nothing is stale after it");
});

test("a saved event replaces its file record whole, a new one is added, and the file's own words stand", () => {
  const moved = { ...EVENT, title: "The Big Picnic", order: 5 };
  const added = { ...EVENT, id: "social", path: "/initiatives/social/", title: "Social" };
  const bundle = { schema: RECORDS_SCHEMA, version: "3", events: { picnic: moved, social: added } };
  const files = FILES();
  assert.equal(staleRecords(files, bundle, CTX).length, 2, "both events are stale before the write-back");
  const out = applyRecords(files, bundle);
  assert.equal(out.hub.about, HUB.about);
  assert.equal(out.hub.events.length, 2);
  assert.equal(out.hub.events.find((e) => e.id === "picnic").title, "The Big Picnic");
  assert.equal(out.hub.events.find((e) => e.id === "social").title, "Social");
  assert.deepEqual(staleRecords(out, bundle, CTX), [], "and nothing is stale after it");
});

/* ------------------------------------------------------------------ what cannot be written */

test("a record that cannot be written is named, never quietly left behind", () => {
  const files = FILES();
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-gone": { name: "X" } } }, CTX).join("\n"), /room "room-gone": there is no content\/places\/room-gone\.json/);
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-a": { steps: { "s-gone": { text: "X" } } } } }, CTX).join("\n"), /room "room-a": the saved words name step "s-gone"/);
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, events: { picnic: { ...EVENT, title: "x".repeat(200) } } }, CTX).join("\n"), /event "picnic": the saved record no longer passes its check/);
  assert.match(writeBackProblems(files, { schema: "bss.edits/1", edits: {} }, CTX).join("\n"), /not bss\.records\/1/);
  assert.deepEqual(writeBackProblems(files, { schema: RECORDS_SCHEMA, version: "3", rooms: { "room-a": { name: "Fine" } } }, CTX), [], "a writable bundle has no problems");
});

test("a setting or a feeling a save would refuse is refused here too, before it can stand in a file", () => {
  const files = FILES();
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, settings: { name: "" } }, CTX).join("\n"), /the site settings: the saved "name" does not pass the check a save would run/);
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, settings: { craftPhotoCount: "banana" } }, CTX).join("\n"), /the site settings: the saved "craftPhotoCount" does not pass/);
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, mood: { moods: [123, null] } }, CTX).join("\n"), /the feeling check-in's set: the saved set does not pass the check a save would run/);
  assert.deepEqual(writeBackProblems(files, { schema: RECORDS_SCHEMA, settings: { name: "Fine", craftPhotoCount: 4 }, mood: { moods: MOOD.moods } }, CTX), [], "values a save accepts are accepted");
});

test("a written file keeps its own shape: its lines, its indent, its escapes and its ending", () => {
  const value = { a: "UW–Madison", b: [1, 2] };
  assert.equal(stringifyLike('{"a":"x"}', value), '{"a":"UW–Madison","b":[1,2]}', "a file on one line stays on one line, with no ending added");
  assert.equal(stringifyLike('{"a":"UW\\u2013Madison"}\n', value), '{"a":"UW\\u2013Madison","b":[1,2]}\n', "a file that escapes its characters keeps escaping them");
  assert.equal(stringifyLike('{\n  "a": "x"\n}\n', value), `${JSON.stringify(value, null, 2)}\n`, "a spread-out file stays spread out at its own indent");
  assert.equal(stringifyLike('{\n    "a": "x"\n}', value), JSON.stringify(value, null, 4), "at four spaces, too");
});

/* ------------------------------------------------------------------ the write-back itself */

function tempTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "records-write-back-"));
  fs.mkdirSync(path.join(root, "content/places"), { recursive: true });
  fs.mkdirSync(path.join(root, "content/widgets"), { recursive: true });
  fs.mkdirSync(path.join(root, "media"), { recursive: true });
  const put = (rel, obj) => fs.writeFileSync(path.join(root, rel), `${JSON.stringify(obj, null, 2)}\n`);
  put("content/site.json", SITE);
  put("content/widgets/mood.json", MOOD);
  put("content/hub-events.json", HUB);
  put("content/places/room-a.json", PLACE);
  put("media/manifest.json", { items: [] });
  return { root, put };
}

const BUNDLE = () => ({
  schema: RECORDS_SCHEMA, version: "3",
  settings: { name: "New Name" },
  mood: { moods: [{ id: "tired", emoji: "😴", label: "Tired", color: "#a40000", messages: ["Rest."] }] },
  rooms: { "room-a": { name: "Room A, renamed" } },
  events: { picnic: { ...EVENT, title: "The Big Picnic" } },
});

test("the write-back writes every record into its file, proves it, and removes the records file", () => {
  const { root, put } = tempTree();
  put("content/records.json", BUNDLE());
  const standing = recordsStandingProblems(root);
  assert.equal(standing.length, 1, "a build would refuse while the records file stands unwritten");
  assert.match(standing[0], /Run node ops\/write-back\.mjs/);
  assert.match(standing[0], /room "room-a"/);

  const lines = [];
  const { written, records } = writeBack({ root, log: (l) => lines.push(l) });
  assert.deepEqual(written.sort(), ["content/hub-events.json", "content/places/room-a.json", "content/site.json", "content/widgets/mood.json"]);
  assert.equal(records.length, 4);
  assert.ok(!fs.existsSync(path.join(root, "content/records.json")), "the records file is removed");

  const tree = readTree(root);
  assert.equal(tree.site.name, "New Name");
  assert.equal(tree.mood.moods[0].id, "tired");
  assert.equal(tree.places["room-a"].name, "Room A, renamed");
  assert.equal(tree.hub.events[0].title, "The Big Picnic");
  assert.deepEqual(recordsStandingProblems(root), [], "and a build has nothing to refuse afterwards");
});

test("the files receive each record as its check leaves it, not as the records file spelled it", () => {
  const { root, put } = tempTree();
  const bundle = BUNDLE();
  bundle.events = { picnic: { ...EVENT, title: "  The Big Picnic  " } };
  bundle.settings = { craftPhotoCount: "9" };
  put("content/records.json", bundle);
  writeBack({ root });
  const tree = readTree(root);
  assert.equal(tree.hub.events[0].title, "The Big Picnic", "the event stands in the file trimmed, as the site draws it");
  assert.equal(tree.site.craftPhotoCount, 9, "and the setting stands as the number its check returns");
});

test("a write-back that cannot write a record stops loudly, writes nothing, and keeps the records file", () => {
  const { root, put } = tempTree();
  const bad = BUNDLE();
  bad.rooms = { "room-a": { steps: { "s-gone": { text: "Nowhere to land." } } } };
  put("content/records.json", bad);
  assert.throws(() => writeBack({ root }), /step "s-gone"/);
  assert.ok(fs.existsSync(path.join(root, "content/records.json")), "the records file is kept, so the step can be run again");
  const tree = readTree(root);
  assert.equal(tree.site.name, "Old Name", "the settings file was not written");
  assert.deepEqual(tree.mood.moods, MOOD.moods, "the feeling check-in's file was not written");
  assert.equal(tree.places["room-a"].name, "Room A", "the room's file was not written");
  assert.equal(tree.hub.events[0].title, "Picnic", "and the events file was not written — every destination stands as it was");
  assert.throws(() => writeBack({ root: path.join(root, "elsewhere") }), /no records file|ENOENT/, "a missing records file is named too");
});

/* ------------------------------------------------------------------ the file the staff page hands out */

const FLOOR_SITE = { schema: "bss.site/1", name: "Badger Supports", description: "The build's description.", safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid", footer: { accessibilityEmail: "a11y@example.org" } };
const FLOOR_PLACE = { schema: "bss.place/1", id: "lcm", published: true, name: "The old room name", short: "LCM", building: "Hall", where: "Kitchen", address: "1 Example St", links: [], steps: [{ id: "s-1", text: "A step.", photo: null }], note: "", aliases: [], source: "file" };
const FLOOR_MOOD = { schema: "bss.mood/1", moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine."] }] };

async function savedDoc() {
  await freshServer();
  useContent({
    schema: "bss.server/1", site: structuredClone(FLOOR_SITE), mood: structuredClone(FLOOR_MOOD),
    media: { items: [] }, text: {}, editable: {},
    render: { floor: { site: structuredClone(FLOOR_SITE) }, places: { lcm: structuredClone(FLOOR_PLACE) }, hubEvents: [] },
  });
  const doc = {
    schema: "bss.structure/1", pages: {}, menu: null, removed: [], entries: {},
    settings: { name: "The New Name", moodCheckin: { moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine.", "Still fine."] }] } },
    rooms: { lcm: { name: "LCM Student Center" } },
    events: { picnic: structuredClone(EVENT) },
  };
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, 'event', NULL, 'u-test-0001', 'Robin Example')", [JSON.stringify(doc)]);
}

test("the records file carries the saved settings, feelings, room and event, each in its file's shape", async () => {
  await savedDoc();
  const file = await recordsFile();
  assert.equal(file.schema, RECORDS_SCHEMA);
  assert.deepEqual(file.settings, { name: "The New Name" }, "the settings travel without the feeling check-in's set");
  assert.deepEqual(file.mood, { moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine.", "Still fine."] }] });
  assert.deepEqual(file.rooms, { lcm: { name: "LCM Student Center" } });
  assert.deepEqual(file.events.picnic, cleanHubEvent(EVENT, CTX), "the event travels as the whole record, checked");
  assert.equal(await recordsWaiting(), 4, "all four records wait: the settings, the feelings, the room and the event");
});

test("a saved room travels as it is drawn, field for field — nothing rides along beside it", async () => {
  await freshServer();
  useContent({
    schema: "bss.server/1", site: structuredClone(FLOOR_SITE), mood: structuredClone(FLOOR_MOOD),
    media: { items: [] }, text: {}, editable: {},
    render: { floor: { site: structuredClone(FLOOR_SITE) }, places: { lcm: structuredClone(FLOOR_PLACE) }, hubEvents: [] },
  });
  const doc = { schema: "bss.structure/1", pages: {}, menu: null, removed: [], entries: {}, rooms: { lcm: { name: "LCM Student Center", stray: "not a room word" } } };
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, 'room', NULL, 'u-test-0001', 'Robin Example')", [JSON.stringify(doc)]);
  const file = await recordsFile();
  assert.deepEqual(file.rooms, { lcm: { name: "LCM Student Center" } }, "the stray field the drawing never shows is not handed out");
});

test("a saved room whose place is gone counts as waiting, and the records file refuses it by name", async () => {
  await freshServer();
  useContent({
    schema: "bss.server/1", site: structuredClone(FLOOR_SITE), mood: structuredClone(FLOOR_MOOD),
    media: { items: [] }, text: {}, editable: {},
    render: { floor: { site: structuredClone(FLOOR_SITE) }, places: { lcm: structuredClone(FLOOR_PLACE) }, hubEvents: [] },
  });
  const doc = { schema: "bss.structure/1", pages: {}, menu: null, removed: [], entries: {}, rooms: { "room-gone": { name: "Nowhere" } } };
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, 'room', NULL, 'u-test-0001', 'Robin Example')", [JSON.stringify(doc)]);
  assert.equal(await recordsWaiting(), 1, "the count does not read as though nothing waits");
  await assert.rejects(() => recordsFile(), (e) => e.code === "records.room", "and the file itself refuses, naming the room");
});

test("with nothing saved, the records file is empty of records and nothing waits", async () => {
  await freshServer();
  useContent({
    schema: "bss.server/1", site: structuredClone(FLOOR_SITE), mood: structuredClone(FLOOR_MOOD),
    media: { items: [] }, text: {}, editable: {},
    render: { floor: { site: structuredClone(FLOOR_SITE) }, places: { lcm: structuredClone(FLOOR_PLACE) }, hubEvents: [] },
  });
  const file = await recordsFile();
  assert.deepEqual(Object.keys(file).sort(), ["schema", "version"]);
  assert.equal(await recordsWaiting(), 0);
});

/* ------------------------------------------------------------------ the download door */

const get = (pathname, cookie) => new Request(ORIGIN + pathname, { headers: { accept: "application/json", ...(cookie ? { cookie } : {}) } });
const ip = () => ({ ip: "203.0.113.9" });

async function session(scopes) {
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  await q("INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method, auth_at, seen_at) VALUES ($1, 'u-test-0001', 'Robin Example', $2::jsonb, now() + interval '1 hour', 'connect', now(), now())",
    [hash, JSON.stringify(scopes)]);
  return `bss_staff=${token}`;
}

test("the records file downloads for a publisher, and only for a publisher", async () => {
  await savedDoc();
  const publisher = await session(["site.publish"]);
  const res = await handle(get("/api/staff/records?download=1", publisher), ip());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") || "", /records\.json/);
  const file = JSON.parse(await res.text());
  assert.equal(file.schema, RECORDS_SCHEMA);
  assert.equal(file.events.picnic.title, "Picnic");

  const view = await (await handle(get("/api/staff/records", publisher), ip())).json();
  assert.equal(view.waiting, 4, "the plain read says how many records wait, without the publish gate");

  const editor = await session(["site.edit"]);
  for (const p of ["/api/staff/records", "/api/staff/records?download=1"]) {
    const refused = await handle(get(p, editor), ip());
    assert.equal(refused.status, 403, `an editor without site.publish: ${p}`);
    assert.equal((await refused.json()).error, "staff.forbidden");
  }
  assert.equal((await handle(get("/api/staff/records?download=1"), ip())).status, 401, "and nobody at all without a session");
});

test("Q-1414: a room value a save would refuse is a write-back problem, so no recovery copy is written from it", () => {
  const files = FILES();
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-a": { name: "x".repeat(81) } } }, CTX).join("\n"), /room "room-a": the saved words do not pass the check a save would run \(room\.name\)/, "a name past its limit is refused");
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-a": { steps: { "s-1": { text: "x".repeat(601) } } } } }, CTX).join("\n"), /room "room-a": the saved words do not pass the check a save would run \(room\.text\)/, "step words past their limit are refused");
  assert.match(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-a": { steps: { "s-1": { photo: "m-nope" } } } } }, CTX).join("\n"), /room "room-a": the saved words do not pass the check a save would run \(room\.photo\)/, "a step photo outside the library is refused");
  assert.deepEqual(writeBackProblems(files, { schema: RECORDS_SCHEMA, rooms: { "room-a": { name: "Fine", steps: { "s-1": { text: "Fine.", photo: null } } } } }, CTX), [], "values within the checks still write");
});

/* ---- P19-11 (Q-2666): a different pending bundle standing is preserved ---- */
test("an unproved write-back never overwrites a different bundle already standing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "records-standing-"));
  const bundlePath = path.join(dir, "external.json");
  const standingPath = path.join(dir, "records.json");
  fs.writeFileSync(bundlePath, '{"bundle":"current"}\n');
  fs.writeFileSync(standingPath, '{"bundle":"other"}\n');
  assert.equal(preserveStandingBundle(bundlePath, standingPath, '{"bundle":"current"}\n'), "different-preserved");
  assert.equal(fs.readFileSync(standingPath, "utf8"), '{"bundle":"other"}\n', "the different standing bundle is unchanged");
  fs.writeFileSync(standingPath, '{"bundle":"current"}\n');
  assert.equal(preserveStandingBundle(bundlePath, standingPath, '{"bundle":"current"}\n'), "copied", "an identical standing bundle is no obstacle");
  fs.rmSync(standingPath);
  assert.equal(preserveStandingBundle(bundlePath, standingPath, '{"bundle":"current"}\n'), "copied");
  assert.equal(fs.readFileSync(standingPath, "utf8"), '{"bundle":"current"}\n', "with nothing standing, the bundle is left where the build looks");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Q-3280: a bundle copy that fails is not reported as copied", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "records-copy-fail-"));
  const bundlePath = path.join(dir, "external.json");
  fs.writeFileSync(bundlePath, '{"bundle":"current"}\n');
  const standingPath = path.join(dir, "no-such-folder", "records.json");
  const result = preserveStandingBundle(bundlePath, standingPath, '{"bundle":"current"}\n');
  assert.notEqual(result, "copied", "a copy into a folder that does not exist cannot be reported as copied");
  assert.equal(result, "copy-failed");
  assert.ok(!fs.existsSync(standingPath), "nothing stands at the standing path");
  fs.rmSync(dir, { recursive: true, force: true });
});
