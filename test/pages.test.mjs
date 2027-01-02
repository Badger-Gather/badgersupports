/* The pieces of the homepage and the peer support groups page that other suites do not reach: the
   workshop previews, the Drop in links, the peer page's week and word cloud, the reel that loads
   nothing from Instagram until pressed,
   the Hub's old address, the calendar files, the one-red palette, the hero's Pause button and Badger
   SPILL's logo, and the two applications' preview pages. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { workshopProblems } from "../src/render/blocks/workshops.mjs";
import { embedProblems } from "../src/render/blocks/embed.mjs";
import { cardProblems } from "../src/render/blocks/cards.mjs";
import { programProblems } from "../src/render/blocks/program.mjs";
import { wordProblems } from "../src/render/blocks/words.mjs";
import { directoryProblems } from "../src/render/blocks/directory.mjs";
import { eventIcs } from "../src/render/ics.mjs";
import { html, breakAtSign } from "../src/render/html.mjs";

const OUT = path.join(ROOT, "local", "test-build-pages");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
/* From a block's opening tag to the next block's: these blocks hold sections of their own. */
const block = (page, id) => {
  const a = page.indexOf(`data-block="${id}"`);
  assert.ok(a > 0, `block ${id}`);
  const b = page.indexOf("data-block=", a + 12);
  return page.slice(page.lastIndexOf("<", a), b < 0 ? undefined : b);
};

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

test("the four workshop previews each carry their own activity, and work as plain links without a script", () => {
  const ws = block(read("index.html"), "b-home-workshops");
  const panels = [...ws.matchAll(/<article class="ws-panel" id="(w-[a-z-]+)"[^>]*>/g)].map((m) => m[1]);
  assert.deepEqual(panels, ["w-networks", "w-selfcare", "w-advocacy", "w-housing"]);
  for (const id of panels) assert.match(ws, new RegExp(`<a class="ws-tab" href="#${id}" data-tab="${id}">`), id);
  assert.doesNotMatch(ws, /<article class="ws-panel"[^>]*\shidden/, "every panel shows until the script makes them tabs");
  assert.deepEqual([...ws.matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]), ["network", "bingo", "choose", "scenarios"]);
  assert.equal([...ws.matchAll(/<input type="checkbox" name="w-selfcare-bingo"/g)].length, 9);
  assert.equal([...ws.matchAll(/<input type="radio" name="w-advocacy-say"/g)].length, 3);
  const scenes = [...ws.matchAll(/<li class="scene" id="w-housing-(s-[a-z-]+)" data-scene>/g)].map((m) => m[1]);
  assert.equal(scenes.length, 4, "four housing situations, all shown with no script");
  for (const s of scenes) assert.equal([...ws.matchAll(new RegExp(`<input type="radio" name="w-housing-${s}"`, "g"))].length, 3, s);
  assert.match(ws, /data-scene-nav hidden/, "Next exists only once the script runs");
  assert.match(ws, /For education only, not legal advice/, "the housing note stays");
  assert.equal([...ws.matchAll(/<a class="net-btn" href="#w-networks-a-[a-z]+"/g)].length, 4);
  const topics = { "w-networks": "support_network", "w-selfcare": "stress_self_care", "w-advocacy": "self_advocacy", "w-housing": "housing" };
  for (const [id, topic] of Object.entries(topics)) {
    const panel = ws.match(new RegExp(`<article class="ws-panel" id="${id}"[^>]*>([\\s\\S]*?)</article>`))?.[1];
    assert.ok(panel, id);
    assert.ok(panel.includes(`href="/forms/workshop-request/?topic=${topic}" class="btn"`), `${id}: its own request topic arrives without a script`);
  }
});

test("a workshop preview that is missing a part fails the build instead of showing half a card", () => {
  const ok = { id: "w-test", title: "T", tab: "T", activity: { kind: "bingo", cells: Array(9).fill("x"), win: "line" } };
  assert.deepEqual(workshopProblems({ id: "b", items: [ok] }), []);
  assert.ok(workshopProblems({ id: "b", items: [{ ...ok, activity: { kind: "bingo", cells: ["x"], win: "line" } }] }).some((x) => /nine squares/.test(x)));
  assert.ok(workshopProblems({ id: "b", items: [ok, ok] }).some((x) => /duplicate id/.test(x)));
  assert.ok(workshopProblems({ id: "b", items: [{ ...ok, id: "w-demo" }, { ...ok, id: "w-demo-h" }] }).some((x) => /generated id w-demo-h collides/.test(x)), "Q-2566: one workshop's heading id must not be another's article id");
  assert.deepEqual(workshopProblems({ id: "b", items: [{ ...ok, id: "w-demo" }, { ...ok, id: "w-other" }] }), [], "Q-2566: distinct generated ids pass");
  assert.ok(workshopProblems({ id: "b", items: [{ ...ok, activity: { kind: "quiz" } }] }).some((x) => /activity kind/.test(x)));
  const step = (tones) => ({ id: "s-a", scenario: "S", question: "Q", options: tones.map((tone, i) => ({ id: `o-${i}`, text: "x", verdict: "v", tone })) });
  const scenes = (steps) => ({ ...ok, activity: { kind: "scenarios", prompt: "P", steps } });
  assert.deepEqual(workshopProblems({ id: "b", items: [scenes([step(["clear", "soft"]), { ...step(["soft", "clear"]), id: "s-b" }])] }), []);
  assert.ok(workshopProblems({ id: "b", items: [scenes([step(["clear", "soft"])])] }).some((x) => /two to five situations/.test(x)), "one situation is not a run");
  assert.ok(workshopProblems({ id: "b", items: [scenes([step(["soft", "soft"]), { ...step(["clear", "soft"]), id: "s-b" }])] }).some((x) => /exactly one/.test(x)), "each situation has one best answer");
});

test("Drop in sends a peer support group to its page and anything else to its room", () => {
  const home = read("index.html");
  const drops = [...home.matchAll(/<a href="([^"]+)" class="drop">[\s\S]*?<span class="sr-only">: ([^<]+)<\/span>/g)].map((m) => [m[1], m[2]]);
  assert.ok(drops.length >= 2, "the week has Drop in links");
  for (const [href, title] of drops) {
    if (title === "Peer support group") assert.equal(href, "/join/peer-support-groups/", title);
    else assert.match(href, /^\/directions\/[a-z0-9-]+\/$/, title);
  }
  assert.ok(drops.some(([, t]) => t !== "Peer support group"), "a non-group event is in the fixture week");
});

test("the peer support groups page leads with how to join: drop in, the week with its steps, what a group is like (open), the talk, the activities, the Hub, Badger SPILL, a request", () => {
  const page = read("join/peer-support-groups/index.html");
  const ids = [...page.matchAll(/data-block="(b-pg-[a-z]+)"/g)].map((m) => m[1]);
  // what to expect comes before the extras; the Hub directions sit after them, each group card links its own room
  assert.deepEqual(ids, ["b-pg-intro", "b-pg-days", "b-pg-how", "b-pg-talk", "b-pg-activities", "b-pg-hub", "b-pg-spill", "b-pg-request", "b-pg-note"]);
  assert.match(block(page, "b-pg-intro"), /<div class="pgk-foot"><a href="#b-pg-days" class="pgk-cta">/, "one main action near the top");
  assert.doesNotMatch(block(page, "b-pg-intro"), /Your First Visit/, "the visit steps live with the week, not in the header");
  assert.match(page, /<section class="directions band is-section frame frame--dotted" id="get-directions"[^>]*data-block="b-pg-hub">/);
  assert.equal([...page.matchAll(/<h1[ >]/g)].length, 1);
  const introMore = block(page, "b-pg-intro").match(/<ul class="more-links">[\s\S]*?<\/ul>/)?.[0] || "";
  assert.equal([...introMore.matchAll(/<li>/g)].length, 1, "the intro keeps one main action and one standing link, no secondary link row");
  assert.match(introMore, /href="https:\/\/www\.instagram\.com\/badgersupports\/"/, "the standing link is the Instagram profile");

  const days = block(page, "b-pg-days");
  assert.equal([...days.matchAll(/<ol class="card-steps">[\s\S]*?<\/ol>/g)].length, 1, "how to join, as numbered steps above the week");
  assert.equal([...days.match(/<ol class="card-steps">([\s\S]*?)<\/ol>/)[1].matchAll(/<li>/g)].length, 3);
  const cards = [...days.matchAll(/<li class="card has-photo day-card[^"]*" id="(day-[0-9-]+)" data-date="[0-9-]+">([\s\S]*?)<\/li>/g)];
  assert.deepEqual(cards.map((m) => m[1]), ["day-2026-10-20", "day-2026-10-21", "day-2026-10-22", "day-2026-10-26"]);
  for (const [, id, card] of cards) {
    assert.match(card, /<div class="photo"><picture/, `${id}: a photo of people`);
    assert.match(card, /href="\/directions\/sac-mhh\/"/, `${id}: its own Get directions`);
  }
  assert.equal([...cards.at(-1)[2].matchAll(/<p class="card-line ev-time">/g)].length, 2, "Monday has two groups");

  const talk = block(page, "b-pg-talk");
  assert.equal([...talk.matchAll(/class="word-pill tone-[123]"/g)].length, 15);
  assert.doesNotMatch(talk, /word-pill w-/, "every word stands at one size; the pick is told by the ring, not by scale");

  const acts = block(page, "b-pg-activities");
  assert.deepEqual([...acts.matchAll(/<li class="card[^"]*" id="([a-z-]+)">/g)].map((m) => m[1]), ["question-jar", "coloring", "ribbon-making"]);
  assert.match(acts, /href="[^"]*\/initiatives\/ribbons[^"]*"/, "the ribbon campaign, on the live site until ours is built");
  assert.doesNotMatch(acts, /<li class="card" id="[a-z-]+">\s*<div class="card-words">/, "a card with no photo shows its icon");

  const how = block(page, "b-pg-how");
  for (const w of ["Why", "What", "How"]) assert.match(how, new RegExp(`${w} —`), w);
  assert.match(how, /<ul class="expect-points">/, "what a group is like stands as short points with icons, not paragraphs");
  assert.doesNotMatch(how, /<details/, "what a group is like shows without a fold");
  assert.match(how, /<section id="b-pg-how"/, "and keeps the anchor the FAQ links to");
  assert.match(block(page, "b-pg-request"), /<a href="[^"]*\/request-a-program\/?" class="btn btn--big"/);
  assert.match(block(page, "b-pg-note"), /accessibility@badgersupports\.org/);
  assert.doesNotMatch(block(page, "b-pg-note"), /Requests should be made \d+ days before/);
});

test("on a phone the peer page's sections stand in the page's own order, the order a screen reader and the tab key meet", () => {
  const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");
  // no rule scoped to this page moves a section on screen at any width: what is seen is what is read
  const scoped = [...css.matchAll(/body\[data-page="pg-peer-groups"\] [^{]+\{[^}]*\}/g)].map((m) => m[0]);
  assert.deepEqual(scoped, [], "no rule reorders this page's sections");
  // the hero keeps the anchor that lands on the week, and the week's section keeps its own id
  const page = read("join/peer-support-groups/index.html");
  assert.match(block(page, "b-pg-intro"), /<a href="#b-pg-days" class="pgk-cta">/, "Find a Group This Week still points at the week");
  assert.match(page, /<section class="cards cards--days band frame frame--quiet" id="b-pg-days"/, "the week's section keeps its own id");
  assert.match(block(page, "b-pg-activities"), /<span class="go-label">Learn More on Our Ribbons Page<\/span>/, "the ribbon card's link names the page it goes to");
});

test("a cards or words block that is missing a part fails the build instead of showing half a row", () => {
  const card = { id: "monday", title: "Monday", lines: ["5:00–6:00 PM"] };
  assert.deepEqual(cardProblems({ id: "b", items: [card] }), []);
  assert.ok(cardProblems({ id: "b", items: [card, card] }).some((x) => /duplicate id/.test(x)));
  assert.ok(cardProblems({ id: "b", items: [{ ...card, title: " " }] }).some((x) => /needs a title/.test(x)));
  assert.ok(cardProblems({ id: "b", items: [{ ...card, lines: "5 PM" }] }).some((x) => /list of text/.test(x)));
  assert.ok(cardProblems({ id: "b", items: [{ ...card, link: { label: "Go" } }] }).some((x) => /label and an address/.test(x)));
  assert.deepEqual(cardProblems({ id: "b", items: [{ ...card, icon: "calendar" }] }), [], "a known icon is no problem");
  assert.ok(cardProblems({ id: "b", items: [{ ...card, icon: "starship" }] }).some((x) => /no icon "starship"/.test(x)), "an unknown card icon is a problem, not a render throw (Q-1378)");
  assert.ok(cardProblems({ id: "b", items: [{ ...card, link: { href: "/x/", label: "Go", icon: "starship" } }] }).some((x) => /no icon "starship"/.test(x)), "an unknown link icon is a problem too");
  assert.ok(cardProblems({ id: "b", items: [] }).some((x) => /at least one card/.test(x)));
  assert.deepEqual(wordProblems({ id: "b", items: ["Stress", { text: "Housing", size: 3 }] }), []);
  assert.ok(wordProblems({ id: "b", items: [{ text: "Housing", size: 4 }] }).some((x) => /1, 2 or 3/.test(x)));
  assert.ok(wordProblems({ id: "b", items: [""] }).some((x) => /needs its text/.test(x)));
});

test("a program block missing what its variant renders fails the build instead of throwing at render (Q-1375)", () => {
  assert.deepEqual(programProblems({ id: "b", variant: "topics", topics: [{ term: "Stress" }] }), []);
  assert.ok(programProblems({ id: "b", variant: "topics" }).some((x) => /needs topics/.test(x)), "no topics at all is a problem");
  assert.ok(programProblems({ id: "b", variant: "topics", topics: [] }).some((x) => /needs topics/.test(x)), "an empty topics list is a problem");
  assert.ok(programProblems({ id: "b", variant: "topics", topics: [{ text: "Words." }] }).some((x) => /needs a term/.test(x)), "a topic with no term is a problem");
  assert.deepEqual(programProblems({ id: "b", variant: "feature", photos: ["m-x"] }), []);
  assert.deepEqual(programProblems({ id: "b", variant: "feature", embed: { id: "v" } }), [], "a feature may carry a video instead of a photo");
  assert.ok(programProblems({ id: "b", variant: "feature" }).some((x) => /needs photos or a video/.test(x)));
  assert.ok(programProblems({ id: "b", variant: "gallery" }).some((x) => /needs photos/.test(x)));
  assert.deepEqual(programProblems({ id: "b", variant: "gallery", photos: ["m-x"] }), []);
});

test("a directory keeps every office's own link and address, and refuses a group with no places", () => {
  const sac = block(read("initiatives/student-activity-center/index.html"), "b-sac-floors");
  assert.equal(sac.match(/class="dy-group"/g).length, 9, "the original floor anchors 3 to 11 remain");
  assert.match(sac, /href="\/directions\/sac-mhh\/"/, "the Hub opens its room page");
  assert.match(sac, /href="https:\/\/soli\.wisc\.edu\/student-activity-center-sac\/"/);
  const us = block(read("initiatives/university-square/index.html"), "b-us-sides");
  assert.match(us, /href="\/initiatives\/student-activity-center\/"[^]*?333 East Campus Mall/, "the square links the tower");
  assert.ok(!/data-pending/.test(sac + us));
  const g = { id: "floor-3", title: "Floor 3", items: [{ name: "Print & Resource Center", href: "https://soli.wisc.edu" }] };
  assert.deepEqual(directoryProblems({ id: "b", groups: [g] }), []);
  assert.ok(directoryProblems({ id: "b", groups: [g, g] }).some((x) => /duplicate id/.test(x)));
  assert.ok(directoryProblems({ id: "b", groups: [{ ...g, items: [] }] }).some((x) => /at least one place/.test(x)));
  assert.ok(directoryProblems({ id: "b", groups: [{ ...g, items: [{ name: "" }] }] }).some((x) => /needs a name/.test(x)));
  assert.ok(directoryProblems({ id: "b", groups: [] }).some((x) => /at least one group/.test(x)));
});

test("no page frames anything: the peer page's reel is retired, and no page loads a script from elsewhere", () => {
  const page = read("join/peer-support-groups/index.html");
  const frames = [...page.matchAll(/<iframe[^>]*>/g)].map((m) => m[0]);
  assert.equal(frames.length, 0, "no frame on the peer page: the reel block is retired");
  assert.doesNotMatch(page, /data-embed-play/, "no Play button stands in front of anything");
  for (const f of fs.readdirSync(OUT, { recursive: true }).filter((f) => f.endsWith(".html"))) {
    const h = read(f);
    assert.doesNotMatch(h, /<iframe/, f);
    assert.doesNotMatch(h, /<script[^>]+src="https?:\/\//, f);
  }
  const csp = read("_headers").match(/Content-Security-Policy: (.*)/)[1];
  assert.match(csp, /frame-src 'self' https:\/\/www\.instagram\.com;/, "Instagram, and the staff page's own preview");
  assert.match(csp, /script-src 'self' 'sha256-[^']+';/, "no Instagram script");
  assert.deepEqual(embedProblems({ url: "https://www.instagram.com/reel/DecSxrys1OY/", title: "x" }), []);
  assert.equal(embedProblems({ url: "https://example.com/video", title: "x" }).length, 1);
});

test("the hero's circles drift only once its script runs, and that script brings a round pause control among the dots", () => {
  const home = read("index.html");
  const hero = block(home, "b-home-hero");
  assert.match(hero, /<button type="button" class="still" data-still hidden>(?:<svg[\s\S]*?<\/svg>){2}<span class="sr-only">Pause the Moving Photos<\/span><\/button>/, "hidden until hero.js shows it; icons only, its name for screen readers");
  assert.match(home, /<script type="module" src="\/assets\/js\/[a-z0-9]+\/hero\.js">/);
  const words = JSON.parse(home.match(/<script type="application\/json" id="bss-text">([^<]*)<\/script>/)[1]);
  assert.equal(words["hero.pause"], "Pause the Moving Photos");
  assert.equal(words["hero.play"], "Play the Moving Photos");
  assert.match(fs.readFileSync(path.join(ROOT, "src/client/hero.js"), "utf8"), /button\.title = label\.textContent/, "its name is also its tooltip");

test("Q-3327: the hero honors the site's own reduce-motion setting, not only the OS one", () => {
  const hero = fs.readFileSync(path.join(ROOT, "src/client/hero.js"), "utf8");
  assert.match(hero, /const motionReduced = \(\) => reduce\.matches \|\| document\.documentElement\.classList\.contains\("a11y-motion"\)/,
    "the Accessibility panel's a11y-motion class counts as reduced motion, as in mood.js");
  assert.match(hero, /net\.classList\.toggle\("is-moving", !paused && !motionReduced\(\)\)/, "the automatic drift stops under the site setting");
  assert.match(hero, /button\.hidden = motionReduced\(\)/, "the pause button stays hidden under the site setting");
  assert.match(hero, /if \(!touched && !motionReduced\(\)\) \{ face = true/, "the first automatic turn is held under the site setting");
  assert.ok(!/!reduce\.matches/.test(hero), "no decision reads the OS setting alone");
});
  const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");
  for (const sel of [".hub", ".bubble"]) {
    const rule = css.match(new RegExp(`^\\${sel} \\{[^}]*\\}`, "m"))[0];
    assert.match(rule, /infinite[^;]*;\s*animation-play-state: running, paused;/, `${sel}: the loop waits, paused, without the script`);
  }
  assert.match(css, /\.network\.is-moving \.hub, \.network\.is-moving \.bubble \{ animation-play-state: running; \}/);
  const z = (n) => Number(css.match(new RegExp(`^\\.hub-${n} \\{[^}]*z-index: (\\d+)`, "m"))[1]);
  assert.ok(z(1) > z(3), "peer support groups sit in front of craft nights, so its label's icon is not covered");
  assert.match(css, /^\.still \{[^}]*width: 48px; height: 48px;[^}]*border-radius: 50%;/m, "the control is a round dot at least 44 px");
});

test("the Hub's old address goes to its directions page", () => {
  assert.ok(read("_redirects").split("\n").includes("/about/mh-hub  /directions/sac-mhh/  301"));
  assert.ok(fs.existsSync(path.join(OUT, "directions/sac-mhh/index.html")));
});

test("a calendar file is CRLF, escaped and folded at 75 octets; a dated event's start is UTC and a recurring event's start is Chicago-anchored (Q-1376)", () => {
  const files = fs.readdirSync(path.join(OUT, "calendar")).filter((f) => f.endsWith(".ics"));
  assert.ok(files.length > 0);
  for (const f of files) {
    const ics = read(path.join("calendar", f));
    assert.ok(ics.endsWith("\r\n"), f);
    assert.doesNotMatch(ics.replace(/\r\n/g, ""), /\n|\r/, `${f}: every line ends CRLF`);
    for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `${f}: ${line}`);
    if (ics.includes("RRULE:")) assert.match(ics, /\r\nDTSTART;TZID=America\/Chicago:\d{8}T\d{6}\r\n/, `${f}: a recurring file anchors its start to Chicago wall time`);
    else assert.match(ics, /\r\nDTSTART:\d{8}T\d{6}Z\r\n/, `${f}: a dated file's start is a UTC instant`);
  }
  const ics = eventIcs(
    { event: "x-2026-11-01", title: "Paint; draw, chat", startsAt: "2026-11-01T18:00:00-05:00", endsAt: "2026-11-01T20:00:00-05:00", note: "a".repeat(120) },
    { place: { name: "Room", building: "Hall", address: "1 Example St" }, origin: "https://www.badgersupports.org", stamp: "20261020T000000Z" },
  );
  assert.match(ics, /\r\nSUMMARY:Paint\\; draw\\, chat\r\n/);
  assert.match(ics, /\r\nLOCATION:Room\\, Hall\\, 1 Example St\r\n/);
  assert.match(ics, /\r\nDTSTART:20261101T230000Z\r\nDTEND:20261102T010000Z\r\n/);
  assert.match(ics, /\r\n a+\r\n/, "a long line continues on a line starting with a space");
});

test("peer support wears green and craft nights purple; the header, footer and announcements stay brand red", () => {
  const tokens = fs.readFileSync(path.join(ROOT, "src/styles/tokens.css"), "utf8");
  for (const p of ["peer", "craft"]) for (const t of ["", "-deep", "-tint", "-wash"]) assert.match(tokens, new RegExp(`--${p}${t}\\s*:`), `--${p}${t}`);
  assert.match(tokens, /\[data-program="peer"\]\s*\{[^}]*--accent:\s*var\(--peer\)/);
  assert.match(tokens, /\[data-program="craft"\]\s*\{[^}]*--accent:\s*var\(--craft\)/);
  const layout = fs.readFileSync(path.join(ROOT, "src/styles/layout.css"), "utf8");
  assert.doesNotMatch(layout, /var\(--(accent|peer|craft)/, "the frame round every page is red");
  assert.match(read("join/peer-support-groups/index.html"), /<main id="main" tabindex="-1" data-program="peer">/);
  assert.match(read("join/craft-nights/index.html"), /<main id="main" tabindex="-1" data-program="craft">/);
  assert.match(read("index.html"), /<main id="main" tabindex="-1">/, "the homepage is red; its sections take their own colours");
});

// Every stylesheet, block ones (src/styles/blocks/) included.
const allCss = () => fs.readdirSync(path.join(ROOT, "src/styles"), { recursive: true }).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(ROOT, "src/styles", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");

/* No decorative coloured bar on any edge (owner, 24 Oct 2026, widening Round 7): "the rounded red strip across
   the top of a white card", in any colour, on any edge. An edge is the neutral rule, a route's dotted line, or
   nothing. Colour that means something stays: the page you are on, a selected tab, focus, a checked box. */
const NEUTRAL_EDGE = /^(0|none|var\(--(hairline|rule-line|hairline-on-red)\)|\d+px dotted var\(--rule-strong\))$/;
const MEANING = /aria-current|aria-selected|:focus|:checked|aria-invalid/;
/* Each edge here was read and judged not a bar; the reason is the comment beside it. */
const NOT_A_BAR = new Map([
  // a phone tab closes its own outline in its own fill colour, so the edge cannot be seen apart from the tab
  [".ws-tab: border-bottom: 3px solid var(--ws-tint)", "closes the tab's own same-colour outline"],
  // the minimal edit dialog's textarea underline is a field's own edge in --line, the subtle border
  // colour --hairline itself is made of; it parts the field from the dialog, it decorates nothing
  [".edit-dialog--minimal .edit-form textarea: border-bottom: 2px solid var(--line)", "a field underline in the neutral border colour"],
  // the Craft Nights notebook (the design Nicholas approved 1 January 2027, design/craft-notebook-56650f78):
  // the dashed line is the notebook sheet's own ruled separator between its entries, and the gradients
  // are the highlighter marks the design draws behind the activity names — the sheet's substance, as
  // drawn in the approved design, not a decorative bar on a component's edge
  [".cnb-item + .cnb-item: border-top: 2px dashed var(--cnb-sep)", "the notebook sheet's ruled separator between entries, in the approved notebook design"],
  [".cnb-more: border-top: 2px dashed var(--cnb-sep)", "the same ruled separator above the sheet's Show more button, in the approved notebook design"],
]);

test("no coloured bar on any edge of anything: an edge is the neutral rule, a route's dotted line, or none", () => {
  const css = allCss();
  // A rotated rule draws a chevron from two of its borders; that is an arrow, not a bar.
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => !/rotate\(/.test(m[2])).map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));
  const bars = [];
  for (const { sel, body } of rules) {
    if (MEANING.test(sel)) continue;
    // one edge, physical or logical, by its shorthand or by its own width or colour
    for (const d of body.matchAll(/(?:^|[;\s])border-((?:top|bottom|left|right|block|inline)(?:-start|-end)?)(-width|-color|-style)?\s*:\s*([^;}]+)/g)) {
      const v = `${sel}: border-${d[1]}${d[2] || ""}: ${d[3].trim()}`;
      if (d[2] === "-style") continue;
      if (d[1] === "block" || d[1] === "inline") { if (!d[2] && NEUTRAL_EDGE.test(d[3].trim())) continue; }
      if (!d[2] && NEUTRAL_EDGE.test(d[3].trim())) continue;
      if (NOT_A_BAR.has(v)) continue;
      bars.push(v);
    }
    // one edge made thicker or another colour through the four-value forms
    for (const d of body.matchAll(/(?:^|[;\s])border-(width|color)\s*:\s*([^;}]+)/g)) {
      const parts = d[2].trim().split(/\s+(?![^(]*\))/);
      if (new Set(parts).size > 1) bars.push(`${sel}: border-${d[1]}: ${d[2].trim()}`);
    }
    // a shadow drawn inside an edge
    for (const d of body.matchAll(/box-shadow\s*:\s*([^;}]+)/g)) if (/\binset\b[^,]*?\s-?(?:[1-9]|0?\.\d)/.test(d[1]) || /\binset\s+-?[1-9]/.test(d[1])) bars.push(`${sel}: box-shadow: ${d[1].trim()}`);
    // a strip: a pseudo-element painted in a colour, thinner than a dot is wide
    if (/::?(before|after)/.test(sel) && /background(-color)?\s*:\s*var\(--(accent|red|peer|craft|ws|ink|cream)[^)]*\)/.test(body) && !/border-radius\s*:\s*50%/.test(body)
      && /(?:^|[;\s])(height|width|block-size|inline-size)\s*:\s*(?:[0-9]px|1[0-2]px|0?\.\d+rem)/.test(body)) bars.push(`${sel}: a thin painted pseudo-element`);
    // a strip: a gradient with a hard stop, or one that changes colour, painted on an element.
    // Exemption (owner, 12 Dec 2026, Q-1258 D7): a gradient serving as a mask-image paints nothing -
    // it only fades the element's own content at its edges (the scroll-row edge fades). Mask gradients
    // are stripped before this scan; every painted gradient is still scanned, and the gate otherwise stands.
    const painted = body.replace(/(?:-webkit-)?mask(?:-image)?\s*:[^;}]+/gi, "");
    for (const d of painted.matchAll(/linear-gradient\(((?:[^()]|\([^()]*\))*)\)/g)) {
      const stops = d[1].split(/,(?![^(]*\))/).map((s) => s.trim());
      const colours = new Set(stops.filter((s) => !/^(to |\d+deg)/.test(s)).map((s) => s.replace(/\s+[\d.]+(%|px|rem)$/, "")));
      // Exemption (owner-approved design, 1 January 2027, design/craft-notebook-56650f78): the Craft
      // Nights notebook's highlighter marks — a hard-stop band of one colour behind an activity name,
      // the design's own substance, not a bar drawn on an edge. The dashed separators the same design
      // draws are judged in NOT_A_BAR above.
      if (colours.size > 1 && !(sel === ".person-title > span") && !/^\.cnb-hl--(gold|mint|rose)$/.test(sel)) bars.push(`${sel}: linear-gradient(${d[1]})`);
    }
  }
  assert.deepEqual(bars, [], "no decorative bar: each of these is one");
});

test("no coloured bar in the pages themselves: no inline border or shadow, no thin painted SVG strip", () => {
  const pages = fs.readdirSync(OUT, { recursive: true }).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length > 40, "the built pages are read");
  const found = [];
  for (const p of pages) {
    const page = read(p);
    for (const m of page.matchAll(/\sstyle="([^"]*)"/g)) if (/border|box-shadow|linear-gradient/.test(m[1])) found.push(`${p}: style="${m[1]}"`);
    for (const m of page.matchAll(/<rect\b[^>]*>/g)) {
      const h = Number((m[0].match(/\sheight="([\d.]+)"/) || [])[1]), w = Number((m[0].match(/\swidth="([\d.]+)"/) || [])[1]);
      if (Math.min(h, w) <= 4 && Math.max(h, w) >= 4 * Math.min(h, w)) found.push(`${p}: ${m[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

test("only what can be pressed stands on a ledge: cards and photos are flat (Badger SPILL's rule)", () => {
  const rules = [...allCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const ledged = rules.filter((m) => /box-shadow:\s*(0 \d+px 0 |var\(--ledge\))/.test(m[2])).map((m) => m[1].trim().replace(/\s+/g, " "));
  const pressable = /\.(btn|go|drop|door-link|door-go|hub-tag|hero-spill|footer-spill|mood-btn|say|flip|reel-play)\b|summary/;
  assert.deepEqual(ledged.filter((sel) => !sel.split(",").every((one) => pressable.test(one))), [], "a ledge only under a button, a link or a control");
  for (const flat of [".evcard", ".res-card", ".spill-card", ".staff-form", ".ws-panel", ".hubcard", ".dir-head", ".form-head"]) {
    const own = rules.filter((m) => m[1].split(",").some((one) => one.trim() === flat));
    assert.ok(own.length, `${flat} has a rule`);
    for (const m of own) assert.doesNotMatch(m[2], /box-shadow/, `${flat} is flat`);
  }
});

test("Get involved opens on the red band: a gallery of three activities beside its heading", () => {
  const hero = block(read("join/get-involved/index.html"), "b-gi-hero");
  assert.match(hero, /^<section class="gihero band"/);
  assert.match(hero, /<h1 id="b-gi-hero-h">Get Involved<\/h1>/);
  assert.equal([...hero.matchAll(/data-gi-slide/g)].length, 3, "three activities in the gallery");
  assert.match(hero, /data-caption="Meet other Badgers"/);
  assert.match(hero, /aria-live="polite" data-gi-caption>Meet other Badgers<\/strong>/);
  assert.match(hero, /We’re accepting applications for volunteer and paid roles\./, "both applications stand open at the test build's date");
  assert.match(hero, /href="[^"]*\/forms\/apply\/?" class="btn btn--big gihero-apply"[^>]*>Apply to Badger Supports →<\/a>/, "the one main button opens the shared application");
  assert.match(hero, /<a href="#life" class="gihero-learn">See what it’s like to join ↓<\/a>/);
});

test("Get involved, redesigned: why join, try it out, before you apply, and the closing cards", () => {
  const page = read("join/get-involved/index.html");
  const life = block(page, "b-gi-life");
  assert.equal([...life.matchAll(/<details name="stories"/g)].length, 4, "four things being on the team is like");
  assert.match(life, /<details name="stories" data-gi-life-item open><summary>Get to know your teammates<\/summary>/, "the first stands open");
  assert.equal([...life.matchAll(/data-gi-life-photo/g)].length, 4, "a photo for each one");
  const ways = block(page, "b-gi-ways");
  for (const href of ["/join/craft-nights/", "/join/peer-support-groups/", "/directions/sac-mhh/", "/join/request-a-workshop/", "/forms/resource-suggestion/", "/explore/events/"]) assert.ok(ways.includes(`href="${href}"`), href);
  assert.match(block(page, "b-gi-faq"), /<p class="qa-note">Badger Supports values diversity and is an Equal Opportunity Employer\. Accommodations can be requested at accessibility@badgersupports\.org\.<\/p>/, "the Equal Opportunity line, word for word");
  const extras = block(page, "b-gi-extras");
  assert.match(extras, /Write back to a Badger/);
  assert.match(extras, /href="https:\/\/badgerspill\.org\/get-involved\/"/);
  assert.match(extras, /href="\/join\/get-involved\/#b-gi-spill-share"/, "the card links down to the sharing block");
  assert.match(extras, /Stay in touch/);
  assert.match(block(page, "b-gi-spill-share"), /Submit a SPILL/, "the SPILL sharing block stands, its embed offer unchanged");
});

test("an email address in a pill is kept whole, may break before its @, and is still escaped", () => {
  const page = read("join/get-involved/index.html");
  assert.match(page, /<span class="go-label"><span class="addr">hiring<wbr>@badgersupports\.org<\/span><\/span>/, "the questions pill");
  assert.equal(String(html`${breakAtSign("a<b@c")}`), '<span class="addr">a&lt;b<wbr>@c</span>');
  assert.equal(breakAtSign("no address"), "no address");
});

test("Badger SPILL shows in the hero, in its own band and in every footer, as its own logo that its own motion moves", () => {
  const home = read("index.html");
  const hero = block(home, "b-home-hero");
  const sticker = hero.match(/<a href="https:\/\/badgerspill\.org\/#spill-form"[^>]*class="hero-spill"[\s\S]*?<\/a>/);
  assert.ok(sticker, "the hero's sticker is one link to SPILL's writing page");
  assert.match(sticker[0], /<img class="spill-logo hero-spill-logo" src="\/assets\/brand\/spill-logo-wide-480\.webp"[^>]* alt="" [^>]*loading="eager">/, "the logo has no words of its own and loads with the hero");
  assert.match(sticker[0], /<span class="hero-spill-title">Need to vent\?<\/span>/);
  assert.match(home, /<script type="module" src="\/assets\/js\/[a-z0-9]+\/spill-logo\.js">/);
  for (const [page, id] of [["index.html", "b-home-spill"], ["join/peer-support-groups/index.html", "b-pg-spill"]]) {
    const band = block(read(page), id);
    assert.match(band, /<section class="spill-band[ "]/, page);
    assert.match(band, /<img class="spill-logo spill-band-logo"[^>]* alt="" [^>]*loading="lazy">/, page);
    assert.match(band, /href="https:\/\/badgerspill\.org\//, page);
  }
  // every page's footer, so every page loads the motion
  const about = read("about/faq/index.html");
  assert.match(about, /class="footer-spill"[\s\S]*?class="spill-logo footer-spill-logo"/);
  assert.match(about, /\/spill-logo\.js">/);
  for (const w of [240, 480, 720]) assert.ok(fs.existsSync(path.join(OUT, `assets/brand/spill-logo-wide-${w}.webp`)), `${w}w`);
  // the cut along the milk is Badger SPILL's own, character for character
  const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");
  for (const sel of [".logo-bottle", ".logo-milk"]) assert.match(css, new RegExp(`^\\${sel} \\{ transform-origin: [0-9.]+% [0-9.]+%;\\n  clip-path: polygon\\(`, "m"), sel);
});

test("each of the four request forms is open on its own page: every section, its new controls, and none of the notes kept for reviewers", () => {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const expect = {
    "resource-request": { sections: 2, files: [], rank: 0 },
    "program-request": { sections: 2, files: [], rank: 0 },
    "referral-card-survey": { sections: 3, files: [], rank: 0 },
    "email-list": { sections: 2, files: [], rank: 0 },
  };
  for (const [key, want] of Object.entries(expect)) {
    const def = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "forms", `${key}.json`), "utf8"));
    const page = read(`forms/${key}/index.html`);
    assert.ok(!fs.existsSync(path.join(OUT, "forms", key, "preview")), `${key}: an open form needs no preview page`);
    assert.match(page, new RegExp(`<form class="bss-form[^"]*"[^>]* data-form="${key}"`), key);
    assert.doesNotMatch(page, /data-preview=""/, key);
    assert.equal([...page.matchAll(/data-section="/g)].length, want.sections, `${key}: sections`);
    assert.deepEqual([...page.matchAll(/<input id="f-([a-z_]+)"[^>]* type="file" accept="application\/pdf"/g)].map((m) => m[1]), want.files, `${key}: files`);
    assert.equal([...page.matchAll(/<select id="f-directorate_rank[^"]*" name="directorate_rank\.[a-z_]+"/g)].length, want.rank, `${key}: one place per directorate`);
    if (want.phone) assert.match(page, /<input id="f-phone" name="phone"[^>]* type="tel"/, key);
    const notes = [];
    const walk = (v, kept) => {
      if (typeof v === "string") { if (kept && v.length >= 12) notes.push(v.slice(0, 40)); return; }
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, kept || ["review", "proposed", "source", "workflow"].includes(k));
    };
    walk(def, false);
    assert.ok(notes.length > 5, `${key} has notes to keep out`);
    for (const n of notes) assert.ok(!page.includes(n) && !page.includes(esc(n)), `${key} shows a reviewer's note: ${n}`);
  }
});


test("404 recovery gives direct useful routes without changing status/indexing policy", () => {
  const page = read("404.html");
  const recovery = block(page, "b-404");
  for (const target of ["/", "/join/peer-support-groups/", "/resources/", "mailto:hello@badgersupports.org"]) assert.ok(recovery.includes(`href="${target}"`), target);
  assert.match(page, /noindex/);
});

test("the application route builds as a choice of tracks, and the retired letter page builds as a notice", () => {
  /* At this build's date both applications stand open, so the route offers the choice
     before any answers; each track's own form is drawn per request (test/forms-apply-route.test.mjs). */
  const apply = read("forms/apply/index.html");
  assert.match(apply, /apply-choices/);
  assert.ok(apply.includes('href="/forms/apply/?track=volunteer"') && apply.includes('href="/forms/apply/?track=paid"'));
  assert.doesNotMatch(apply, /<form[\s>]/);
  assert.equal(fs.existsSync(path.join(OUT, "forms/volunteer-application/index.html")), false);
  assert.equal(fs.existsSync(path.join(OUT, "forms/staff-application/index.html")), false);
  const letter = read("forms/recommendation-letter/index.html");
  assert.match(letter, /standalone recommendation form has been retired/);
  assert.match(letter, /Recommendations already submitted remain on file/);
  assert.doesNotMatch(letter, /<form[\s>]/);
});
