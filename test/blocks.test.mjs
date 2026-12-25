/* The block contract (docs/EXTENDING.md, "What a block declares"): a block reads only the data sources it
   declares, its own stylesheet is one it names, and any block can be dated. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { blockStyles } from "../ops/build.mjs";
import { BLOCKS, blockProblems, liveBlocks, renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";

const context = (data) => makeContext({ site: {}, media: { items: [] }, data, text: {}, today: "2026-10-20" });

test("a block that reads a data source it did not declare stops the build, naming the block and the source (calibration)", () => {
  BLOCKS.probe = { type: "probe", data: ["events"], render: (b, ctx) => `${ctx.data.events.length} ${ctx.data.team.length}` };
  try {
    const ctx = context({ events: [1, 2], team: [3] });
    const data = ctx.data;
    assert.throws(() => renderBlock({ id: "b-probe", type: "probe" }, ctx), /block b-probe \(probe\) reads ctx\.data\.team, which probe does not declare: add "team" to its data list/);
    assert.equal(ctx.data, data, "the data is put back after a refused render");
    BLOCKS.probe.render = (b, c) => ("team" in c.data ? "yes" : "no");
    assert.throws(() => renderBlock({ id: "b-probe", type: "probe" }, ctx), /reads ctx\.data\.team/, "asking whether a source is there is a read");
    BLOCKS.probe.data = ["events", "team"];
    assert.equal(renderBlock({ id: "b-probe", type: "probe" }, ctx), "yes");
    BLOCKS.probe.render = (b, c) => `${c.data.events.length} ${c.data.team.length}`;
    assert.equal(renderBlock({ id: "b-probe", type: "probe" }, ctx), "2 1");
  } finally {
    delete BLOCKS.probe;
  }
});

test("the context a block sees is the build's own object, so a once-per-build note stays once", () => {
  let seen = null;
  BLOCKS.probe = { type: "probe", data: [], render: (b, ctx) => { seen = ctx; return ""; } };
  try {
    const ctx = context({});
    renderBlock({ id: "b-probe", type: "probe" }, ctx);
    assert.equal(seen, ctx);
  } finally {
    delete BLOCKS.probe;
  }
});

test("every block's declared sources are ones the build provides", () => {
  // ops/build.mjs, where ctx is made; docs/EXTENDING.md lists the same.
  const provided = ["events", "eventsState", "wallNotes", "wallSample", "team", "teamSample", "mood", "forms", "places", "resources", "resourcesSample", "resourcesUpdated", "resourcesState", "teamState", "alumni", "alumniState", "legal", "searchIndex", "campusEvents", "campusInterests", "transitData", "transitPanels", "courses", "courseInterests", "coursesSample", "coursesUpdated"];
  for (const b of Object.values(BLOCKS)) for (const d of b.data) assert.ok(provided.includes(d), `${b.type} declares ${d}`);
});

const page = (blocks) => ({ id: "pg-probe", blocks });
const text = (extra) => ({ id: "b-dated", type: "text", body: ["Words."], ...extra });

test("any block can carry startsOn and endsOn, written YYYY-MM-DD, the first not after the last", () => {
  assert.deepEqual(blockProblems(page([text({ startsOn: "2026-11-01", endsOn: "2026-11-10" })])), []);
  assert.deepEqual(blockProblems(page([text({ endsOn: "2026-11-10" })])), []);
  assert.deepEqual(blockProblems(page([text({ startsOn: "2026-13-01" })])), ["pg-probe.b-dated: startsOn must be a date written YYYY-MM-DD"]);
  assert.deepEqual(blockProblems(page([text({ endsOn: "10 Nov" })])), ["pg-probe.b-dated: endsOn must be a date written YYYY-MM-DD"]);
  assert.deepEqual(blockProblems(page([text({ startsOn: "2026-11-10", endsOn: "2026-11-01" })])), ["pg-probe.b-dated: startsOn is after endsOn, so the block would never show"]);
  assert.deepEqual(blockProblems(page([text({ showsFrom: "2026-11-01" })])), ['pg-probe.b-dated: text has no field "showsFrom"']);
});

test("a dated block shows from its first day to its last, both included", () => {
  const p = page([text({ startsOn: "2026-11-01", endsOn: "2026-11-10" })]);
  for (const [day, shown] of [["2026-10-31", 0], ["2026-11-01", 1], ["2026-11-10", 1], ["2026-11-11", 0]]) {
    assert.equal(liveBlocks(p, day).length, shown, day);
  }
  assert.equal(liveBlocks(page([text({ enabled: false, startsOn: "2026-11-01" })]), "2026-11-05").length, 0, "off wins over dates");
});

test("a block's own stylesheet is one it names: a missing file or an orphaned one stops the build (calibration)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bss-block-styles-"));
  fs.writeFileSync(path.join(dir, "wall.css"), ".wall {}");
  const blocks = { text: { type: "text" }, wall: { type: "wall", styles: "wall.css" } };
  assert.deepEqual(blockStyles(dir, blocks), ["blocks/wall.css"]);
  blocks.mood = { type: "mood", styles: "mood.css" };
  assert.throws(() => blockStyles(dir, blocks), /block mood names styles mood\.css, which is not in src\/styles\/blocks\//);
  delete blocks.mood;
  fs.writeFileSync(path.join(dir, "stray.css"), ".stray {}");
  assert.throws(() => blockStyles(dir, blocks), /src\/styles\/blocks\/stray\.css belongs to no block/);
});

test("the courses block shows its empty state when no interest gathers a course (Q-1374)", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20" });
  const block = { id: "b-courses", type: "courses", title: "Discover Classes" };
  const course = { id: "c1", subject: "ART", number: "100", title: "Drawing", credits: "3", open: "Fall 2026", interests: ["nature"] };
  const emptyRender = String(renderBlock(block, ctx({ courses: [], courseInterests: [] })));
  assert.equal(String(renderBlock(block, ctx({ courses: [course], courseInterests: [] }))), emptyRender, "an empty interest list renders the empty state, not a throw");
  assert.equal(String(renderBlock(block, ctx({ courses: [course], courseInterests: [{ id: "music", label: "Music" }] }))), emptyRender, "an interest no course names renders the empty state, not a throw");
  const live = String(renderBlock(block, ctx({ courses: [course], courseInterests: [{ id: "nature", label: "Nature" }] })));
  assert.match(live, /data-cls-group="nature"/, "a matching interest still renders its group");
});
test("text blocks keep their facts in the era and panel variants, and a link counts as used only when spliced in (Q-1381)", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20", builtPaths: ["/about/", "/badger/"] });
  const facts = [{ term: "Founded", text: "2020" }];
  const era = String(renderBlock({ id: "b-era", type: "text", title: "2020 — The First Year", variant: "era", body: ["It began small. Then it grew."], facts }, ctx({})));
  assert.match(era, /class="profile-facts"/, "the era variant draws the facts");
  assert.match(era, /Founded/, "the fact stands in the era card");
  const panel = String(renderBlock({ id: "b-panel", type: "text", title: "Notes", variant: "panel", body: ["One part."], facts }, ctx({})));
  assert.match(panel, /class="profile-facts"/, "the panel variant draws the facts");
  const plain = String(renderBlock({ id: "b-plain", type: "text", title: "Words", body: ["Badger Supports meets weekly."], links: [{ label: "Badger Supports", href: "/about/" }, { label: "Badger", href: "/badger/" }] }, ctx({})));
  assert.match(plain, /href="\/about\/"/, "the longer label is spliced into the sentence");
  assert.match(plain, /<li><a[^>]*href="\/badger\/"|<li><a href="\/badger\/"/, "the shorter label, its words taken by the first splice, still stands as a pill instead of vanishing");
});
test("spill, staff, wall and words sections carry their anchor as their id, like the other blocks (Q-1382)", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = makeContext({ site: {}, media: { items: [] }, data: {}, text: resolveText(registry), today: "2026-10-20" });
  const cases = [
    { id: "b-spill", type: "spill", title: "SPILL", anchor: "spill-here", primary: { label: "Go", href: "https://badgerspill.org/" } },
    { id: "b-staff", type: "staff", title: "Staff", anchor: "staff-here", body: ["Words."], signIn: "Sign in" },
    { id: "b-wall", type: "wall", title: "Wall", anchor: "wall-here", source: "x", contribute: { label: "Add", href: "https://example.org/" } },
    { id: "b-words", type: "words", title: "Words", anchor: "words-here", items: ["Hope"] },
  ];
  for (const b of cases) {
    const out = String(renderBlock(b, ctx));
    assert.match(out, new RegExp(`<section[^>]*id="${b.anchor}"`), `${b.type}: the section id is the block's anchor`);
    const bare = String(renderBlock({ ...b, anchor: undefined }, ctx));
    assert.match(bare, new RegExp(`<section[^>]*id="${b.id}"`), `${b.type}: without an anchor the section id falls back to the block id`);
  }
});

test("text sections use the block id when no anchor is configured, in every variant (Q-2565)", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = makeContext({ site: {}, media: { items: [] }, data: {}, text: resolveText(registry), today: "2026-10-20" });
  const cases = [
    { id: "b-t-plain", type: "text", title: "Words", body: ["Some words."] },
    { id: "b-t-era", type: "text", title: "2020 — The First Year", variant: "era", body: ["It began small."] },
    { id: "b-t-panel", type: "text", title: "Notes", variant: "panel", body: ["One part."] },
  ];
  for (const b of cases) {
    const bare = String(renderBlock(b, ctx));
    assert.match(bare, new RegExp(`<section[^>]*id="${b.id}"`), `${b.variant || "plain"}: without an anchor the section id is the block id, as idsIn expects`);
    const anchored = String(renderBlock({ ...b, anchor: "words-here" }, ctx));
    assert.match(anchored, /<section[^>]*id="words-here"/, `${b.variant || "plain"}: a configured anchor still wins`);
  }
});

test("the shipped block stylesheets all belong to a block, and go in after blocks.css in the library's order", () => {
  const files = blockStyles();
  assert.deepEqual(files, Object.values(BLOCKS).filter((b) => b.styles).map((b) => `blocks/${b.styles}`));
  assert.ok(files.length >= 4, files.join());
});

test("Q-1415: the Get Involved questions override and the no-buttons pagehead rule apply only where the two-column layout exists", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const css = fs.readFileSync(path.join(root, "src/styles/blocks.css"), "utf8");
  const gi = css.slice(css.indexOf("Get Involved's ask pill"), css.indexOf(".qa-list {"));
  assert.match(gi, /@media \(min-width: 861px\) \{\s*\[data-page="pg-get-involved"\] \.questions \.wrap/, "the widened head column is a wide-screen rule");
  assert.match(gi, /\[data-page="pg-get-involved"\] \.qa-head \.go \{ white-space: nowrap; \}\s*\}/, "the pill's nowrap is inside the same query");
  const bare = css.split('.pagehead.has-side:not(:has(.pagehead-actions)) .wrap { grid-template-areas: "words side"; grid-template-rows: auto; }').length - 1;
  const scoped = css.split('@media (min-width: 861px) {\n  .pagehead.has-side:not(:has(.pagehead-actions)) .wrap').length - 1;
  assert.equal(bare, 3, "all three copies of the no-buttons rule stand (Q-1426 reconciled: the duplicated blocks.css section that doubled the count to six is removed, so each of the rule's three standings exists once)");
  assert.equal(scoped, bare, "every copy is inside the wide-screen query, so below 861px the side panel stacks");
});
test("Q-1416: the crisis panel and edit controls stay dark in dark mode, and the pressed mood label follows its colour's luminance", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const search = fs.readFileSync(path.join(root, "src/styles/blocks/sitesearch.css"), "utf8");
  assert.match(search, /html\.a11y-dark \.srch-crisis \{ background: var\(--ink-fixed\); \}/, "the crisis panel keeps a dark background in dark mode");
  const blocks = fs.readFileSync(path.join(root, "src/styles/blocks.css"), "utf8");
  assert.match(blocks, /html\.a11y-dark \.edit-toggle, html\.a11y-dark \.edit-live \{ background: var\(--ink-fixed\); \}/, "the edit button and live line keep a dark background in dark mode");
  const moodCss = fs.readFileSync(path.join(root, "src/styles/blocks/mood.css"), "utf8");
  assert.match(moodCss, /\.mood-btn\[aria-pressed="true"\] \{ background: var\(--mood\); color: var\(--mood-ink, var\(--cream\)\);/, "the pressed label reads the per-colour ink");
  const moodJs = fs.readFileSync(path.join(root, "src/client/mood.js"), "utf8");
  assert.match(moodJs, /b\.style\.setProperty\("--mood-ink", moodInk\(b\.dataset\.color\)\)/, "the client lays the ink beside each colour");
  assert.match(moodJs, /lum > 0\.22 \? "var\(--ink-fixed\)" : "var\(--cream\)"/, "a light colour gets the dark ink, a deep one the cream");
});
test("Q-1417: mood bars keep a visible bar at 150% text on a phone, the spacing preset reaches self-spaced text, and the Alumni popup scrolls", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const mood = fs.readFileSync(path.join(root, "src/styles/blocks/mood.css"), "utf8");
  assert.match(mood, /@media \(max-width: 480px\) \{\s*html\[data-a11y-text="150"\] \.mood-bars li \{ grid-template-columns: minmax\(0, 1fr\) auto; \}/, "at 150% text on a phone the label and count share a row");
  assert.match(mood, /html\[data-a11y-text="150"\] \.mood-bars \.bar \{ grid-column: 1 \/ -1; \}/, "and the bar takes the full row under them");
  assert.match(mood, /html\[data-a11y-text="150"\] \.mood-bars \.n \{ grid-column: 2; grid-row: 1; \}/, "Q-2572: and the count is placed in the first row beside its label, not auto-placed under the bar");
  const base = fs.readFileSync(path.join(root, "src/styles/base.css"), "utf8");
  assert.match(base, /html\.a11y-spacing h1, html\.a11y-spacing h2, html\.a11y-spacing h3, html\.a11y-spacing \.btn, html\.a11y-spacing \.eyebrow, html\.a11y-spacing \.chip \{ line-height: 1\.5; letter-spacing: \.12em; word-spacing: \.16em; \}/, "the spacing preset reaches headings, buttons, eyebrows and chips");
  const layout = fs.readFileSync(path.join(root, "src/styles/layout.css"), "utf8");
  const pop = layout.slice(layout.indexOf(".alumni-pop {"), layout.indexOf(".alumni-pop-head"));
  assert.match(pop, /overflow-y: auto;/, "the Alumni popup scrolls within its capped height");
});
test("Q-1498 (DS-07): a frame outside the registry's names draws no frame classes, so a stored value can never inject attributes at render", () => {
  const ctx = context({});
  const base = { id: "b-frame", type: "text", title: "Framed", body: ["Words."] };
  const evil = String(renderBlock({ ...base, frame: 'panel" onclick="alert(1)' }, ctx));
  assert.ok(!evil.includes("onclick"), "no attribute breaks out of the class attribute");
  assert.ok(!evil.includes("frame--"), "an unnamed frame draws no frame classes");
  const unknown = String(renderBlock({ ...base, frame: "sparkly" }, ctx));
  assert.ok(!unknown.includes("frame--"), "an unknown frame name draws nothing");
  const good = String(renderBlock({ ...base, frame: "quiet" }, ctx));
  assert.match(good, /frame frame--quiet/, "a named frame still frames the section");
});
test("Q-2558: the days cards show the unavailable state, not stale events, when the event source is stale", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20" });
  const events = { dated: [{ id: "ev1", title: "Peer Group", program: "peer", date: "2026-10-21", start: "18:00", end: "19:00" }], recurring: [], places: {} };
  const block = { id: "b-days", type: "cards", variant: "days", source: "events", title: "This Week", items: [] };
  const stale = String(renderBlock(block, ctx({ events, eventsState: { stale: true }, resources: [] })));
  assert.match(stale, /couldn’t confirm the current event schedule/, "a stale source shows the unavailable state");
  assert.doesNotMatch(stale, /day-2026-10-21/, "stale events are not presented as the current schedule");
  const live = String(renderBlock(block, ctx({ events, eventsState: { stale: false }, resources: [] })));
  assert.match(live, /day-2026-10-21/, "a fresh source still renders its sessions");
});
test("Q-2559: the directions next list counts a multi-day event once before taking the next three", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20" });
  const places = { hub: { id: "hub", name: "The Hub", address: "123 Main St", kind: "hub" } };
  const events = { dated: [
    { id: "ev-multi", title: "Retreat", date: "2026-10-21", endDate: "2026-10-23", start: "18:00", end: "19:00", place: "hub" },
    { id: "ev-one", title: "Social Night", date: "2026-10-24", start: "18:00", end: "19:00", place: "hub" },
  ], recurring: [], places: {} };
  const out = String(renderBlock({ id: "b-dir", type: "directions", place: "hub", heading: "h2" }, ctx({ places, events, eventsState: {} })));
  const items = [...out.matchAll(/<li><div class="dateblock"/g)].length;
  assert.equal(items, 2, "the three days of one event are one entry, and the next event still shows");
  assert.equal([...out.matchAll(/Retreat/g)].length, 1, "the multi-day event is named once");
});
test("Q-2560: the event hero never offers Drop in for a Connect sign-up event that has no sign-up address", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20" });
  const events = { dated: [{ id: "ev1", title: "Peer Group", short: "Peer Group", program: "peer", date: "2026-10-25", start: "18:00", end: "19:00", signup: "connect", place: "hub" }], recurring: [], places: { hub: { name: "The Hub", href: "/visit/hub/" } } };
  const out = String(renderBlock({ id: "b-hero", type: "eventhero", title: "Peer Support", source: "events", program: "peer" }, ctx({ events, eventsState: {} })));
  assert.match(out, /Sign Up on Connect/, "the registration event keeps its sign-up words");
  assert.doesNotMatch(out, /Drop In/, "it is not presented as a walk-in event");
});
test("Q-2563: the timetable links a link-signup event to its sign-up address when it has no page of its own", () => {
  const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
  const ctx = (data) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today: "2026-10-20" });
  const events = { dated: [{ id: "ev1", title: "Workshop", program: "workshops", date: "2026-10-21", start: "18:00", end: "19:00", signup: "link", signupUrl: "https://example.org/signup" }], recurring: [], places: {} };
  const out = String(renderBlock({ id: "b-week", type: "schedule", title: "This Week", source: "events" }, ctx({ events, eventsState: {} })));
  assert.match(out, /href="https:\/\/example\.org\/signup"/, "the registration destination is exposed as a link");
  assert.match(out, /Sign-Up Needed/, "with the sign-up words");
});

test("Q-1426: blocks.css carries no duplicated section, and the merged rules keep every declaration that applied", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const css = fs.readFileSync(path.join(root, "src/styles/blocks.css"), "utf8");
  const lines = css.split("\n");
  const W = 25;
  const seen = new Map();
  for (let i = 0; i + W <= lines.length; i++) {
    const h = lines.slice(i, i + W).join("\n");
    assert.ok(!seen.has(h), `a ${W}-line window repeats at lines ${seen.get(h) + 1} and ${i + 1}`);
    seen.set(h, i);
  }
  assert.match(css, /\.res-hint \{ margin: var\(--s1\) 0 var\(--s2\); max-width: none; color: var\(--muted\); font-size: var\(--fs-small\); \}/, "the hint keeps the first copy's max-width: none, which the second copy never contested");
  assert.match(css, /\.res-scope \{ margin: var\(--s5\) 0 0; max-width: var\(--measure\); color: var\(--muted\); font-size: var\(--fs-small\); \}/, "the scope line keeps the second copy's winning max-width");
  assert.match(css, /\.res-closing p \{ margin: 0; max-width: none; \}/, "the closing words keep the first copy's max-width: none");
  assert.equal(css.match(/\.res-scope \{/g).length, 1, "each merged rule exists once");
  assert.equal(css.match(/\.res-closing p \{/g).length, 1, "each merged rule exists once");
  assert.equal(css.match(/html\.a11y-dark \.edit-toggle, html\.a11y-dark \.edit-live \{/g).length, 1, "the first copy's Q-1416 dark edit rule stands once");
});
