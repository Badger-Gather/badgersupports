/* The Craft Nights notebook (the event hero's notebook variant, from the approved notebook
   design): the coming nights on one taped sheet — the next three as rows, the nearest night's
   date circled with its actions under its row, every further night behind Show more, and each
   night's full details under its row. The b-cn-next list block is gone: its nights are the
   sheet's, listed once. Every event here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { BLOCKS, renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { eventSections, forgetEvents } from "../netlify/lib/live-events.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { chicagoOffset } from "../src/render/events.mjs";

const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const page = () => read("content/pages/craft-nights.json");
const heroBlock = () => page().blocks.find((b) => b.id === "b-cn-hero");
const text = Object.fromEntries(Object.entries(read("content/text.json").text).map(([k, v]) => [k, v.text]));
const PLACES = { changed: { name: "Changed Example Room", href: "/directions/sac-caucus/" }, hub: { name: "Example Hub", detail: "Room 201", href: "/directions/sac-mhh/" } };
const ev = (id, date, extra = {}) => ({ id: id.toLowerCase().replaceAll(" ", "-"), title: id, program: "craft", date, start: "17:00", end: "18:00", place: "changed", media: "m-people-nostalgic", ...extra });
const src = (dated) => ({ recurring: [], dated, places: PLACES });
const ctx = (events, { stale = false, block = heroBlock() } = {}) => makeContext({ site: read("content/site.json"), media: read("media/manifest.json"), text, today: "2026-11-03", now: Date.parse("2026-11-03T12:00:00-06:00"), builtPaths: ["/directions/sac-caucus/", "/directions/sac-mhh/", "/join/email-list/", "/forms/programming-feedback/"], data: { events, eventsState: { stale } } });
const render = (events, opts) => String(renderBlock(heroBlock(), ctx(events, opts)));
const rows = (out) => [...out.matchAll(/<li class="cnb-item[^"]*"[^>]*>/g)];
const seven = () => src([ev("Night One", "2026-11-03"), ev("Night Two", "2026-11-05", { place: "hub" }), ev("Night Three", "2026-11-10"), ev("Night Four", "2026-11-12"), ev("Night Five", "2026-11-17"), ev("Night Six", "2026-11-19"), ev("Night Seven", "2026-11-24")]);

test("the page carries no separate upcoming list: the notebook holds the b-cn-next anchor", () => {
  assert.equal(page().blocks.some((b) => b.id === "b-cn-next"), false, "the b-cn-next block is consolidated away");
  const out = render(seven());
  assert.match(out, /<div class="cnb" id="b-cn-next" data-live="next" data-cnb>/, "the sheet stands where the list's anchor was");
  assert.equal([...out.matchAll(/data-live="next"/g)].length, 1, "one live part, so a refresh swaps the sheet only");
});

test("zero nights: the sheet says more are coming, with the ways to ask and to hear", () => {
  const out = render(src([]));
  assert.match(out, /More Craft Nights Coming Soon!/);
  assert.match(out, /href="\/forms\/programming-feedback\/"/, "suggest a craft night");
  assert.match(out, /href="\/join\/email-list\/#b-form-email-list"/, "the email list");
  assert.equal(rows(out).length, 0);
  assert.doesNotMatch(out, /data-cnb-more|cnb-actions|\.ics/);
});

test("one and two nights: rows without a Show more button", () => {
  for (const dated of [[ev("Only Night", "2026-11-03")], [ev("Night One", "2026-11-03"), ev("Night Two", "2026-11-05")]]) {
    const out = render(src(dated));
    assert.equal(rows(out).length, dated.length);
    assert.doesNotMatch(out, /data-cnb-more/, "nothing more to show");
    assert.equal((out.match(/cnb-date--circled/g) || []).length, 1, "the nearest night is circled");
  }
});

test("three nights exactly fill the sheet; six or more stand behind Show more", () => {
  const three = render(src(seven().dated.slice(0, 3)));
  assert.equal(rows(three).length, 3);
  assert.doesNotMatch(three, /data-cnb-more/);
  const out = render(seven());
  assert.equal(rows(out).length, 7, "every coming night is on the sheet, none cut off at six");
  const btn = out.match(/<button[^>]*data-cnb-more[^>]*>/);
  assert.ok(btn, "the Show more button stands after the third night");
  assert.match(btn[0], /aria-expanded="false"/);
  assert.match(btn[0], /aria-controls="b-cn-hero-list"/);
  assert.ok(out.indexOf("data-cnb-more") > out.indexOf("Night Seven"), "the button follows the list it opens");
  assert.match(out, /Show more Craft Nights/);
  for (const title of ["Night One", "Night Two", "Night Three", "Night Four", "Night Five", "Night Six", "Night Seven"])
    assert.equal(out.split(title).length - 1 >= 1, true, title);
});

test("the name colours cycle purple, teal, berry down the whole sheet, expanded rows included", () => {
  const out = render(seven());
  assert.deepEqual([...out.matchAll(/cnb-title cnb-name--(purple|teal|berry)/g)].map((m) => m[1]), ["purple", "teal", "berry", "purple", "teal", "berry", "purple"]);
  assert.deepEqual([...out.matchAll(/cnb-d-title cnb-name--(purple|teal|berry)/g)].map((m) => m[1]), ["purple", "teal", "berry", "purple", "teal", "berry", "purple"], "a night's details carry the same colour as its row");
  assert.doesNotMatch(out, /cnb-hl|linear-gradient/, "no highlighter mark is painted behind a name");
});

test("the nearest night carries the design's two pills: directions filled, calendar beside it", () => {
  const out = render(seven());
  const first = out.slice(out.indexOf("Night One"), out.indexOf("Night Two"));
  assert.match(first, /class="cnb-btn cnb-btn--fill"[^>]*>[\s\S]*?Get Directions/, "directions is the filled pill");
  assert.match(first, /href="\/directions\/sac-caucus\/"/, "to the room of the night itself");
  assert.match(first, /<a class="cnb-btn" href="\/calendar\/night-one\.ics">/, "the calendar file of the same night");
  assert.match(first, /Add to Calendar/);
  assert.equal((out.match(/<\/details>\s*<div class="cnb-actions">/g) || []).length, 1, "actions stand under the nearest night's row only; the rest live in the nights' details");
  const second = out.slice(out.indexOf("Night Two"), out.indexOf("Night Three"));
  assert.match(second, /cnb-meta-room">Example Hub</, "the room stands in the row's line");
  assert.match(second, /cnb-meta-detail">Room 201</, "its detail beside it on a wide sheet, under it on a narrow one");
});

test("a long title wraps in its colour and keeps its row", () => {
  const long = "An Especially Long Evening of Bedazzling, Beading and Bracelet Making Together";
  const out = render(src([ev(long, "2026-11-03"), ev("Night Two", "2026-11-05")]));
  assert.match(out, new RegExp(`cnb-name--purple">${long.replaceAll(" ", "\\s")}<`));
  assert.equal(rows(out).length, 2);
});

test("a night's details read in order, its two short texts written as one description", () => {
  const out = render(src([ev("Night One", "2026-11-03", { tagline: "A bright start.", note: "Bring an item of your own." })]));
  const detail = out.slice(out.indexOf('class="cnb-detail"'));
  assert.match(detail, /cnb-d-title cnb-name--purple">Night One</, "the name, in its colour, first");
  assert.match(detail, /<p class="cnb-d-desc">A bright start\. Bring an item of your own\.<\/p>/, "tagline and note as one paragraph");
  assert.doesNotMatch(detail, /cnb-d-tag"|cnb-d-note"/, "no rival intro and description paragraphs");
  assert.ok(detail.indexOf("cnb-d-when") < detail.indexOf("cnb-d-where") && detail.indexOf("cnb-d-where") < detail.indexOf("cnb-d-desc"), "day and time, then the room, then the description");
  const hub = render(src([ev("Night Two", "2026-11-05", { place: "hub" })]));
  assert.match(hub, /<strong>Example Hub<\/strong><span class="where-detail">/, "the building and floor stand as their own line under the room, never run into it");
});

test("the pop-up stands over a dimmed page, taped like the sheet", () => {
  const out = render(seven());
  assert.match(out, /<div class="cnb-scrim" data-cnb-scrim hidden><\/div>/, "the dim layer stands ready, hidden until a night is chosen");
  assert.match(out, /<span class="cnb-dialog-tape" aria-hidden="true"><\/span>/, "the pop-up wears the sheet's tape");
  const client = fs.readFileSync(path.join(ROOT, "src/client/notebook.js"), "utf8");
  assert.match(client, /scrim\.hidden = false/, "choosing a night dims the page");
  assert.match(client, /scrim\.hidden = true/, "closing the pop-up lifts the dim");
  assert.match(client, /scrim\?\.addEventListener\("click"/, "pressing the dim closes the pop-up");
});

test("a cancelled night is marked, keeps its details, and is never the nearest night", () => {
  const out = render(src([ev("Called Off", "2026-11-03", { status: "cancelled" }), ev("Still On", "2026-11-05")]));
  const items = out.split(/<li class="cnb-item/).slice(1);
  assert.equal(items.length, 2);
  assert.match(items[0], /cancelled-tag/);
  assert.doesNotMatch(items[0], /cnb-date--circled|cnb-btn/, "no circle, no actions on a cancelled night");
  assert.match(items[1], /cnb-date--circled/, "the circle moves to the first night that is happening");
  assert.match(items[1], /Get Directions/);
});

test("an unsettled time offers confirming it, and no calendar file", () => {
  const out = render(src([ev("Time Unknown", "2026-11-03", { end: "16:00" })]));
  assert.match(out, /Confirm the Time/);
  assert.match(out, /Time needs confirmation/);
  assert.doesNotMatch(out, /\.ics/);
});

test("a night that needs signing up leads with its sign-up, directions and calendar behind it", () => {
  const out = render(src([ev("Booked Night", "2026-11-03", { signup: "link", signupUrl: "https://example.org/book" })]));
  const detail = out.slice(out.indexOf("Booked Night"));
  assert.match(detail, /Sign-Up Needed/);
  assert.match(detail, /Get Directions/);
  assert.match(detail, /Add to Calendar/);
});

test("selecting a night opens its complete details: the details stand under every row", () => {
  const out = render(seven());
  assert.equal((out.match(/class="cnb-detail"/g) || []).length, 7);
  const two = out.slice(out.indexOf("Night Two"), out.indexOf("Night Three"));
  assert.match(two, /Thursday, November 5 · 5–6\sPM/, "the full day and date, in words");
  assert.match(two, /Example Hub/);
  assert.match(out, /<dialog class="cnb-dialog" data-cnb-dialog/, "one dialog serves the sheet");
  const client = fs.readFileSync(path.join(ROOT, "src/client/notebook.js"), "utf8");
  assert.match(client, /dialog\.show\(\)/, "shown without showModal, so the Safety Exit stays pressable");
  assert.doesNotMatch(client, /\.showModal\(\)/);
  assert.match(client, /aria-expanded/, "the Show more button reports its state");
  assert.match(client, /scrollBy/, "folding the sheet keeps the student's place");
  assert.match(client, /expanded\.get\(blockId\(root\)\)/, "the open state survives a refresh swap");
});

test("the details pop-up's foot stays clear of the floating Safety Exit", () => {
  const blocks = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");
  const layout = fs.readFileSync(path.join(ROOT, "src/styles/layout.css"), "utf8");
  const dialog = blocks.match(/\.cnb-dialog \{[^}]*max-height: calc\(100dvh - ([\d.]+)rem\)/);
  assert.ok(dialog, "the pop-up caps its height against the viewport");
  const exit = layout.match(/\.safety-exit \{[^}]*bottom: ([\d.]+)rem;[^}]*min-height: (\d+)px/);
  assert.ok(exit, "the Safety Exit's offset and height are on record");
  /* the pop-up is centred, so half its reserve stands below it; that half must
     clear the exit's whole band — its offset plus its height — with room to spare */
  const below = (parseFloat(dialog[1]) * 16) / 2;
  const band = parseFloat(exit[1]) * 16 + parseInt(exit[2], 10);
  assert.ok(below >= band + 12, `the pop-up's foot clears the Safety Exit by ${Math.round(below - band)}px, never crowds it`);
});

test("no photo chosen, no frame stands; the approved photo fills the frame when chosen", () => {
  const bare = { ...heroBlock(), photos: [] };
  const outBare = String(renderBlock(bare, ctx(seven(), { block: bare })));
  assert.doesNotMatch(outBare, /cnb-figure/);
  assert.equal(rows(outBare).length, 7);
  const out = render(seven());
  assert.match(out, /<figure class="cnb-figure">/);
  assert.match(out, /media-m-craft-slime-night/, "the Slime Night photograph from the library");
});

test("a stale feed keeps the sheet and says the schedule cannot be confirmed", () => {
  const out = render(seven(), { stale: true });
  assert.match(out, /couldn’t confirm the current event schedule/);
  assert.equal(rows(out).length, 0);
  assert.doesNotMatch(out, /cnb-btn|\.ics/);
});

test("the other event heroes are untouched: no variant, the feature card as before", () => {
  const dogs = read("content/pages/dogs-on-call.json").blocks.find((b) => b.type === "eventhero");
  const out = String(renderBlock(dogs, ctx({ recurring: [], dated: [{ id: "dog-1", program: "other", series: "dogs-on-call", title: "Example Visit", date: "2026-11-04", start: "12:00", end: "13:00", place: "hub" }], places: PLACES })));
  assert.match(out, /evcard is-feature/);
  assert.doesNotMatch(out, /cnb-/);
});

/* The refresh path: the same sheet, re-rendered from Connect's list between publishes. */
const TODAY = "2026-11-03";
const craft = (id, title, date) => ({ id, type: "craft", title, short: "", date, endDate: date, start: "17:30", end: "19:30", room: "SAC Caucus Room", full: false });
const reply = (events) => ({ ok: true, schema: 1, version: "ev-cnb", tz: "America/Chicago", today: TODAY, until: "2026-12-29", unchanged: false, weekly: [], events });
const RESOURCES = read("content/fixtures/resources.json");
const fakeConnect = (events) => ({ cfg: { url: "https://connect.test", keyId: "test-key", secret: "x".repeat(40), fetch: async (url, init) => { const action = JSON.parse(init.body).action; return { json: async () => (action === "publicEvents" ? events : { ok: true, schema: 1, catalogVersion: "cat-1", sourceUpdatedAt: RESOURCES.sourceUpdatedAt, publication: {}, unchanged: false, resources: RESOURCES.resources }) }; } } });
const OUT = path.join(ROOT, "local", "test-build-cnb-live");

test.before(async () => {
  const feed = { ...read("content/connect-feed.json"), exports: { team: false, wall: false } };
  await build({ production: true, feedRules: feed, connectConfig: fakeConnect(reply([craft("c1", "Example first", "2026-11-04")])).cfg, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: TODAY });
  useContent(JSON.parse(fs.readFileSync(path.join(OUT, "_server", "server.json"), "utf8")));
  useStore(memoryStore());
});

test("a refresh re-renders the sheet from Connect now, under the same live key", async () => {
  const five = reply([1, 2, 3, 4, 5].map((n) => craft(`c${n}`, `Example night ${n}`, `2026-11-0${3 + n}`)));
  useConnect(fakeConnect(five).cfg); forgetEvents();
  const now = Date.parse(`${TODAY}T12:00:00${chicagoOffset(TODAY)}`);
  const first = await eventSections("pg-craft-nights", { today: TODAY, now });
  const hero = Object.values(first.blocks).find((b) => b.includes("eventhero--notebook"));
  assert.ok(hero, "the notebook is among the refreshed blocks");
  assert.equal((hero.match(/cnb-item/g) || []).length, 5, "five nights from Connect");
  assert.match(hero, /data-cnb-more/, "with its Show more button");
  const six = reply([1, 2, 3, 4, 5, 6].map((n) => craft(`c${n}`, `Example night ${n}`, `2026-11-0${3 + n}`)));
  useConnect(fakeConnect(six).cfg); forgetEvents();
  const second = await eventSections("pg-craft-nights", { today: TODAY, now });
  const hero2 = Object.values(second.blocks).find((b) => b.includes("eventhero--notebook"));
  assert.equal((hero2.match(/cnb-item/g) || []).length, 6, "a night added in Connect joins the sheet");
  const liveKeys = (h) => [...h.matchAll(/data-live="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(liveKeys(hero), liveKeys(hero2), "the live key is stable, so only the sheet swaps and the open state can be kept");
});
