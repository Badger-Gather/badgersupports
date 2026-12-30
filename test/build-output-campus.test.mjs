/* Q-1461: two pages writing the same output file are rejected, and the campus
 * report's `shown` count is the number of events the build actually shows. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT, pageOutputFile, duplicateOutputProblems } from "../ops/build.mjs";
import { readFeedRules } from "../ops/connect-feed.mjs";

test("a page's output file is resolved the way the write loop resolves it", () => {
  assert.equal(pageOutputFile({ path: "/" }), "index.html");
  assert.equal(pageOutputFile({ path: "/explore/" }), "explore/index.html");
  assert.equal(pageOutputFile({ file: "404.html" }), "404.html");
  assert.equal(pageOutputFile({ path: "/ignored/", file: "index.html" }), "index.html");
});

test("two pages writing the same output file are named as a problem", () => {
  const problems = duplicateOutputProblems([
    { id: "pg-home", path: "/" },
    { id: "pg-copy", file: "index.html" },
    { id: "pg-other", path: "/other/" },
  ]);
  assert.equal(problems.length, 1, problems.join("; "));
  assert.match(problems[0], /index\.html/);
  assert.match(problems[0], /pg-home/);
  assert.match(problems[0], /pg-copy/);
  assert.deepEqual(duplicateOutputProblems([
    { id: "pg-home", path: "/" },
    { id: "pg-missing", file: "404.html" },
    { id: "pg-other", path: "/other/" },
  ]), []);
});

const RULES = { ...readFeedRules(ROOT), exports: { team: false, wall: false } };
const RESOURCES = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8"));
const RESOURCE_REPLY = { ok: true, schema: 1, catalogVersion: "cat-1", sourceUpdatedAt: "2026-08-02T04:30:00.000Z", publication: { updatedBy: "who-ticked-it-xq7" }, unchanged: false, resources: RESOURCES.resources };
const EVENTS = {
  ok: true, schema: 1, version: "ev-1", tz: "America/Chicago", today: "2026-10-20", until: "2026-12-15", unchanged: false,
  weekly: [],
  events: [
    { id: "e1", type: "craft", title: "Craft night: paint an example", short: "Paint an example", date: "2026-10-21", endDate: "2026-10-21", start: "17:30", end: "19:30", room: "SAC Caucus Room", full: true },
    { id: "e-far", type: "craft", title: "Craft night: far future example", short: "", date: "2027-03-01", endDate: "2027-03-01", start: "17:30", end: "19:30", room: "SAC Caucus Room", full: false },
  ],
};
const uwRows = JSON.parse(fs.readFileSync(new URL("./fixtures/campus-uw.json", import.meta.url), "utf8"));
const unionXml = fs.readFileSync(new URL("./fixtures/campus-union.xml", import.meta.url), "utf8");

function cfg({ campusDown = false, unionDown = false } = {}) {
  return {
    url: "https://connect.test", keyId: "test-key", secret: "x".repeat(40),
    fetch: async (url, init) => {
      const u = String(url);
      if (u.startsWith("https://connect.test")) {
        const action = JSON.parse(init.body).action;
        const replies = { publicEvents: EVENTS, publicResourceExport: RESOURCE_REPLY };
        return { json: async () => replies[action] || { ok: false, error: "Unknown action." } };
      }
      if (campusDown) throw new Error("campus feeds down");
      if (unionDown && u.includes("union.wisc.edu")) throw new Error("union feed down");
      if (u.includes("today.wisc.edu")) return { ok: true, json: async () => uwRows };
      if (u.includes("union.wisc.edu")) return { ok: true, text: async () => unionXml };
      throw new Error(`unexpected fetch ${u}`);
    },
  };
}

const builtCampus = (serverDir) => JSON.parse(fs.readFileSync(path.join(serverDir, "server.json"), "utf8")).campus.built;

test("the success branch's shown count is the final list, Badger events included", async () => {
  const out = path.join(ROOT, "local", "test-build-q1461-success");
  const serverDir = path.join(out, "_server");
  const report = await build({ production: true, feedRules: RULES, connectConfig: cfg(), out, serverDir, media: false, today: "2026-10-20", log: () => {} });
  const built = builtCampus(serverDir);
  assert.ok(built.events.some((e) => e.badger), "the final list includes a Badger event, so the count can differ from the feeds' own");
  assert.equal(report.campus.shown, built.events.length, `shown ${report.campus.shown} vs final list ${built.events.length}`);
});

test("Q-2677: a one-feed-failed build preserves the partial flag on its campus data", async () => {
  const out = path.join(ROOT, "local", "test-build-q2677-partial");
  const serverDir = path.join(out, "_server");
  await build({ production: true, feedRules: RULES, connectConfig: cfg({ unionDown: true }), out, serverDir, media: false, today: "2026-10-20", log: () => {} });
  const built = builtCampus(serverDir);
  assert.equal(built.partial, true, "the partial status from fetchCampusEvents reaches the built campus data");
  assert.equal(built.stale, false);
  const out2 = path.join(ROOT, "local", "test-build-q2677-complete");
  await build({ production: true, feedRules: RULES, connectConfig: cfg(), out: out2, serverDir: path.join(out2, "_server"), media: false, today: "2026-10-20", log: () => {} });
  assert.equal(builtCampus(path.join(out2, "_server")).partial, false, "a complete read carries partial: false");
});

test("the fallback branch's shown count is the final list, after the window filter", async () => {
  const out = path.join(ROOT, "local", "test-build-q1461-fallback");
  const serverDir = path.join(out, "_server");
  const report = await build({ production: true, feedRules: RULES, connectConfig: cfg({ campusDown: true }), out, serverDir, media: false, today: "2026-10-20", log: () => {} });
  const built = builtCampus(serverDir);
  assert.equal(built.stale, true);
  assert.deepEqual(built.events.map((e) => e.id), ["badger-connect-e1"], "only the in-window Badger event is shown; the far-future one is filtered out");
  assert.equal(report.campus.shown, built.events.length, `shown ${report.campus.shown} vs final list ${built.events.length}`);
});
