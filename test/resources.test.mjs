/* The resource list: Connect's records drawn as Connect's cards, the topics and old addresses that
   open them, the buttons that never call, and the build refusing a topic it cannot draw. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { resourceProblems, resourceCard } from "../src/render/blocks/resources.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";

const OUT = path.join(ROOT, "local", "test-build-resources");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "fixtures", "resources.json"), "utf8"));
const pageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "pages", "resources.json"), "utf8"));
let page;
/* First use (C-23): the page carries the reveal's first set of cards; the whole list rides in
   the data file beside the page. Card assertions read the file's cards — the same strings the
   page used to carry, drawn by the same hand. */
let cards;
const card = (id) => {
  const a = cards.indexOf(`data-res="${id}"`);
  assert.ok(a >= 0, `card ${id}`);
  return cards.slice(a, cards.indexOf("</li>", a));
};
const button = (id) => card(id).match(/<a [^>]*class="btn res-go"[^>]*>(?:<span class="go-label">)?([^<]*)/)?.[1];

test("P18-29: the list swap restores focus to any focused control in a card, not only its summary", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/resources.js"), "utf8");
  assert.doesNotMatch(src, /focusWasSummary/, "the restore is no longer gated on the summary");
  assert.match(src, /const focusMark = focusId && focusEl && focusEl !== focusCard/, "the focused control is marked before the swap");
  assert.match(src, /card\.querySelectorAll\("a, button, summary"\)/, "the counterpart is sought among the new card's controls");
});

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
  page = read("resources/index.html");
  /* PUB-04: the catalogue rides in per-group chunks beside a slim index; the whole
     list, in the catalogue's own order, is the index's entries each taken from the
     first of its groups' files — the same assembly the client performs. */
  const resIndex = JSON.parse(read("resources/resources-data.json"));
  const byId = new Map();
  for (const g of resIndex.groups) for (const c of JSON.parse(read(path.join("resources", g.file))).cards) { const id = c.match(/data-res="([^"]+)"/)?.[1]; if (id && !byId.has(id)) byId.set(id, c); }
  cards = resIndex.entries.map((e) => byId.get(e.id)).join("");
});

test("every record in the source is a card, on campus first, and the list works without a script", () => {
  const ids = [...cards.matchAll(/<li class="res-card" data-res="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, fixture.resources.length);
  assert.deepEqual([...ids].sort(), fixture.resources.map((r) => r.id).sort());
  const onPage = [...page.matchAll(/<li class="res-card" data-res="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(onPage.length < ids.length, "the page itself carries a first set, not the whole list");
  assert.deepEqual(onPage, ids.filter((id) => onPage.includes(id)), "the page's cards are the file's first set, in the list's order");
  /* PF-4: the full list is fetched from the site's own answer, drawn from the catalogue as it
     stands now, and the build's file beside the page is named as the fallback. */
  assert.match(page, /data-res-src="\/api\/resources"/, "the page names the current-list answer");
  assert.match(page, /data-res-file="\/resources\/resources-data\.json"/, "and the data file beside it, as the fallback");
  const campus = ids.map((id) => fixture.resources.find((r) => r.id === id).location.campus);
  assert.ok(campus.lastIndexOf("on_campus") < campus.indexOf("madison_community"), "on campus before Madison");
  assert.ok(campus.lastIndexOf("madison_community") < campus.indexOf("national"), "Madison before national");
  assert.match(page, /<div class="res-tools" data-res-tools hidden>/, "the topics and search wait for the script");
  assert.match(page, /<details class="res-more"><summary>Additional Details<\/summary>/, "details open in place");
  assert.ok(page.includes(fixture.label), "a sample list says it is a sample");
  assert.match(page, /Last Updated [A-Z][a-z]+ \d{1,2}, \d{4}/);
});

test("the tools stand still at the head of the list, and the topics fold into the Filters panel", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "styles", "blocks.css"), "utf8");
  assert.doesNotMatch(css, /\.resources \.res-tools \{[^}]*position: sticky/, "the tools do not stick over the list");
  assert.doesNotMatch(css, /is-stuck/, "no stuck state travels with the tools");
  const client = fs.readFileSync(path.join(ROOT, "src", "client", "resources.js"), "utf8");
  assert.doesNotMatch(client, /is-stuck|markStuck/, "the script runs no stuck listener");
  const panelAt = page.indexOf("data-res-fpanel");
  const topicsAt = page.indexOf("res-fgroup--topics");
  const costAt = page.indexOf('data-fgroup="cost"');
  assert.ok(panelAt > -1 && topicsAt > panelAt && costAt > topicsAt, "the topics stand inside the panel, before the filter groups");
  assert.match(client, /\(topic \? 1 : 0\)/, "the Filters count includes the chosen topic");
});

test("only topics a resource carries are offered, and the old resource pages open theirs", () => {
  const topics = [...page.matchAll(/data-topic="([a-z-]*)"/g)].map((m) => m[1]);
  const carried = pageJson.blocks.find((b) => b.type === "resources").topics
    .filter((tp) => fixture.resources.some((r) => r.categories.includes(tp.category))).map((tp) => tp.id);
  /* Q-1271 (approved by Nicholas 12 Dec 2026): the topics stand in four labelled
     groups, so the offered set is what this test guards, not the flat order. */
  assert.deepEqual([...topics].sort(), ["", ...carried].sort());
  for (const g of ["Essentials", "Health &amp; Safety", "Study &amp; Campus Life", "Help &amp; Rights"]) {
    assert.ok(new RegExp(`<p class="res-tgroup-label" id="[^"]+">${g}</p>`).test(page), `the ${g} group label stands over its topics (Q-1510: carrying the id its group is labelled by)`);
  }
  assert.ok(!topics.includes("transportation") && !topics.includes("research"), "a topic no resource carries is not shown");
  assert.match(page, /data-topic="mental-health" data-category="mental_emotional_health" data-aliases="health"/);
  assert.match(page, /data-topic="community" data-category="identity_belonging" data-aliases="identity-based"/);
  const redirects = read("_redirects");
  for (const t of ["basic-needs", "health", "identity-based", "general"]) {
    assert.match(redirects, new RegExp(`^/resources/${t} {2}/resources/\\?topic=${t} {2}301$`, "m"), t);
  }
});

test("no button calls, texts or emails: those say View Details, and the number stays on the card", () => {
  assert.doesNotMatch(cards, /<a [^>]*class="btn res-go"[^>]*href="(tel|sms|mailto):/);
  assert.doesNotMatch(cards, /<a [^>]*href="(tel|sms|mailto):[^"]*"[^>]*class="btn res-go"/);
  assert.equal(button("foodshare"), "View FoodShare", "a short label of the record's own is kept");
  assert.equal(button("access-community-health-centers"), "View Details", "a label that says Call");
  assert.equal(button("slow-food-uw"), "View Details", "Email Slow Food UW opens a web page");
  assert.equal(button("988-suicide-crisis-lifeline"), "View Details", "Text 988 opens a web page");
  assert.match(card("slow-food-uw"), /View Details<span class="sr-only">: Slow Food UW<\/span><\/span>/, "a reader hears whose details");
  assert.doesNotMatch(card("foodshare"), /<a [^>]*class="btn res-go"[^>]*>(?:(?!<\/a>)[\s\S])*sr-only/, "a label of the record's own needs nothing added");
  assert.match(card("988-suicide-crisis-lifeline"), /Text 988 for support\./, "the text instruction stays");
  assert.match(card("space-to-heal"), /<p class="res-tel"><a href="tel:4149394673">414-939-HOPE<\/a><\/p>/, "letters dial as their keys");
});

test("a phone line's number stands on its card's face as a tap-to-call link, and no card invents one (QOL 2026-11-16, item 4)", () => {
  /* Ruled by Nicholas 16 Nov 2026: a resource reached by phone shows its number on the
     card's face as a tel: link, so nobody opens Additional Details to find the number to
     call. The number is the record's own: a phone-reached record whose data carries no
     number shows none, and no card gains a number its record does not carry. */
  const KEYPAD = { A: 2, B: 2, C: 2, D: 3, E: 3, F: 3, G: 4, H: 4, I: 4, J: 5, K: 5, L: 5, M: 6, N: 6, O: 6, P: 7, Q: 7, R: 7, S: 7, T: 8, U: 8, V: 8, W: 9, X: 9, Y: 9, Z: 9 };
  const dial = (phone) => "tel:" + String(phone).toUpperCase().replace(/[A-Z]/g, (c) => KEYPAD[c]).replace(/[^0-9+]/g, "");
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const r of fixture.resources) {
    const c = card(r.id);
    const phone = r.contact?.phone;
    if ((r.modality || []).includes("phone") && phone) {
      assert.match(c, new RegExp(`<p class="res-tel"><a href="${esc(dial(phone))}">${esc(phone)}</a></p>`), `${r.id}: its number on the face`);
      assert.ok(c.indexOf("res-tel") < c.indexOf("<details"), `${r.id}: the number stands on the face, before the details`);
    }
    if (!phone) assert.doesNotMatch(c, /res-tel/, `${r.id}: no number in its data, none on its card`);
  }
});

test("each resource's card foot reports a problem with it or suggests an update, outside its Additional Details, and the list asks for new resources", () => {
  for (const r of fixture.resources) {
    const c = card(r.id);
    const links = [...c.matchAll(/<p class="res-report">([\s\S]*?)<\/p>/g)];
    assert.equal(links.length, 1, `${r.id}: one row of reports`);
    const more = c.match(/<div class="res-more-body">([\s\S]*)<\/div><\/details>/)?.[1] || "";
    assert.ok(!more.includes("res-report"), `${r.id}: the report row is not inside Additional Details`);
    /* The card's controls stand in the order they are seen — the button, then Additional
       Details, then the report row at the foot — so DOM order is the visual order and
       keyboard focus walks them the same way (UX placement audit Finding 2). */
    const at = (s) => c.indexOf(s);
    if (c.includes("res-go")) assert.ok(at("res-go") < at('<p class="res-report">'), `${r.id}: the button before the report row`);
    if (c.includes("res-more")) assert.ok(at("res-go") < at("res-more") && at("res-more") < at('<p class="res-report">'), `${r.id}: button, details, report row, in that order`);
    const q = encodeURIComponent(r.id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const name = r.name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(links[0][1], new RegExp(`^<a href="/forms/resource-problem/\\?resource=${q}" aria-label="Report a Problem: ${name}" title="Report a Problem: ${name}">[\\s\\S]*?</a><a href="/forms/resource-update/\\?resource=${q}" aria-label="Suggest an Update: ${name}" title="Suggest an Update: ${name}">[\\s\\S]*?</a>$`), r.id);
  }
  assert.equal([...page.matchAll(/href="\/forms\/resource-suggestion\/"/g)].length, 2, "two Suggest a Resource links: one under the list, one in the no-matches block (WF89-45)");
  assert.match(page, /<p class="res-suggest"><a href="\/forms\/resource-suggestion\/" class="btn">Suggest a Resource<\/a>/);
  assert.match(page, /<p class="res-none-actions">[\s\S]*?href="\/forms\/resource-suggestion\/"/, "the no-matches block carries its own Suggest a Resource (WF89-45)");
  for (const key of ["resource-problem", "resource-update", "resource-suggestion"]) {
    const form = read(`forms/${key}/index.html`);
    assert.match(form, /<meta name="robots" content="noindex">/, key);
    assert.match(form, new RegExp(`<form class="bss-form"[^>]* data-form="${key}"`), `${key}: open, its questions on the page`);
  }
});

test("Additional Details never repeats what the card already says", () => {
  for (const r of fixture.resources) {
    const c = card(r.id);
    const what = c.match(/<p class="res-what">([^<]*)<\/p>/)?.[1];
    const more = c.match(/<div class="res-more-body">([\s\S]*)<\/div><\/details>/)?.[1] || "";
    if (what) assert.ok(!more.includes(what), `${r.id}: summary repeated`);
  }
});

test("a resource list with a topic it cannot draw fails the build", () => {
  const ok = pageJson.blocks.find((b) => b.type === "resources");
  assert.deepEqual(resourceProblems(ok), []);
  const bad = (topics) => resourceProblems({ id: "b-x", topics });
  assert.match(bad([]).join(), /needs its topics/);
  assert.match(bad([{ id: "food", label: "Food", category: "groceries" }]).join(), /category must be one of/);
  assert.match(bad([{ id: "food", label: "", category: "housing" }]).join(), /needs a label/);
  assert.match(bad([{ id: "Food Bank", label: "Food", category: "housing" }]).join(), /lower-case letters/);
  assert.match(bad([{ id: "a1", label: "A", category: "housing" }, { id: "b1", label: "B", category: "housing" }]).join(), /two topics name housing/);
  assert.match(bad([{ id: "a1", label: "A", category: "housing", aliases: ["b1"] }, { id: "b1", label: "B", category: "legal_rights" }]).join(), /"b1" names two topics/);
  assert.match(bad([{ id: "a1", label: "A", category: "housing", aliases: "old-name" }]).join(), /aliases are a list/, "a string aliases value is refused as a list problem, not spread as characters (Q-1389)");
  assert.doesNotThrow(() => bad([{ id: "a1", label: "A", category: "housing", aliases: 42 }]), "a non-list aliases value never makes the validator itself throw (Q-1389)");
  assert.match(bad([{ id: "a1", label: "A", category: "housing", aliases: 42 }]).join(), /aliases are a list/);
});

test("the list offers Cost, Location, Access and Audience filters for what its cards carry, behind a Filters button, and a clear-all", () => {
  assert.doesNotMatch(cards, /Cost Not Specified/i, "a card with no known cost carries no cost tag");
  for (const g of ["cost", "where", "how", "audience"]) assert.match(page, new RegExp(`data-fgroup="${g}"`), g);
  assert.match(page, /<button type="button" class="res-filter-toggle" aria-expanded="false" aria-controls="[^"]+-filters" data-res-ftoggle><svg[^>]*data-i="sliders"[\s\S]*?<span>Filters<\/span>/);
  assert.match(page, /data-res-clearall>Clear All</);
  assert.doesNotMatch(page, /data-fopt="paid"/, "an option no card carries is not offered");
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8")).resources;
  const r = fixture.find((x) => (x.modality || []).includes("virtual") && x.location?.campus === "on_campus");
  assert.match(card(r.id), /data-where="onCampus"/);
  assert.match(card(r.id), /data-how="[^"]*\bonline\b/);
  const a = fixture.find((x) => (x.audience || []).includes("students"));
  assert.match(card(a.id), /data-audience="[^"]*\bstudents\b/, "a card carries its audiences for the filter");
  assert.match(page, /data-fgroup="audience" data-fopt="students">Students</, "the Audience group offers the audiences its cards carry, under their plain names");
});

test("Q-1389: the card's button stands only for an https address; the phone link is unchanged", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "text.json"), "utf8"));
  const ctx = makeContext({ site: {}, media: { items: [] }, text: resolveText(registry), today: "2026-10-20", data: {} });
  const rec = (over) => ({ id: "x", name: "Example", summary: "Words.", categories: [], primaryCategory: "mental_emotional_health", ...over });
  const web = String(resourceCard(rec({ url: "https://example.org/" }), ctx, new Map()));
  assert.match(web, /class="btn res-go"/, "an https address gets the button");
  assert.match(web, /href="https:\/\/example\.org\/"/);
  for (const url of ["http://example.org/", "tel:555-0199", "mailto:help@example.org"]) {
    const out = String(resourceCard(rec({ url, contact: { phone: "555-0199" } }), ctx, new Map()));
    assert.doesNotMatch(out, /res-go/, `${url}: no visit button for a non-https address`);
    assert.match(out, /res-tel/, `${url}: the phone link still stands`);
  }
});
test("Q-2562: a detail sentence that begins with one already shown but says more is kept", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "text.json"), "utf8"));
  const ctx = makeContext({ site: {}, media: { items: [] }, text: resolveText(registry), today: "2026-10-20", data: {} });
  const rec = (over) => ({ id: "x", name: "Example", summary: "Free food for students.", categories: [], primaryCategory: "mental_emotional_health", ...over });
  const kept = String(resourceCard(rec({ nextStep: "Free food for students. Bring a bag." }), ctx, new Map()));
  assert.match(kept, /Bring a bag/, "the added information in the next step is shown");
  const dupe = String(resourceCard(rec({ nextStep: "Free food for students." }), ctx, new Map()));
  assert.equal([...dupe.matchAll(/Free food for students\./g)].length, 1, "an exact repeat is still shown only once");
});
