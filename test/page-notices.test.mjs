/* Page notices (Q-1507): a banner (the announcement strip) or a pop-up put on one chosen page
   from the staff page's Sections panel — page targeting, the date-and-time window, one of each
   kind to a page, the editor's datetime kind, the permission boundary, and the pop-up's
   show-once decisions. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadContent } from "../ops/build.mjs";
import { makeContext } from "../src/render/context.mjs";
import { renderPage } from "../src/render/layout.mjs";
import { BLOCKS, blockProblems, liveBlocks, renderBlock } from "../src/render/registry.mjs";
import { popStamp } from "../src/render/blocks/popup.mjs";
import { pageValues, valueProblem, applyEdits } from "../src/shared/edits.mjs";
import { emptyStructure, applyChange, layStructure, addMadeSections } from "../src/shared/structure.mjs";
import { scopeFor } from "../netlify/lib/structure.mjs";
import { popKey, popShouldShow } from "../src/client/pop-state.mjs";

const content = loadContent({ edits: {} });
const page = (id) => content.pages.find((p) => p.id === id);
const PEER = "pg-peer-groups";
const CRAFT = "pg-craft-nights";
const ctx = (over = {}) => makeContext({ site: content.site, media: content.media, text: content.text, prototype: false, assets: { css: "/example.css", js: { "popup.js": "/assets/popup.js" } }, data: {
  events: content.events, eventsState: null, places: content.places, resources: content.resources.resources,
  mood: content.mood, forms: content.forms, wallNotes: content.wall.notes, wallSample: null,
}, ...over });
const render = (p, over) => String(renderPage(ctx(over), structuredClone(p)));

const banner = { id: "b-peer-s1", type: "announcement", text: "Groups are on a break until February.", link: { label: "See Resources", href: "/resources/" } };
const popup = { id: "b-peer-s2", type: "popup", text: "Spring groups begin on February 1.", link: { label: "Peer Support Groups", href: "/join/peer-support-groups/" } };

test("a banner and a pop-up set for one page show on that page only", () => {
  const peer = structuredClone(page(PEER));
  peer.blocks = [...peer.blocks, banner, popup];
  const a = render(peer);
  const b = render(page(CRAFT));
  assert.match(a, /class="announce"/, "the banner strip is on its page");
  assert.ok(a.indexOf('class="announce"') < a.indexOf("<header"), "the banner stands above the header");
  assert.match(a, /data-page-pop/, "the pop-up is on its page");
  assert.ok(a.indexOf("data-page-pop") > a.indexOf("</main>"), "the pop-up stands with the page's dialogs, after the main content");
  assert.match(a, /\/assets\/popup\.js/, "the pop-up's browser module loads on its page");
  assert.doesNotMatch(b, /class="announce"/, "no banner leaks onto another page");
  assert.doesNotMatch(b, /data-page-pop/, "no pop-up leaks onto another page");
  assert.doesNotMatch(b, /\/assets\/popup\.js/, "the pop-up's module does not load on other pages");
  assert.doesNotMatch(b, /Groups are on a break/, "the banner's words stay on their page");
});

test("a page with no notice renders no notice markup", () => {
  const home = render(page("pg-home"));
  assert.doesNotMatch(home, /data-page-pop/);
  const peer = render(page(PEER));
  assert.doesNotMatch(peer, /data-page-pop/);
  assert.doesNotMatch(peer, /class="announce"/, "the peer page has no strip of its own today");
});

test("the pop-up's markup follows the visitor pop-up model", () => {
  const out = String(renderBlock(popup, ctx()));
  assert.match(out, /<dialog class="page-pop" data-page-pop data-pop-id="b-peer-s2"/);
  assert.match(out, /data-pop-stamp="[a-z0-9]+"/);
  assert.match(out, /aria-label="Notice"/);
  assert.match(out, /Spring groups begin on February 1\./);
  assert.match(out, /data-pop-close>Close<\/button>/, "a named close button");
  assert.equal(BLOCKS.popup.client, "popup.js");
  assert.ok(fs.existsSync(new URL("../src/client/popup.js", import.meta.url)), "the pop-up's browser module exists");
});

test("the pop-up's stamp changes when its words or link change", () => {
  assert.equal(popStamp(popup), popStamp({ ...popup }));
  assert.notEqual(popStamp(popup), popStamp({ ...popup, text: "Different words." }));
  assert.notEqual(popStamp(popup), popStamp({ ...popup, link: { label: "Peer Support Groups", href: "/join/" } }));
});

test("date-and-time windows are read in Chicago time", () => {
  const p = { id: "pg-x", blocks: [{ id: "b-x-s1", type: "popup", text: "Hi.", startsAt: "2027-01-10T09:00", endsAt: "2027-01-10T17:00" }] };
  const at = (iso) => liveBlocks(p, "2027-01-10", Date.parse(iso)).length;
  assert.equal(at("2027-01-10T14:59:00Z"), 0, "08:59 in Chicago: not yet");
  assert.equal(at("2027-01-10T15:00:00Z"), 1, "09:00 in Chicago: it starts");
  assert.equal(at("2027-01-10T20:00:00Z"), 1, "inside the window");
  assert.equal(at("2027-01-10T23:00:30Z"), 1, "17:00 in Chicago: it shows through its end's own minute");
  assert.equal(at("2027-01-10T23:01:00Z"), 0, "17:01 in Chicago: over");
  /* Without an instant (a build, the search index) the window is judged by the days it touches. */
  assert.equal(liveBlocks(p, "2027-01-09").length, 0);
  assert.equal(liveBlocks(p, "2027-01-10").length, 1);
  assert.equal(liveBlocks(p, "2027-01-11").length, 0);
});

test("date windows and the switch still rule every block", () => {
  const p = { id: "pg-x", blocks: [
    { id: "b-x-s1", type: "announcement", text: "Dated.", startsOn: "2027-01-05", endsOn: "2027-01-10" },
    { id: "b-x-s2", type: "popup", text: "Off.", enabled: false },
  ] };
  assert.deepEqual(liveBlocks(p, "2027-01-04").map((b) => b.id), []);
  assert.deepEqual(liveBlocks(p, "2027-01-05").map((b) => b.id), ["b-x-s1"]);
  assert.deepEqual(liveBlocks(p, "2027-01-10").map((b) => b.id), ["b-x-s1"]);
  assert.deepEqual(liveBlocks(p, "2027-01-11").map((b) => b.id), []);
});

test("one notice of each kind to a page, and well-formed windows, are build rules", () => {
  const two = { id: "pg-x", blocks: [popup, { ...popup, id: "b-x-s9" }] };
  assert.ok(blockProblems(two).some((p) => p.includes("more than one pop-up")), JSON.stringify(blockProblems(two)));
  const twoStrips = { id: "pg-x", blocks: [banner, { ...banner, id: "b-x-s9" }] };
  assert.ok(blockProblems(twoStrips).some((p) => p.includes("more than one announcement strip")));
  const bad = { id: "pg-x", blocks: [{ ...popup, id: "b-x-s1", startsAt: "2027-13-01T09:00" }] };
  assert.ok(blockProblems(bad).some((p) => p.includes("startsAt must be a date and time")));
  const backwards = { id: "pg-x", blocks: [{ ...popup, id: "b-x-s1", startsAt: "2027-01-10T17:00", endsAt: "2027-01-10T09:00" }] };
  assert.ok(blockProblems(backwards).some((p) => p.includes("startsAt is not before endsAt")));
  for (const p of content.pages) {
    const problems = blockProblems(p).filter((x) => x.includes("startsAt") || x.includes("endsAt") || x.includes("more than one"));
    assert.deepEqual(problems, [], `${p.id}: the shipped content breaks no notice rule`);
  }
});

const addCtx = (pages) => ({ pages, site: { name: "Badger Supports", description: "", built: "test" }, authored: new Set(pages.map((p) => p.id)), links: [], menu: [], offMenu: [], redirected: () => false, places: {}, media: new Set() });
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test("the Sections panel makes a banner and a pop-up for a page", () => {
  const peer = structuredClone(page(PEER));
  const one = applyChange(emptyStructure(), { action: "sectionAdd", kind: "banner", page: PEER, text: "Groups are on a break until February.", linkLabel: "See Resources", linkHref: "/resources/", startsAt: "2026-12-20T09:00", endsAt: "2027-01-31T17:00" }, addCtx([peer]));
  const made = one.doc.pages[PEER].sections.made[one.section];
  assert.deepEqual(made, { id: one.section, type: "announcement", text: "Groups are on a break until February.", link: { label: "See Resources", href: "/resources/" }, startsAt: "2026-12-20T09:00", endsAt: "2027-01-31T17:00" });
  const forCompose = [peer];
  addMadeSections(one.doc, forCompose);
  const composed = layStructure(one.doc, { site: content.site, pages: forCompose }).pages.find((p) => p.id === PEER);
  assert.ok(composed.blocks.some((b) => b.id === one.section), "the made banner stands on the composed page");
  assert.equal(liveBlocks(composed, "2026-12-21", Date.parse("2026-12-21T15:00:00Z")).some((b) => b.id === one.section), true, "and it is live inside its window");

  const two = applyChange(one.doc, { action: "sectionAdd", kind: "popup", page: PEER, text: "Spring groups begin on February 1." }, addCtx([composed]));
  assert.equal(two.doc.pages[PEER].sections.made[two.section].type, "popup", "a pop-up may stand beside the banner");
  /* The panel's pages are always composed from the document as it stands (siteAsSaved), so a
     second add is judged against a page that already carries the first notice. */
  const composeFrom = (doc) => { const ps = [structuredClone(page(PEER))]; addMadeSections(doc, ps); return layStructure(doc, { site: content.site, pages: ps }).pages[0]; };
  assert.equal(code(() => applyChange(two.doc, { action: "sectionAdd", kind: "banner", page: PEER, text: "Again." }, addCtx([composeFrom(two.doc)]))), "section.notice", "a second banner is refused");
  assert.equal(code(() => applyChange(two.doc, { action: "sectionAdd", kind: "popup", page: PEER, text: "Again." }, addCtx([composeFrom(two.doc)]))), "section.notice", "a second pop-up is refused");
});

test("the Sections panel refuses a broken notice, and text sections are unchanged", () => {
  const peer = structuredClone(page(PEER));
  const ctxFor = () => addCtx([peer]);
  assert.equal(code(() => applyChange(emptyStructure(), { action: "sectionAdd", kind: "popup", page: PEER, text: "Hi.", linkLabel: "Go" }, ctxFor())), "section.link", "a link's words without its address");
  assert.equal(code(() => applyChange(emptyStructure(), { action: "sectionAdd", kind: "popup", page: PEER, text: "Hi.", linkLabel: "Go", linkHref: "javascript:alert(1)" }, ctxFor())), "section.link", "an address that is not a link the site allows");
  assert.equal(code(() => applyChange(emptyStructure(), { action: "sectionAdd", kind: "banner", page: PEER, text: "Hi.", startsAt: "2027-01-10T17:00", endsAt: "2027-01-10T09:00" }, ctxFor())), "section.window", "an end before its start");
  assert.equal(code(() => applyChange(emptyStructure(), { action: "sectionAdd", kind: "banner", page: PEER, text: "Hi.", startsAt: "soon" }, ctxFor())), "section.window", "a start that is not a date and time");
  assert.equal(code(() => applyChange(emptyStructure(), { action: "sectionAdd", kind: "banner", page: PEER, text: "  " }, ctxFor())), "section.words", "no words at all");
  const text = applyChange(emptyStructure(), { action: "sectionAdd", page: PEER, title: "Notes", words: "Some words." }, ctxFor());
  assert.equal(text.doc.pages[PEER].sections.made[text.section].type, "text", "a section with no kind is still a text section");
});

test("a notice's window and switch are the editor's datetime and boolean values", () => {
  const p = { id: PEER, blocks: [{ ...popup, id: "b-peer-s9", startsAt: "2027-02-01T09:00", endsAt: "2027-02-28T17:00" }] };
  const values = pageValues(p);
  const byTarget = Object.fromEntries(values.map((v) => [v.target, v]));
  assert.equal(byTarget[`page:${PEER}:b-peer-s9/startsAt`].kind, "datetime");
  assert.equal(byTarget[`page:${PEER}:b-peer-s9/endsAt`].kind, "datetime");
  assert.equal(byTarget[`page:${PEER}:b-peer-s9/text`], undefined, "the words stay words, not a typed value");
  assert.equal(valueProblem("datetime", "2027-02-01T09:00"), null);
  assert.equal(valueProblem("datetime", "2027-02-30T09:00"), "edit.date", "a day that does not exist");
  assert.equal(valueProblem("datetime", "2027-02-01 09:00"), "edit.markup", "a space is not the written shape");
  assert.equal(valueProblem("datetime", "2027-02-01T24:00"), "edit.date", "an hour that does not exist");
  const edited = structuredClone(p);
  const { problems } = applyEdits({ [`page:${PEER}:b-peer-s9/startsAt`]: "2027-02-02T10:30" }, { site: {}, pages: [edited], text: {} });
  assert.deepEqual(problems, []);
  assert.equal(edited.blocks[0].startsAt, "2027-02-02T10:30", "an editor can move the window");
});

test("making a notice takes the editor's scope, like every section", () => {
  const doc = emptyStructure();
  for (const kind of ["text", "banner", "popup"]) {
    assert.equal(scopeFor({ action: "sectionAdd", kind, page: PEER }, doc), "site.edit", `${kind}: the scope the router checks before the change runs`);
  }
});

test("the pop-up shows once per visitor per pop-up, and stays shut when it should", () => {
  const base = { stamp: "abc", dismissedStamp: null, reducedMotion: false, framed: false, editing: false, preview: false };
  assert.equal(popShouldShow(base), true, "a first visit sees it");
  assert.equal(popShouldShow({ ...base, dismissedStamp: "abc" }), false, "a dismissal is remembered");
  assert.equal(popShouldShow({ ...base, dismissedStamp: "older" }), true, "edited words are a new pop-up");
  assert.equal(popShouldShow({ ...base, reducedMotion: true }), false, "reduced motion: never");
  assert.equal(popShouldShow({ ...base, framed: true }), false, "inside a frame: never");
  assert.equal(popShouldShow({ ...base, editing: true }), false, "while editing: never");
  assert.equal(popShouldShow({ ...base, dismissedStamp: "abc", reducedMotion: true, preview: true }), true, "a staff preview asks for it on purpose");
  assert.equal(popKey("b-peer-s2"), "bss-pop-b-peer-s2");
});
