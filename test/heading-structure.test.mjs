/* Q-1510 (screen-reader audit MEDIUM-1 and LOW-1 to LOW-4, 16 Dec 2026): heading
   structure and grouping on Public must match what sighted users see, with no visual
   change. These build-output tests hold the five fixes:
   (1) the directions steps title is a real heading on the room pages (it was a <p>
       while its sibling sections were <h2>s);
   (2) the workshops network diagram's centre word carries an sr-only twin beside its
       aria-hidden visual (the hero's pattern);
   (3) the workshop tab numbers stand in the tab links as sr-only text, so the links'
       accessible names carry their numbers;
   (4) each ribbons dialog's causes heading names its ribbon in sr-only text, so the
       27 identical headings are distinguishable;
   (5) the resources topic groups are named groups (role="group" + aria-labelledby),
       mirroring the filter panel below them. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-heading-structure");
await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-11", log: () => {} });
const builtPage = (p) => fs.readFileSync(path.join(OUT, p, "index.html"), "utf8");

test("Q-1510: the directions steps title is a heading on the room pages", () => {
  for (const room of ["directions/sac-mhh", "directions/lcm", "directions/sac-caucus"]) {
    const page = builtPage(room);
    assert.match(page, /<h2 class="dir-title" id="[^"]+-route">How to Get There<\/h2>/, `${room}: the steps title is an h2 carrying the jump-link id`);
    assert.doesNotMatch(page, /<p class="dir-title" id="[^"]+-route">/, `${room}: no paragraph form of the steps title remains`);
  }
});

test("Q-1510: the workshops network centre word has an sr-only twin", () => {
  const home = builtPage("");
  assert.match(home, /<span class="net-you" aria-hidden="true">you<\/span><span class="sr-only">you<\/span>/, "the centre word's sr-only twin stands beside the aria-hidden visual");
});

test("Q-1510: the workshop tab numbers are in the tab links' names", () => {
  const page = builtPage("");
  const tabs = [...page.matchAll(/<a class="ws-tab"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => m[1]);
  assert.ok(tabs.length >= 4, `the workshop tabs render (found ${tabs.length})`);
  tabs.slice(0, 4).forEach((inner, i) => {
    const num = String(i + 1).padStart(2, "0");
    assert.ok(inner.includes(`<span class="ws-num" aria-hidden="true">${num}</span><span class="sr-only">${num}</span>`), `tab ${num}: the number stands as sr-only text inside the link, so its accessible name carries it`);
  });
});

test("Q-1510: each ribbons causes heading distinguishes its ribbon", () => {
  const page = builtPage("initiatives/ribbons");
  const heads = [...page.matchAll(/<h3><span class="sr-only">([^<]+): <\/span>([^<]+)<\/h3>/g)];
  assert.ok(heads.length >= 20, `the ribbons headings carry sr-only ribbon names (found ${heads.length})`);
  const names = new Set(heads.map((m) => m[1]));
  assert.equal(names.size, heads.length, "no two ribbons headings share the same full name");
  for (const m of heads) assert.equal(m[2], "Associated Causes", "the visible heading text is unchanged");
});

test("Q-1510: the resources topic groups are named groups", () => {
  const page = builtPage("resources");
  const groups = [...page.matchAll(/<div class="res-tgroup" role="group" aria-labelledby="([^"]+)"><p class="res-tgroup-label" id="([^"]+)">([^<]+)<\/p>/g)];
  assert.ok(groups.length >= 4, `the topic groups are named groups (found ${groups.length})`);
  for (const m of groups) assert.equal(m[1], m[2], `the group is labelled by its own label (${m[3]})`);
});
