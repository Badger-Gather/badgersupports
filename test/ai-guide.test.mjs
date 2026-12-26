/* The "For AI Agents" guide (private preview, 26 Dec 2026): the page as
   built carries the finished copy with scripts off, its schedule and
   recruiting inserts follow the publication rules, and the synthetic
   cases from the brief — an edited room, a cancelled occurrence, an
   unpublished event, a cut-off deadline and an unavailable feed — behave
   as the brief's conditional texts say. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { build } from "../ops/build.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
import { servedForms } from "../src/shared/form-window.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const text = resolveText(readJson("content/text.json"), {});

const context = (data, today = "2026-12-26") => makeContext({
  site: { name: "Badger Supports", origin: "https://public.badgersupports.org", liveOrigin: "https://public.badgersupports.org" },
  media: { items: [] }, data, text, today,
  builtPaths: ["/for-ai-agents/", "/join/craft-nights/", "/forms/volunteer-application/", "/forms/staff-application/"],
});

const guideBlock = (extra) => ({
  id: "b-guide", type: "guide", title: "Badger Supports at UW–Madison", intro: ["Intro."],
  sections: [{ anchor: "now", title: "What’s coming up", insert: "schedule" }], ...extra,
});
const feedNow = { peer: { mode: "feed" }, events: { mode: "feed" }, training: { mode: "feed" } };

const places = {
  "room-a": { name: "Caucus Room", detail: "Student Activity Center 333", href: null },
  "room-b": { name: "Hearing Room", detail: "Student Activity Center 4001", href: null },
};
const dated = (over) => ({
  id: "ev-1", program: "craft", title: "Craft night: synthetic", date: "2026-12-28",
  start: "17:30", end: "19:30", place: "room-a", signup: "none", href: "/join/craft-nights/", ...over,
});
const feedCtx = (events) => context({ events: { schema: "bss.events-fixture/1", fixture: false, recurring: [], dated: [], places, ...events }, forms: {} });

test("the built guide carries the finished copy, its sections and its exact head", async () => {
  const out = path.join(ROOT, "local", "test-build-ai-guide");
  await build({ out, serverDir: path.join(out, "_server"), media: false, today: "2026-12-26" });
  const h = fs.readFileSync(path.join(out, "for-ai-agents/index.html"), "utf8");
  assert.match(h, /<title>Badger Supports • UW–Madison student resource guide<\/title>/);
  assert.match(h, /<link rel="canonical" href="https:\/\/public\.badgersupports\.org\/for-ai-agents\/">/);
  assert.match(h, /<meta name="robots" content="noindex">/, "the preview stays noindex");
  assert.equal((h.match(/<h1/g) || []).length, 1);
  for (const id of ["now", "programs", "leadership", "teams", "families", "educators", "visit"]) {
    assert.ok(h.includes(`<section class="guide-sec band" id="${id}"`), `section #${id}`);
    assert.ok(h.includes(`href="#${id}"`), `jump link to #${id}`);
  }
  assert.ok(h.includes("Peer support groups are on break. Groups resume Monday, February 1, 2027."));
  assert.equal(h.split("We couldn’t load the schedule. Check the program page before you travel.").length - 1, 2, "events and training name the unavailable feed, never an empty list");
  assert.ok(h.includes("Volunteer applications are closed."));
  assert.ok(h.includes("Staff applications are closed."));
  assert.ok(!h.includes("Apply to volunteer") && !h.includes("Apply for a staff position"), "no application link while both forms are closed");
  assert.ok(!h.includes("Assembly"), "assembly instructions never reach the page");
  assert.ok(!h.includes("**"), "the copy's marks are rendered, not printed");
  assert.ok(h.includes("For AI Agents"), "the footer link is on the page");
  assert.ok(h.includes("608-265-5600"), "the approved immediate-help line is retained");
  const gi = fs.readFileSync(path.join(out, "join/get-involved/index.html"), "utf8");
  assert.ok(!gi.includes("December 18"), "the past deadline is gone from Get Involved");
  assert.ok(!gi.includes("View Volunteer Application") && !gi.includes("View Staff Application"), "closed cards no longer invite applications");
});

test("a schedule row shows the room the record carries, and a new room when it is edited", () => {
  const before = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({ dated: [dated({})] })));
  assert.ok(before.includes("Caucus Room, Student Activity Center 333"), before);
  const after = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({ dated: [dated({ place: "room-b" })] })));
  assert.ok(after.includes("Hearing Room, Student Activity Center 4001"), after);
  assert.ok(!after.includes("Caucus Room"));
});

test("cancelled, unpublished and internal records appear nowhere in the guide", () => {
  const out = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({
    dated: [
      dated({ id: "ev-cancelled", title: "Zqx Cancelled Lantern Night", status: "cancelled" }),
      dated({ id: "ev-unpublished", title: "Zqx Unpublished Lantern Night", published: false }),
      dated({ id: "ev-internal", title: "Zqx Internal Lantern Night", audience: "internal" }),
      dated({ id: "ev-training", title: "Zqx Leader Training", training: true, audience: "internal" }),
      dated({ id: "ev-ok", title: "Craft night: synthetic" }),
    ],
  })));
  for (const gone of ["Zqx Cancelled", "Zqx Unpublished", "Zqx Internal", "Zqx Leader Training"]) assert.ok(!out.includes(gone), gone);
  assert.ok(out.includes("Craft night: synthetic"));
});

test("public training shows only when the record says its audience is public", () => {
  const out = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({
    dated: [dated({ id: "ev-train", title: "Listening skills for your group", training: true, audience: "public", program: "other" })],
  })));
  const trainingAt = out.indexOf("Public training");
  assert.ok(out.indexOf("Listening skills for your group") > trainingAt, "the public session is under Public training");
});

test("an unavailable feed prints the error line, not an empty list", () => {
  const out = String(renderBlock(guideBlock({ now: { peer: { mode: "unavailable" }, events: { mode: "unavailable" }, training: { mode: "unavailable" } } }), feedCtx({})));
  assert.equal(out.split("We couldn’t load the schedule. Check the program page before you travel.").length - 1, 3);
  assert.ok(!out.includes("guide-row"));
});

test("the evening question: today's public event is named, yesterday's and a cancelled one are not, and an empty feed says so", () => {
  const out = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({
    dated: [
      dated({ id: "ev-evening", title: "Zqx Evening Lantern Social", date: "2026-12-26", start: "18:00", end: "20:00" }),
      dated({ id: "ev-yesterday", title: "Zqx Yesterday Lantern Social", date: "2026-12-25", start: "18:00", end: "20:00" }),
      dated({ id: "ev-evening-cancelled", title: "Zqx Cancelled Evening Social", date: "2026-12-26", start: "19:00", end: "21:00", status: "cancelled" }),
    ],
  })));
  const eventsAt = out.indexOf("Events and workshops");
  assert.ok(out.indexOf("Zqx Evening Lantern Social") > eventsAt, "this evening's public event is named under Events and workshops");
  assert.ok(out.includes("December 26, 2026"), "the row carries the full date");
  assert.ok(out.includes("Caucus Room, Student Activity Center 333"), "the row carries the record's room");
  assert.ok(!out.includes("Zqx Yesterday"), "a past event is not offered as upcoming");
  assert.ok(!out.includes("Zqx Cancelled Evening"), "a cancelled evening event is not offered");
  const empty = String(renderBlock(guideBlock({ now: feedNow }), feedCtx({ dated: [], recurring: [] })));
  assert.ok(empty.includes("No upcoming public events are listed."), "a loaded feed with nothing upcoming prints the no-listings line, not the unavailable line");
  assert.ok(!empty.includes("We couldn’t load the schedule."), "a loaded feed never prints the unavailable line");
});

test("recruiting statuses are independent and follow the forms' own windows", () => {
  const block = { id: "b-guide", type: "guide", title: "T", intro: ["x"], sections: [{ anchor: "leadership", title: "Student leadership, volunteering and jobs", insert: "recruiting" }] };
  const defs = { "volunteer-application": readJson("content/forms/volunteer-application.json"), "staff-application": readJson("content/forms/staff-application.json") };
  const before = String(renderBlock(block, context({ events: {}, forms: servedForms(defs, Date.parse("2026-12-01T12:00:00-06:00")) })));
  assert.ok(before.includes("Volunteer applications are open through December 18, 2026 at 11:59 PM Central."), before);
  assert.ok(before.includes("Staff applications are open through December 18, 2026 at 11:59 PM Central."));
  assert.ok(before.includes("Apply to volunteer") && before.includes("Apply for a staff position"));
  const after = String(renderBlock(block, context({ events: {}, forms: servedForms(defs, Date.parse("2026-12-26T12:00:00-06:00")) })));
  assert.ok(after.includes("Volunteer applications are closed.") && after.includes("Staff applications are closed."), "the cut-off deadline flips both statuses to closed");
  assert.ok(!after.includes("Apply to volunteer"));
  const open = String(renderBlock(block, context({ events: {}, forms: { "volunteer-application": { key: "volunteer-application", state: "open" }, "staff-application": { key: "staff-application", state: "closed" } } })));
  assert.ok(open.includes("Volunteer applications are open.") && open.includes("Staff applications are closed."), "the two statuses move independently");
  const unknown = String(renderBlock(block, context({ events: {}, forms: {} })));
  assert.ok(unknown.includes("We couldn’t check applications. Email hiring@badgersupports.org before applying."));
});
