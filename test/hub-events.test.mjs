/* Hub events: the records in content/hub-events.json, the page each shown event makes, the
   redesigned event header, and the saves the Hub Events part of the staff page makes
   (src/render/hubevents.mjs, src/shared/structure.mjs). The people here are fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadContent } from "../ops/build.mjs";
import { hubEventProblems, hubEventPages, sortHubEvents } from "../src/render/hubevents.mjs";
import { applyChange, emptyStructure, layHubEvents, layStructure, cleanHubEvent } from "../src/shared/structure.mjs";
import { BLOCKS, blockProblems, renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { makeT } from "../src/shared/text.mjs";

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "content/hub-events.json"), "utf8")).events;
const openHouse = seed.find((e) => e.id === "open-house");
let content = null;
test.before(() => { content = loadContent({ textEdits: {}, edits: {} }); });

const mediaIds = () => new Set((content.media.items || []).map((m) => m.id));
const t = () => makeT(content.text);
const ctx = () => makeContext({ site: content.site, media: content.media, builtPaths: content.pages.map((p) => p.path),
  routes: content.routes, data: {}, text: content.text, today: "2026-11-23" });

test("the Open House recap is the first event, carried over word for word", () => {
  assert.ok(openHouse, "the seed holds the open-house event");
  assert.equal(openHouse.path, "/initiatives/open-house/");
  assert.equal(openHouse.title, "Student Mental Health Hub Open House");
  assert.equal(openHouse.label, "Friday, September 25, 2026 · Recap");
  assert.equal(openHouse.lead, "Snacks, therapy dogs, crafts, & FUN!");
  assert.deepEqual(openHouse.body, [
    "A look back at the Student Mental Health Hub Open House on Friday, September 25, 2026.",
    "Past event hours: 12:00 PM–8:00 PM at 333 E. Campus Mall, Room 3203."]);
  assert.deepEqual(openHouse.photos, ["m-oh-sticky-wall", "m-oh-sea-support", "m-oh-craft-shelves"]);
  assert.deepEqual(openHouse.primary, { label: "Find a Peer Support Group", href: "/join/peer-support-groups/" });
  assert.deepEqual(openHouse.links, [{ label: "Directions to the Student Mental Health Hub", href: "#get-directions", icon: "down" }]);
  assert.equal(openHouse.highlights.title, "A Look Back");
  assert.equal(openHouse.highlights.items.length, 5);
  assert.equal(openHouse.programme.title, "Activities at the Open House");
  assert.equal(openHouse.programme.topics.length, 6);
  assert.equal(openHouse.place, "sac-mhh");
  assert.deepEqual(hubEventProblems(openHouse, { media: mediaIds(), places: content.places }), []);
});

test("the build makes the Open House page from the event, at its address, and no page file stands there", () => {
  const page = content.pages.find((p) => p.id === "pg-open-house");
  assert.ok(page, "pg-open-house is among the built pages");
  assert.equal(page.generated, "hub-event");
  assert.equal(page.path, "/initiatives/open-house/");
  assert.equal(fs.existsSync(path.join(ROOT, "content/pages/open-house.json")), false);
  assert.deepEqual(page.blocks.map((b) => b.type), ["eventhead", "expect", "program", "directions", "text", "cta"]);
  assert.deepEqual(blockProblems(page), []);
});

test("the event header: status line over the title, tagline under it, the photos one block, the buttons one line under the words", () => {
  const page = content.pages.find((p) => p.id === "pg-open-house");
  const html = String(renderBlock(page.blocks[0], ctx()));
  const at = (s) => html.indexOf(s);
  assert.ok(at("September 25, 2026 · Recap") > -1, "the status line shows");
  assert.ok(at("September 25, 2026 · Recap") < at("<h1"), "the status line stands over the title");
  assert.ok(at("<h1") < at("Snacks, therapy dogs, crafts, &amp; FUN!"), "the tagline stands under the title");
  assert.ok(at("Past event hours") < at("eventhead-actions"), "the buttons stand under the words");
  assert.match(html, /eventhead-photos[\s\S]*eventhead-actions/, "the buttons stand in one row under the words and the photos");
  assert.match(html, /eventhead band has-photos has-3/, "the three photos are one block");
  assert.equal([...html.matchAll(/btn btn--big/g)].length, 1, "the primary wears the big button's height");
  assert.match(html, /class="go"/, "the second way on is a quiet pill, as the event heroes carry it");
  assert.ok(html.includes("Find a Peer Support Group") && html.includes("Directions to the Student Mental Health Hub"));
});

test("a broken record is refused, naming what is wrong", () => {
  const bad = (over) => hubEventProblems({ ...openHouse, ...over }, { media: mediaIds(), places: content.places });
  assert.ok(bad({ title: "" }).some((p) => p.includes("title")), "no title");
  assert.ok(bad({ photos: ["m-oh-sticky-wall", "m-oh-sea-support", "m-oh-craft-shelves", "m-paint-hand"] }).some((p) => p.includes("at most 3")), "four header photos");
  assert.ok(bad({ photos: ["m-no-such-photo"] }).some((p) => p.includes("m-no-such-photo")), "a photo the library does not hold");
  assert.ok(bad({ place: "no-such-room" }).some((p) => p.includes("no-such-room")), "a room that is not published");
  assert.ok(bad({ path: "initiatives/open-house" }).some((p) => p.includes("path")), "an address without its slashes");
  assert.deepEqual(bad({ id: "open-house-2", path: "/initiatives/open-house/" }), [], "shape alone is fine: a record of a valid shape produces no problems");
});

const fictional = (over = {}) => ({ schema: "bss.hubevent/1", id: "spring-open-house", path: "/initiatives/spring-open-house/",
  hidden: false, order: 2, title: "Spring Hub Open House", description: "A fictional event for the tests.",
  label: "April 10, 2027 · Coming Soon", lead: "Snacks, therapy dogs, crafts, & FUN!", body: ["A fictional paragraph."],
  details: ["Event hours: 12:00 PM–4:00 PM", "333 E. Campus Mall, Room 3203"], photos: ["m-oh-sticky-wall"],
  primary: { label: "Find a Peer Support Group", href: "/join/peer-support-groups/" }, links: [],
  peopleTitle: "Featuring", people: [{ photo: null, name: "Dr. Robin Example", role: "Example Clinic", line: "A fictional guest." }],
  highlights: null, programme: { program: "peer", title: "What Is On", topics: [{ term: "Dogs on Call", text: "A fictional visit." }], photos: [], links: [] },
  gallery: ["m-paint-hand"], place: "sac-mhh", directionsTitle: "Directions to the Student Mental Health Hub", ...over });

test("Q-2568: a present highlights or programme section with no title is refused, since the page would omit it silently", () => {
  const bad = (over) => hubEventProblems({ ...openHouse, ...over }, { media: mediaIds(), places: content.places });
  assert.ok(bad({ highlights: { ...openHouse.highlights, title: "" } }).some((p) => p.includes("highlights: needs a title")), "an untitled highlights section is a problem");
  assert.ok(bad({ programme: { ...openHouse.programme, title: undefined } }).some((p) => p.includes("programme: needs a title")), "a programme section with no title at all is a problem");
  assert.deepEqual(bad({ highlights: null, programme: null }), [], "an absent section stays fine");
});

test("a second event renders its people, its programme and its extra photos", () => {
  const [page] = hubEventPages([fictional()], t());
  assert.deepEqual(page.blocks.map((b) => b.type), ["eventhead", "featuring", "program", "gallery", "directions", "text", "cta"]);
  assert.deepEqual(blockProblems(page), []);
  const c = ctx();
  const featuring = String(renderBlock(page.blocks.find((b) => b.type === "featuring"), c));
  assert.ok(featuring.includes("Dr. Robin Example") && featuring.includes("Example Clinic") && featuring.includes("A fictional guest."));
  const head = String(renderBlock(page.blocks[0], c));
  assert.ok(head.includes("Event hours: 12:00 PM–4:00 PM") && head.includes("eventhead-details"), "the detail lines stand in the header");
});

test("Q-1386: the generated programme block keeps its body, and section photo limits match their renderers", () => {
  const ev = fictional({ programme: { program: "peer", title: "What Is On", body: ["Words before the topics."], topics: [{ term: "Dogs on Call", text: "A fictional visit." }], photos: ["m-oh-sticky-wall"], links: [] } });
  const [page] = hubEventPages([ev], t());
  const prog = page.blocks.find((b) => b.type === "program");
  assert.deepEqual(prog.body, ["Words before the topics."], "the programme's body reaches its block, as the highlights' body does");
  const rendered = String(renderBlock(prog, ctx()));
  assert.match(rendered, /Words before the topics\./, "and renders above the topics");
  const bad = (over) => hubEventProblems({ ...openHouse, ...over }, { media: mediaIds(), places: content.places });
  assert.ok(bad({ highlights: { ...openHouse.highlights, photos: ["m-oh-sticky-wall", "m-oh-sea-support", "m-paint-hand"] } }).some((p) => p.includes("highlights photos: at most 2")), "the highlights stand in an expect block, which draws two photos");
  assert.ok(bad({ programme: { ...openHouse.programme, photos: ["m-oh-sticky-wall", "m-oh-sea-support"] } }).some((p) => p.includes("programme photos: at most 1")), "the programme stands in a topics block, which draws one photo");
  assert.deepEqual(bad({}), [], "the shipped record still passes");
});

test("a hidden event makes no page, and the shown order is the order kept", () => {
  const pages = hubEventPages(sortHubEvents([fictional({ hidden: true }), openHouse]), t());
  assert.deepEqual(pages.map((p) => p.id), ["pg-open-house"], "only the shown event has a page");
  const both = hubEventPages(sortHubEvents([fictional(), openHouse]), t());
  assert.deepEqual(both.map((p) => p.id), ["pg-open-house", "pg-spring-open-house"], "the lower order number stands first");
});

const changeCtx = () => ({ pages: content.pages, places: content.places, media: mediaIds(), hubEvents: seed });
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test("a save in the builder replaces the build's record whole, and lays over it", () => {
  const out = applyChange(emptyStructure(), { action: "event", events: [{ ...structuredClone(openHouse), title: "Hub Open House, Renamed" }] }, changeCtx());
  assert.equal(out.event, "open-house");
  const laid = layHubEvents(seed, out.doc.events, { media: mediaIds(), places: content.places });
  assert.equal(laid.find((e) => e.id === "open-house").title, "Hub Open House, Renamed");
});

test("a new event is given an id from its title and an address under it, and an id is never given twice", () => {
  const fresh = fictional(); delete fresh.id; delete fresh.path;
  const out = applyChange(emptyStructure(), { action: "event", events: [fresh] }, changeCtx());
  assert.equal(out.event, "spring-hub-open-house");
  assert.equal(out.doc.events["spring-hub-open-house"].path, "/initiatives/spring-hub-open-house/");
  const again = fictional({ title: "Spring Hub Open House" }); delete again.id; delete again.path;
  const out2 = applyChange(out.doc, { action: "event", events: [again] }, changeCtx());
  assert.equal(out2.event, "spring-hub-open-house-2", "the second event of the name takes the next id");
});

test("an address another page or event holds is refused, and so is an unknown event", () => {
  let doc = emptyStructure();
  assert.equal(code(() => applyChange(doc, { action: "event", events: [fictional({ id: "other", path: "/initiatives/open-house/" })] }, changeCtx())), "event.unknown");
  const fresh = fictional(); delete fresh.id; delete fresh.path;
  const mine = applyChange(doc, { action: "event", events: [fresh] }, changeCtx());
  assert.equal(mine.event, "spring-hub-open-house");
  doc = mine.doc;
  assert.equal(code(() => applyChange(doc, { action: "event", events: [fictional({ id: "spring-hub-open-house", place: "no-such-room" })] }, changeCtx())), "event.place");
  assert.equal(code(() => applyChange(doc, { action: "event", events: [fictional({ id: "spring-hub-open-house", photos: ["m-nope"] })] }, changeCtx())), "event.photo");
  assert.equal(code(() => applyChange(doc, { action: "event", events: [fictional({ id: "spring-hub-open-house", title: "Another", path: "/initiatives/open-house/" })] }, changeCtx())), "event.path");
});

test("hiding an event in the builder takes its page away and keeps its record", () => {
  const out = applyChange(emptyStructure(), { action: "event", events: [{ ...structuredClone(openHouse), hidden: true }] }, changeCtx());
  const laid = layHubEvents(seed, out.doc.events, { media: mediaIds(), places: content.places });
  assert.equal(laid.length, 1, "the record is kept");
  assert.deepEqual(hubEventPages(laid, t()), [], "and its page is gone");
  const back = cleanHubEvent({ ...structuredClone(openHouse), hidden: false }, changeCtx());
  assert.equal(back.hidden, false);
});

test("Q-1410: a hidden event's address is reserved, a menu save keeps retired entries' places, malformed menu children fail by name, and event ids never gain a double hyphen", () => {
  const miniCtx = (over = {}) => ({ pages: [{ id: "pg-home", path: "/", title: "Home" }], site: { name: "Site", description: "Desc", built: "Site" }, redirected: () => false, authored: new Set(), menu: [], offMenu: [], ...over });
  const withEvent = { ...emptyStructure(), events: { "hidden-one": { id: "hidden-one", path: "/initiatives/hidden-one/", hidden: true } } };
  assert.equal(code(() => applyChange(withEvent, { action: "add", title: "Clash", path: "/initiatives/hidden-one/" }, miniCtx())), "page.path.taken");
  const standing = { ...emptyStructure(), menu: [{ id: "nav-home" }, { id: "nav-gone" }, { id: "nav-about" }] };
  const menuCtx = miniCtx({ menu: [{ id: "nav-home", label: "Home" }, { id: "nav-about", label: "About" }] });
  const saved = applyChange(standing, { action: "menu", menu: [{ id: "nav-about" }, { id: "nav-home" }] }, menuCtx);
  assert.deepEqual(saved.doc.menu.map((x) => x.id), ["nav-about", "nav-gone", "nav-home"]);
  const standingGroup = { ...emptyStructure(), menu: [{ id: "nav-g", children: ["nav-c1", "nav-gone-child", "nav-c2"] }] };
  const groupCtx = miniCtx({ menu: [{ id: "nav-g", label: "G", children: [{ id: "nav-c1", label: "1" }, { id: "nav-c2", label: "2" }] }] });
  const savedGroup = applyChange(standingGroup, { action: "menu", menu: [{ id: "nav-g", children: ["nav-c2", "nav-c1"] }] }, groupCtx);
  assert.deepEqual(savedGroup.doc.menu[0].children, ["nav-c2", "nav-gone-child", "nav-c1"]);
  assert.equal(code(() => applyChange(emptyStructure(), { action: "menu", menu: [{ id: "nav-home", children: 5 }] }, menuCtx)), "menu.entry");
  assert.doesNotThrow(() => layStructure({ ...emptyStructure(), menu: [{ id: "nav-x", children: 5 }] }, { site: { nav: [] }, pages: [] }));
  const title = `${"a".repeat(35)} bbbb`;
  const first = applyChange(emptyStructure(), { action: "event", events: [fictional({ id: undefined, path: undefined, title })] }, changeCtx());
  const second = applyChange(first.doc, { action: "event", events: [fictional({ id: undefined, path: undefined, title })] }, changeCtx());
  assert.ok(!second.event.includes("--"), second.event);
  assert.ok(second.event.endsWith("-2"), second.event);
});
