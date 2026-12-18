/* The provenance walk (ops/provenance.mjs): visitor text that merely starts with a date is
   kept, a string that is only a date is not text, and the content the build generates
   visitor-facing pages from — the Hub events records and the Wall of Support fixture —
   is in the discovery list (PR #13, T13-20 and T13-21). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { collectStrings, contentFiles, dateOnly } from "../ops/provenance.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));

test("visitor text that starts with a date is kept (T13-20)", () => {
  const rows = collectStrings({ heading: "2026-09-25 Open House recap: snacks, crafts and therapy dogs" }, "content/pages/example.json");
  assert.deepEqual(rows.map((r) => r.s), ["2026-09-25 Open House recap: snacks, crafts and therapy dogs"]);
});

test("a string that is only a date or datetime is not visitor text (T13-20)", () => {
  assert.equal(dateOnly("2026-09-25"), true);
  assert.equal(dateOnly("2026-09"), true);
  assert.equal(dateOnly("2026-12-18T23:59"), true);
  assert.equal(dateOnly("2026-09-25 Open House recap"), false);
  const rows = collectStrings({ closesAt: "2026-12-18T23:59", endsOn: "2026-11-10", asOf: "2026-11-03" }, "content/pages/example.json");
  assert.deepEqual(rows, []);
});

test("the discovery list includes the Hub events and the Wall fixture (T13-21)", () => {
  const files = contentFiles();
  assert.ok(files.includes("content/hub-events.json"), "content/hub-events.json is walked");
  assert.ok(files.includes("content/fixtures/wall-notes.json"), "content/fixtures/wall-notes.json is walked");
});

test("Hub event text and Wall notes produce provenance rows (T13-21)", () => {
  const hub = collectStrings(read("content/hub-events.json"), "content/hub-events.json");
  assert.ok(hub.some((r) => r.s === "Student Mental Health Hub Open House"), "the Hub event title is a row");
  const wall = collectStrings(read("content/fixtures/wall-notes.json"), "content/fixtures/wall-notes.json");
  assert.ok(wall.some((r) => r.s === "You are valued"), "a Wall note is a row");
  assert.ok(!wall.some((r) => r.s === "2026-11-12"), "the fixture's date value is not a row");
});
