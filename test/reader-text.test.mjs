/* Reader text: the words of a listing as a screen reader — or any plain text view — meets
   them. Pieces that CSS alone sets apart (a date block's three stacked words, a title and
   the time after it, a row of tags) must carry their own spaces in the text, or they are
   read as one joined word ("Tue8Dec", "Pop-Up2–5 PM"). The text of a listing here is its
   raw text: tags stripped, block ends become a break, nothing else smoothed over, so a
   join with no space in it shows exactly as it reads. Every event and place is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { eventCard } from "../src/render/blocks/exploreevents.mjs";
import { resourceCard } from "../src/render/blocks/resources.mjs";

const TEXT = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")).text).map(([k, v]) => [k, v.text]));
const textOf = (markup) => String(markup)
  .replace(/<\/(div|li|p|h1|h2|h3|h4|ul|ol|section|article|header|summary)>/g, "\n")
  .replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim();
const innerText = (markup, re) => {
  const m = String(markup).match(re);
  assert.ok(m, `markup carries ${re}`);
  return textOf(m[1]);
};
/* The joins this file exists to catch, wherever they turn up: a weekday glued to its day
   number, and a word glued to a time ("Pop-Up2–5"). */
const assertUnjoined = (text, where) => {
  assert.doesNotMatch(text, /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\d/, `${where}: a weekday is glued to its day number in "${text}"`);
  assert.doesNotMatch(text, /[A-Za-z]\d+–\d/, `${where}: a word is glued to a time in "${text}"`);
  assert.doesNotMatch(text, /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/, `${where}: date words are glued together in "${text}"`);
};

const HUB = { name: "Student Mental Health Hub", detail: "Student Activity Center 3203", href: "/directions/sac-mhh/" };
const POP = { id: "x1", program: "craft", title: "Finals De-Stress Pop-Up", short: "Finals De-Stress Pop-Up", date: "2026-12-08", start: "14:00", end: "17:00", place: "hub", signup: "none" };
const SRC = { recurring: [], dated: [POP], places: { hub: HUB } };
const ctx = (today, data) => makeContext({ site: {}, media: { items: [] }, data, text: TEXT, today });

test("a program's next-dates list reads its date, title and time apart", () => {
  const out = BLOCKS.program.render(
    { id: "b-x", type: "program", variant: "gallery", program: "craft", heading: "h2", title: "Craft Nights", photos: [], upcoming: { program: "craft", count: 2, label: "Next Craft Nights" } },
    ctx("2026-12-07", { events: SRC }),
  );
  assert.equal(innerText(out, /<div class="dateblock"[^>]*>([\s\S]*?)<\/div>/), "Tue 8 Dec", "the date block's three words carry their spaces");
  const item = innerText(out, /<ul class="next-list">([\s\S]*?)<\/ul>/);
  assert.ok(item.includes("Finals De-Stress Pop-Up Tuesday, December 8, 2–5 PM · Student Mental Health Hub"), `the item reads date, title, time and place apart: "${item}"`);
  assertUnjoined(item, "program next-dates list");
});

test("a room's next-here list reads its date, title and time apart", () => {
  const room = { name: "Example Room", detail: "", href: null };
  const src = { recurring: [], dated: [{ ...POP, place: "x-room" }], places: { "x-room": room } };
  const out = BLOCKS.directions.render(
    { id: "b-x", type: "directions", place: "x-room", heading: "h2" },
    ctx("2026-12-07", { events: src, places: { "x-room": { id: "x-room", name: "Example Room", address: "333 Example Street", kind: "room", steps: [], links: [] } } }),
  );
  assert.equal(innerText(out, /<div class="dateblock"[^>]*>([\s\S]*?)<\/div>/), "Tue 8 Dec");
  const item = innerText(out, /<ul class="next-list">([\s\S]*?)<\/ul>/);
  assert.ok(item.includes("Finals De-Stress Pop-Up Tuesday, December 8, 2–5 PM"), `the item reads title, date and time apart: "${item}"`);
  assertUnjoined(item, "directions next-here list");
});

test("the week's timetable reads each row's date, title and place apart", () => {
  const week = { ...SRC, dated: [POP,
    { id: "x2", program: "other", title: "Example Winter Social", short: "Example Winter Social", date: "2026-12-21", start: "18:00", end: "20:00", place: "hub", signup: "none" },
    { id: "x3", program: "other", title: "Example Finals Week", short: "Example Finals Week", date: "2026-12-08", endDate: "2026-12-10", start: "09:00", end: "21:00", place: "hub", signup: "none" }] };
  const out = BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, ctx("2026-12-07", { events: week }));
  for (const m of String(out).matchAll(/<div class="dateblock"[^>]*>([\s\S]*?)<\/div>/g)) {
    assert.match(textOf(m[1]), /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/, `a date block reads as three words: "${textOf(m[1])}"`);
  }
  const text = textOf(out);
  assert.ok(text.includes("Finals De-Stress Pop-Up Student Mental Health Hub"), "a row's title and its place are apart");
  assert.ok(text.includes("Example Winter Social Student Mental Health Hub"), "a later row's title and its place are apart");
  assert.ok(text.includes("Example Finals Week Tue Dec 8"), "a run of days follows its title with a space");
  assert.doesNotMatch(text, /Week(Tue|Tuesday)/, "a run of days is not glued to its title");
  assertUnjoined(text, "timetable");
});

test("an event card reads its date block and heading apart", () => {
  const out = BLOCKS.events.render(
    { id: "b-x", type: "events", title: "Craft Nights", source: "events", program: "craft", show: "upcoming", count: 3, recent: 0 },
    ctx("2026-12-07", { events: SRC }),
  );
  assert.equal(innerText(out, /<div class="evcard-date"[^>]*>([\s\S]*?)<\/div>/), "Tue 8 Dec 2–5 PM", "the card's date block reads day, date, month and time apart");
  const text = textOf(out);
  assert.ok(text.includes("Finals De-Stress Pop-Up, Tuesday, December 8, 2–5 PM"), "the card's heading reads title, date and time apart");
  assertUnjoined(text, "event card");
});

test("an explorer card reads its date block and its Today apart from the time", () => {
  const e = { start: "2026-12-08T20:00:00Z", end: "2026-12-08T23:00:00Z", title: "Finals De-Stress Pop-Up", place: "Student Mental Health Hub", badger: true, sources: [{ name: "Example Events" }] };
  const c = ctx("2026-12-07", {});
  assert.equal(innerText(eventCard(c, e, "2026-12-07"), /<div class="cecard-date[^"]*"[^>]*>([\s\S]*?)<\/div>/), "Tue 8 Dec");
  const meta = innerText(eventCard(c, e, "2026-12-08"), /<p class="cecard-meta">([\s\S]*?)<\/p>/);
  assert.ok(meta.includes("Today 2–5 PM"), `on the day itself, Today and the time are apart: "${meta}"`);
  assert.doesNotMatch(meta, /Today\d/, "Today is not glued to the time");
  assertUnjoined(textOf(eventCard(c, e, "2026-12-07")), "explorer card");
});

test("a resource card's tags read apart, and a directory heading's two lines read apart", () => {
  const c = ctx("2026-12-07", {});
  const topicOf = new Map([["food", "Food"], ["money", "Money & Aid"]]);
  const card = resourceCard({ id: "x1", name: "Example Pantry", primaryCategory: "food", categories: ["food", "money"], cost: { code: "free" }, location: { campus: "on_campus" } }, c, topicOf);
  const tags = innerText(card, /<p class="res-tags">([\s\S]*?)<\/p>/);
  assert.equal(tags, `Food Money & Aid ${TEXT["resources.cost.free"]} ${TEXT["resources.where.onCampus"]}`, "each tag is its own word group");
  const dir = BLOCKS.directory.render(
    { id: "b-x", type: "directory", title: "Directory", groups: [{ id: "g1", title: "First Floor", label: "Student Activity Center", items: [{ name: "Example Room" }] }] },
    c,
  );
  assert.equal(innerText(dir, /<h3>([\s\S]*?)<\/h3>/), "First Floor Student Activity Center", "the heading's title and second line are apart");
});
