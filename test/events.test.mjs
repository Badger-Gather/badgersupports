/* Event cards and the craft nights page. The page is in sections: a program-colored hero holding
   the notebook of coming nights, what to expect, the nights that have happened as photos, and a
   closing call. Every event here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";

const OUT = path.join(ROOT, "local", "test-build-events");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const section = (page, id) => {
  const m = page.match(new RegExp(`<section [^>]*data-block="${id}"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(m, `section ${id}`);
  return m[0];
};

const TEXT = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")).text).map(([k, v]) => [k, v.text]));
const fixtureContext = (src) => makeContext({ site: {}, media: { items: [] }, data: { events: src }, text: TEXT, today: "2026-10-20" });
const PLACES = { "x-room": { name: "Example Room", detail: "Example Hall" } };

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

test("the craft nights page is in sections, in order", () => {
  const page = read("join/craft-nights/index.html");
  const order = [...page.matchAll(/<section [^>]*data-block="(b-cn-[a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["b-cn-hero", "b-cn-expect", "b-cn-recent", "b-cn-past-work", "b-cn-cta", "b-cn-access"]);
  assert.equal([...page.matchAll(/<h1[ >]/g)].length, 1, "one h1, the hero's");
});

test("the hero is the notebook: the next night first, circled, with its directions and calendar pills", () => {
  const hero = section(read("join/craft-nights/index.html"), "b-cn-hero");
  assert.match(hero, /<h1 id="b-cn-hero-h">Craft Nights<\/h1>/);
  assert.match(hero, /<li class="cnb-item[^"]*"[^>]*data-date="2026-10-20"/);
  assert.match(hero, /<span class="today-tag">/);
  assert.match(hero, /cnb-date--circled/);
  assert.match(hero, /<a href="\/directions\/sac-caucus\/" class="cnb-btn cnb-btn--fill">/);
  assert.match(hero, /<a class="cnb-btn" href="\/calendar\/craft-2026-10-20\.ics">/);
  assert.ok(fs.existsSync(path.join(OUT, "calendar/craft-2026-10-20.ics")));
  assert.equal([...hero.matchAll(/<img /g)].length, 1, "the one framed photo beside it");
  assert.doesNotMatch(hero, /No sign-up/);
});

test("the notebook lists every coming night once; no second list stands after the hero", () => {
  const page = read("join/craft-nights/index.html");
  const hero = section(page, "b-cn-hero");
  assert.match(hero, /href="\/calendar\/craft-2026-11-18\.ics"/, "the later night is on the same sheet");
  assert.match(hero, /<a href="\/directions\/memorial-union-tripp\/" class="cnb-btn cnb-btn--fill">/, "its own details carry its way in");
  assert.doesNotMatch(hero, /class="btn btn--big"/, "the notebook's pills are its actions; no big button stands among them");
  assert.equal([...page.matchAll(/data-block="b-cn-next"/g)].length, 0, "the old list block is gone from the page");
});

test("the nights that have happened are their photos, with no actions", () => {
  const recent = section(read("join/craft-nights/index.html"), "b-cn-recent");
  const list = recent.match(/<ol class="evcards evcards--recent"[^>]*>([\s\S]*?)<\/ol>/)[1];
  assert.equal([...list.matchAll(/<li class="evshot"/g)].length, 4);
  assert.equal([...list.matchAll(/<img /g)].length, 4);
  assert.doesNotMatch(list, /evcard-row|\.ics/);
  assert.match(list, /<div class="evcard-date" aria-hidden="true"><span class="dow">Wed<\/span> <span class="dom">14<\/span> <span class="mon">Oct<\/span><\/div>\s*<div><h3 id="ev-craft-2026-10-14">Decorate a Planter<span class="sr-only">, Wednesday, October 14<\/span>/i);
  assert.ok(!fs.existsSync(path.join(OUT, "calendar/craft-2026-10-14.ics")), "no calendar file for a night that has happened");
});

test("what to expect has its points, and the page closes on one big button", () => {
  const page = read("join/craft-nights/index.html");
  const expect = section(page, "b-cn-expect");
  const points = expect.match(/<ul class="expect-points">([\s\S]*?)<\/ul>/)[1];
  assert.equal([...points.matchAll(/<li>/g)].length, 4);
  assert.equal([...expect.matchAll(/class="ic expect-ic"/g)].length, 4);
  const cta = section(page, "b-cn-cta");
  assert.match(cta, /<a href="\/forms\/programming-feedback\/" class="btn btn--big">/);
  assert.match(cta, /class="go go--light"[^>]*>[\s\S]*?Join Our Email List/);
  assert.equal([...cta.matchAll(/class="btn btn--big"/g)].length, 1);
});

test("no event card carries a program colour", () => {
  for (const p of ["join/craft-nights/index.html", "index.html"]) assert.doesNotMatch(read(p), /class="[^"]*\b(?:program|prog)-(?:peer|craft|workshops|other)\b/, p);
});

test("a recent night with no photo keeps a small card, and a block with no photos has no mosaic", () => {
  const src = {
    places: PLACES,
    dated: [
      { id: "x-past", program: "craft", title: "Example Night", date: "2026-10-01", start: "17:30", end: "19:00", place: "x-room" },
      { id: "x-next", program: "craft", title: "Example Night Two", date: "2026-10-30", start: "17:30", end: "19:00", place: "x-room" },
    ],
  };
  const out = String(BLOCKS.events.render({ id: "b-x", type: "events", title: "Example nights", source: "events", program: "craft" }, fixtureContext(src)));
  assert.doesNotMatch(out, /has-mosaic|evlist-mosaic|evshot/);
  assert.match(out, /<li class="evcard is-recent"/);
  assert.match(out, /href="\/calendar\/x-next\.ics"/);
});

test("a split list with nothing to show keeps an empty hidden place, and a hero with nothing coming says so", () => {
  const only = (date) => ({ places: PLACES, dated: [{ id: "x-1", program: "craft", title: "Example Night", date, start: "17:30", end: "19:00", place: "x-room" }] });
  const future = fixtureContext(only("2026-11-01"));
  assert.equal(String(BLOCKS.events.render({ id: "b-x", type: "events", title: "Recent", source: "events", program: "craft", show: "recent" }, future)), '<section data-block="b-x" hidden></section>');
  assert.equal(String(BLOCKS.events.render({ id: "b-x", type: "events", title: "Schedule", source: "events", program: "craft", show: "upcoming", skip: 1 }, future)), '<section data-block="b-x" hidden></section>');
  const missing = String(BLOCKS.events.render({ id: "b-x", type: "events", title: "Schedule", source: "events", program: "craft", show: "upcoming" }, future));
  assert.match(missing, /href="mailto:directors@badgersupports.org"/);
  assert.match(missing, /Ask About the Location/, "a room with no directions offers a location question");
  assert.doesNotMatch(missing, /<span class="evcard-chip">/);
  const past = fixtureContext(only("2026-10-01"));
  const hero = String(BLOCKS.eventhero.render({ id: "b-x", type: "eventhero", title: "Example Nights", source: "events", program: "craft" }, past));
  assert.match(hero, /<div data-live="next"><p class="evlist-none">/);
  assert.doesNotMatch(hero, /is-feature|btn--big/);
});
