/* Atomic file replacement (Q-1457, faults T13-M3 / T13-M10 / T13-19 / T13-25): the ops
   tools that rewrite a file the site depends on must never leave it truncated, half
   written, or one generation ahead of its pair. ops/courses.mjs writes the courses
   fixture, ops/write-back.mjs writes the records recovery files, and
   ops/transit-build.mjs writes the transit artifact pair — all three now go through
   the shared temp-write-then-rename helper in ops/atomic-write.mjs. The people and
   places here are fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { writeBack, readTree, recordsStandingProblems } from "../ops/write-back.mjs";
import { refreshTransit } from "../ops/transit-build.mjs";
import { RECORDS_SCHEMA } from "../src/shared/records.mjs";

const OPS = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../ops");
const tmpFiles = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).includes(".tmp-"));

/* ------------------------------------------------------------------ the helper */

test("the helper replaces a file whole and leaves no temporary behind", async () => {
  const { writeFileAtomicSync } = await import("../ops/atomic-write.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-"));
  const file = path.join(dir, "data.json");
  fs.writeFileSync(file, "old\n");
  writeFileAtomicSync(file, "new\n");
  assert.equal(fs.readFileSync(file, "utf8"), "new\n");
  assert.deepEqual(tmpFiles(dir), []);
});

test("a failed replacement leaves the target exactly as it was", async () => {
  const { writeFileAtomicSync } = await import("../ops/atomic-write.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-"));
  const file = path.join(dir, "data.json");
  fs.mkdirSync(file); /* the target is a directory: the rename cannot land */
  assert.throws(() => writeFileAtomicSync(file, "new\n"));
  assert.ok(fs.statSync(file).isDirectory(), "the target stands untouched");
  assert.deepEqual(tmpFiles(dir), [], "and the temporary file is cleaned up");
});

test("a set is staged before any file moves: a staging failure changes nothing", async () => {
  const { replaceFilesSync } = await import("../ops/atomic-write.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-"));
  const a = path.join(dir, "a.json");
  fs.writeFileSync(a, "old a\n");
  assert.throws(() => replaceFilesSync([
    { file: a, data: "new a\n" },
    { file: path.join(dir, "no-such-dir", "b.json"), data: "new b\n" },
  ]));
  assert.equal(fs.readFileSync(a, "utf8"), "old a\n", "the first file was not replaced before the second failed");
  assert.deepEqual(tmpFiles(dir), []);
});

test("a set with an unreadable target stops before anything is staged or replaced", async () => {
  const { replaceFilesSync } = await import("../ops/atomic-write.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-"));
  const a = path.join(dir, "a.json");
  const b = path.join(dir, "b.json");
  fs.writeFileSync(a, "old a\n");
  fs.mkdirSync(b); /* a directory cannot be read back or renamed over */
  assert.throws(() => replaceFilesSync([
    { file: a, data: "new a\n" },
    { file: b, data: "new b\n" },
  ]));
  assert.equal(fs.readFileSync(a, "utf8"), "old a\n", "the first file is untouched, not left a generation ahead");
  assert.ok(fs.statSync(b).isDirectory());
  assert.deepEqual(tmpFiles(dir), []);
});

/* ------------------------------------------- the permanent source check (grep-style) */

test("the three fixed write sites hold no direct overwrite: each goes through the helper", () => {
  for (const [file, marker] of [
    ["courses.mjs", "writeFileAtomicSync"],
    ["write-back.mjs", "replaceFilesSync"],
    ["transit-build.mjs", "replaceFilesSync"],
  ]) {
    const src = fs.readFileSync(path.join(OPS, file), "utf8");
    assert.ok(src.includes('from "./atomic-write.mjs"'), `${file} imports the shared helper`);
    assert.ok(src.includes(marker), `${file} writes through ${marker}`);
    assert.ok(!/fs\.writeFileSync\(/.test(src), `${file} has no direct fs.writeFileSync overwrite left`);
  }
});

/* ------------------------------------------------------------------ the write-back */

const SITE = { schema: "bss.site/1", name: "Old Name", description: "The old description.", safetyExitUrl: "https://www.google.com/", craftPhotoCount: 6, craftLayout: "grid", nav: [{ id: "home" }], footer: { accessibilityEmail: "old@example.org", columns: [{ id: "c1" }] } };
const MOOD = { schema: "bss.mood/1", provenance: "A note about where the set came from.", analytics: "never", moods: [{ id: "ok", emoji: "🙂", label: "Okay", color: "#00693c", messages: ["Fine."] }], after: "Thanks.", afterHref: null };
const PLACE = { schema: "bss.place/1", id: "room-a", published: true, name: "Room A", short: "A", building: "Hall", where: "Kitchen", address: "1 Example St", links: [{ label: "Map", href: "https://example.org/" }], steps: [{ id: "s-1", text: "The old step.", photo: null }], note: "", aliases: [], source: "file" };
const EVENT = { schema: "bss.hubevent/1", id: "picnic", path: "/initiatives/picnic/", hidden: false, order: 2, title: "Picnic", description: "", label: "", lead: "", body: [], details: [], photos: [], primary: null, links: [], peopleTitle: "", people: [], highlights: null, programme: null, gallery: [], place: null, directionsTitle: "" };
const HUB = { schema: "bss.hubevents/1", about: "The file's own words about itself.", events: [EVENT] };
const BUNDLE = () => ({
  schema: RECORDS_SCHEMA, version: "3",
  settings: { name: "New Name" },
  mood: { moods: [{ id: "tired", emoji: "😴", label: "Tired", color: "#a40000", messages: ["Rest."] }] },
  rooms: { "room-a": { name: "Room A, renamed" } },
  events: { picnic: { ...EVENT, title: "The Big Picnic" } },
});

function tempTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-tree-"));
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

test("T13-M10: a write-back whose last target cannot be written leaves every target at its previous content", () => {
  const { root, put } = tempTree();
  put("content/records.json", BUNDLE());
  const placesDir = path.join(root, "content/places");
  const roomFile = path.join(placesDir, "room-a.json");
  fs.chmodSync(roomFile, 0o444); /* the room file itself refuses an in-place overwrite */
  fs.chmodSync(placesDir, 0o500); /* and its replacement cannot be staged beside it */
  try {
    assert.throws(() => writeBack({ root }));
  } finally {
    fs.chmodSync(placesDir, 0o700);
    fs.chmodSync(roomFile, 0o644);
  }
  const tree = readTree(root);
  assert.equal(tree.site.name, "Old Name", "site.json was not overwritten before the failure");
  assert.equal(tree.mood.moods[0].id, "ok", "mood.json was not overwritten before the failure");
  assert.equal(tree.hub.events[0].title, "Picnic", "hub-events.json was not overwritten before the failure");
  assert.equal(tree.places["room-a"].name, "Room A");
  assert.ok(fs.existsSync(path.join(root, "content/records.json")), "the records file is kept, so the write-back can be run again");
  assert.deepEqual(tmpFiles(root), [], "no staged temporary is left behind");
});

test("T13-25: a records bundle held as an external file is visible to the standing check when it is named", () => {
  const { root, put } = tempTree();
  const extDir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-ext-"));
  const ext = path.join(extDir, "records.json");
  fs.writeFileSync(ext, `${JSON.stringify(BUNDLE(), null, 2)}\n`);
  assert.deepEqual(recordsStandingProblems(root), [], "nothing stands in content/, so the build's own call sees nothing");
  const standing = recordsStandingProblems(root, ext);
  assert.equal(standing.length, 1, "the named external bundle is checked against the files");
  assert.match(standing[0], /room "room-a"/);

  writeBack({ root, file: ext });
  assert.ok(!fs.existsSync(ext), "a finished external write-back removes its records file");
  assert.equal(readTree(root).places["room-a"].name, "Room A, renamed");
  assert.deepEqual(recordsStandingProblems(root, ext), [], "and nothing stands afterwards");
  void put;
});

/* ------------------------------------------------------------------ the transit pair */

const GTFS = {
  "stops.txt": ["stop_id,stop_code,stop_name,stop_lat,stop_lon", "a1,0001,Alpha West,43.0700,-89.4100", "a2,0002,Alpha Mid,43.0750,-89.4050", "a3,0003,Alpha East,43.0752,-89.4000", "b1,0004,Beta South,43.0600,-89.4050"].join("\n"),
  "routes.txt": ["route_id,route_short_name,route_long_name,route_color,route_text_color,route_sort_order", "RA,A,Alpha Line,FF0000,FFFFFF,1", "RB,B,Beta Line,00FF00,000000,2"].join("\n"),
  "trips.txt": ["trip_id,route_id,service_id,trip_headsign,direction_id,shape_id", "t1,RA,wd,ALPHA EAST,0,shp-a", "t2,RA,wd,ALPHA EAST,0,shp-a", "t3,RA,wd,ALPHA EAST,0,shp-a", "t4,RB,sat,BETA SOUTH,1,shp-b"].join("\n"),
  "stop_times.txt": ["trip_id,arrival_time,departure_time,stop_id,stop_sequence", "t1,08:00:00,08:00:00,a1,1", "t1,08:05:00,08:05:00,a2,2", "t1,08:09:00,08:09:00,a3,3", "t2,09:00:00,09:00:00,a1,1", "t2,09:05:00,09:05:00,a2,2", "t2,09:09:00,09:09:00,a3,3", "t3,10:00:00,10:00:00,a1,1", "t3,10:07:00,10:07:00,a2,2", "t3,10:11:00,10:11:00,a3,3", "t4,11:00:00,11:00:00,b1,1", "t4,11:06:00,11:06:00,a2,2"].join("\n"),
  "shapes.txt": ["shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence", "shp-a,43.0700,-89.4100,1", "shp-a,43.0730,-89.4060,2", "shp-a,43.0750,-89.4050,3", "shp-a,43.0752,-89.4000,4", "shp-b,43.0600,-89.4050,1", "shp-b,43.0750,-89.4050,2"].join("\n"),
  "calendar.txt": ["service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date", "wd,1,1,1,1,1,0,0,20260101,20261231", "sat,0,0,0,0,0,1,0,20260101,20261231"].join("\n"),
  "calendar_dates.txt": ["service_id,date,exception_type", "wd,20260703,2", "sat,20260703,1"].join("\n"),
  "feed_info.txt": ["feed_publisher_name,feed_version,feed_start_date,feed_end_date", "Metro Transit-City of Madison,FIX,20260101,20261231"].join("\n"),
};

/* A stored (method 0) ZIP with a central directory — just what ops/transit-build.mjs reads. */
function zipStored(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text), nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(0, 10);
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    centrals.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const feedFetch = () => {
  const buf = zipStored(Object.entries(GTFS));
  return async () => ({ ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
};

test("T13-19: a transit refresh that fails on the second artifact leaves the pair at one generation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-atomic-transit-"));
  fs.writeFileSync(path.join(dir, "panels.json"), JSON.stringify({ panels: [{ id: "mid", label: "Alpha Mid", stops: ["a2"] }] }));
  fs.writeFileSync(path.join(dir, "transit-data.json"), "previous generation\n");
  fs.mkdirSync(path.join(dir, "schedule.json")); /* the second replacement cannot land */
  await assert.rejects(() => refreshTransit({ fetchImpl: feedFetch(), dir }));
  assert.equal(fs.readFileSync(path.join(dir, "transit-data.json"), "utf8"), "previous generation\n", "the first artifact was not left a generation ahead of its pair");
  assert.deepEqual(tmpFiles(dir), [], "no staged temporary is left behind");

  fs.rmdirSync(path.join(dir, "schedule.json"));
  await refreshTransit({ fetchImpl: feedFetch(), dir });
  const client = JSON.parse(fs.readFileSync(path.join(dir, "transit-data.json"), "utf8"));
  const schedule = JSON.parse(fs.readFileSync(path.join(dir, "schedule.json"), "utf8"));
  assert.equal(client.downloaded, schedule.downloaded, "a successful refresh writes both artifacts as one generation");
  assert.equal(client.feed.version, "FIX");
});

test("Q-3299: a transit refresh treats a missing calendar file as empty", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-transit-optional-"));
  fs.writeFileSync(path.join(dir, "panels.json"), JSON.stringify({ panels: [{ id: "mid", label: "Alpha Mid", stops: ["a2"] }] }));
  const noDates = Object.entries(GTFS).filter(([name]) => name !== "calendar_dates.txt");
  const buf1 = zipStored(noDates);
  const fetch1 = async () => ({ ok: true, status: 200, arrayBuffer: async () => buf1.buffer.slice(buf1.byteOffset, buf1.byteOffset + buf1.byteLength) });
  const out1 = await refreshTransit({ fetchImpl: fetch1, dir });
  assert.equal(out1.schedule.feed.version, "FIX", "a feed with no calendar_dates.txt refreshes");
  assert.deepEqual(out1.schedule.exceptions, {}, "the missing exception file reads as no exceptions");
  const noCalendar = Object.entries(GTFS).filter(([name]) => name !== "calendar.txt");
  const buf2 = zipStored(noCalendar);
  const fetch2 = async () => ({ ok: true, status: 200, arrayBuffer: async () => buf2.buffer.slice(buf2.byteOffset, buf2.byteOffset + buf2.byteLength) });
  const out2 = await refreshTransit({ fetchImpl: fetch2, dir });
  assert.equal(out2.schedule.feed.version, "FIX", "a feed with no calendar.txt refreshes on its dated exceptions alone");
  assert.ok(out2.schedule.services.length >= 1, "services named only by calendar_dates still stand");
});
