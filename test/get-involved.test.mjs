/* The Get Involved redesign (January 2027): the opening's line and button follow the two
   application forms' real state — both open, one open, neither — and a form switched to a
   Google Form counts as open, the way the doors have always read it. Nothing about openings
   is written in the page's words. The rest of the page is pinned here too: the gallery, the
   why-join accordion, the try-it-out cards and the closing cards, and the page's place in
   the form-state plumbing (a switch flip must redraw this page). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadContent } from "../ops/build.mjs";
import { renderBlock, blockProblems } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { formsOn } from "../src/render/site.mjs";

const c = loadContent({ textEdits: {}, edits: {} });
const ctx = (data) => makeContext({ site: c.site, media: c.media, builtPaths: c.pages.map((p) => p.path), data, text: c.text, today: "2026-12-03", path: "/join/get-involved/" });
const page = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pages/get-involved.json"), "utf8"));
const blockOf = (type) => page.blocks.find((b) => b.type === type);
const hero = (forms) => String(renderBlock(blockOf("gihero"), ctx({ forms })));

const OPEN = { state: "open" };
const SHUT = { state: "closed", closedMessage: "Applications are closed." };

test("the page is the redesign's six sections, in order, and every block is well formed", () => {
  assert.deepEqual(page.blocks.map((b) => b.type), ["gihero", "gilife", "giways", "questions", "giextras", "spillshare"]);
  assert.deepEqual(blockProblems(page), []);
});

test("both applications open: the line says so and the button opens the shared application", () => {
  const out = hero({ "volunteer-application": OPEN, "staff-application": OPEN });
  assert.match(out, /We’re accepting applications for volunteer and paid roles\./);
  assert.match(out, /href="[^"]*\/forms\/apply\/?" class="btn btn--big gihero-apply"[^>]*>Apply to Badger Supports →<\/a>/, "until the shared application page is built alongside, the button stands as a pending link to it");
});

test("volunteer only: the line narrows and the button names the volunteer track", () => {
  const out = hero({ "volunteer-application": OPEN, "staff-application": SHUT });
  assert.match(out, /We’re accepting volunteer applications\./);
  assert.match(out, /\/forms\/apply\?track=volunteer/);
  assert.doesNotMatch(out, /track=paid/);
});

test("paid only: the line narrows and the button names the paid track", () => {
  const out = hero({ "volunteer-application": SHUT, "staff-application": OPEN });
  assert.match(out, /We’re accepting applications for paid roles\./);
  assert.match(out, /\/forms\/apply\?track=paid/);
  assert.doesNotMatch(out, /track=volunteer/);
});

test("both closed: the line says so and the button joins the email list instead", () => {
  const out = hero({ "volunteer-application": SHUT, "staff-application": SHUT });
  assert.match(out, /Applications are closed\. Join our email list for Badger Supports news and events\./);
  assert.match(out, /href="\/join\/email-list\/#b-form-email-list" class="btn btn--big gihero-apply">Join our email list →<\/a>/);
  assert.doesNotMatch(out, /Apply to Badger Supports/);
});

test("a form switched to a Google Form counts as open, as the doors read it", () => {
  const out = hero({ "volunteer-application": { state: "closed", elsewhere: "https://forms.example/vol" }, "staff-application": SHUT });
  assert.match(out, /We’re accepting volunteer applications\./);
  assert.match(out, /\/forms\/apply\?track=volunteer/);
});

test("the page stands in the form-state plumbing: a switch flip redraws it", () => {
  assert.deepEqual(formsOn(page), ["volunteer-application", "staff-application"]);
});

test("the gallery: three slides standing stacked, the first showing, captions with the arrows", () => {
  const out = hero({ "volunteer-application": OPEN, "staff-application": OPEN });
  assert.equal([...out.matchAll(/data-gi-slide/g)].length, 3);
  assert.equal([...out.matchAll(/data-gi-slide data-caption="[^"]*" hidden/g)].length, 2, "the second and third wait hidden");
  for (const cap of ["Meet other Badgers", "Plan a Craft Night", "Share campus resources"]) assert.ok(out.includes(`data-caption="${cap}"`), cap);
  assert.match(out, /data-gi-prev aria-label="Previous activity" hidden/);
  assert.match(out, /data-gi-next aria-label="Next activity" hidden/);
  assert.match(out, /alt="Two students at the Mental Health Hub"/, "the first photo's own words, from the page");
});

test("why join: four items under one name, the first open, a photo apiece", () => {
  const out = String(renderBlock(blockOf("gilife"), ctx({})));
  assert.equal([...out.matchAll(/<details name="stories"/g)].length, 4);
  assert.match(out, /<details name="stories" data-gi-life-item open><summary>Get to know your teammates<\/summary>/);
  assert.equal([...out.matchAll(/data-gi-life-photo/g)].length, 4);
  assert.equal([...out.matchAll(/data-gi-life-photo hidden/g)].length, 3, "the other photos wait for their item to open");
});

test("try it out: three cards, each all one link, and the three go pills", () => {
  const out = String(renderBlock(blockOf("giways"), ctx({})));
  for (const [href, title] of [["/join/craft-nights/", "Come to a Craft Night"], ["/join/peer-support-groups/", "Try a peer support group"], ["/directions/sac-mhh/", "Visit the Hub"]]) {
    assert.match(out, new RegExp(`href="${href.replaceAll("/", "\\/")}" class="giways-card"`), href);
    assert.ok(out.includes(`<strong>${title}</strong>`), title);
  }
  assert.doesNotMatch(out, /<strong>[^<]*→<\/strong>/, "a card title carries no arrow of its own — the stylesheet grows it");
  for (const href of ["/join/request-a-workshop/", "/forms/resource-suggestion/", "/explore/events/"]) assert.ok(out.includes(`href="${href}"`), href);
});

test("the closing cards: SPILL's own card and the envelope for the email list", () => {
  const out = String(renderBlock(blockOf("giextras"), ctx({})));
  assert.match(out, /<h2 id="b-gi-extras-spill-h">Write back to a Badger<\/h2>/);
  assert.match(out, /src="\/assets\/brand\/spill-logo-wide-480\.webp"/);
  assert.match(out, /href="https:\/\/badgerspill\.org\/get-involved\/" class="btn giextras-btn-spill">Explore Student Supporter roles →<\/a>/);
  assert.match(out, /href="\/join\/get-involved\/#b-gi-spill-share" class="giextras-share">Share SPILL on your website<\/a>/);
  assert.match(out, /<h2 id="b-gi-extras-list-h">Stay in touch<\/h2>/);
  assert.match(out, /<svg class="giextras-env" viewBox="0 0 260 208"/);
  assert.match(out, /href="\/join\/email-list\/#b-form-email-list" class="btn">Join our email list →<\/a>/);
});
