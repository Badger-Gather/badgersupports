/* WF89 shell stream (items 1, 26, 60–68, 70–72): the support line's text link, the 404
   page's own search box and email, the search index's headings-first cap, result kinds,
   phrase ranking and per-question entries, and the header/footer shell marks. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadContent, ROOT } from "../ops/build.mjs";
import { searchIndex } from "../src/render/search-index.mjs";

const TODAY = "2026-10-20";
const content = loadContent({ edits: {} });
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("WF89-1: the support line links 741741 as a text with HOME prefilled", () => {
  const links = content.site.supportLine.links;
  const sms = links.find((l) => l.label === "741741");
  assert.ok(sms, "741741 is in the support line's links");
  assert.ok(sms.href.startsWith("sms:741741"), "it is an sms link");
  assert.ok(sms.href.includes("HOME"), "HOME is prefilled");
});

test("WF89-67/26: the 404 page emails hello@ and carries its own search block", () => {
  const page = content.pages.find((p) => p.id === "pg-not-found");
  const text = JSON.stringify(page);
  assert.ok(text.includes("mailto:hello@badgersupports.org"), "Email Us uses the footer's address");
  assert.ok(!text.includes("directors@badgersupports.org"), "the old address is gone from the 404 page");
  assert.ok(page.blocks.some((b) => b.type === "sitesearch"), "the search block stands on the 404 page");
});

test("WF89-60: headings reach the index even when body text passes the cap", () => {
  const long = "filler ".repeat(1200); // ~8400 characters of body before the heading block
  const fake = {
    site: { name: "Badger Supports" },
    pages: [{
      id: "pg-fake", path: "/fake/", title: "Fake", description: "",
      blocks: [
        { id: "b-one", type: "text", body: [long] },
        { id: "b-two", type: "text", title: "Zebra Heading", body: ["short"] },
      ],
    }],
    places: {}, team: null, resources: { resources: [] },
  };
  const [entry] = searchIndex(fake, { today: TODAY });
  assert.ok(entry.text.length <= 6000, "the cap still holds");
  assert.ok(entry.text.includes("Zebra Heading"), "the late heading is indexed, not cut off");
});

test("WF89-61/63: entries carry a kind, and questions are their own entries at their hash", () => {
  const index = searchIndex(content, { today: TODAY });
  const page = index.find((p) => p.path === "/");
  assert.equal(page.kind, "page", "a page entry is a page");
  const resource = index.find((p) => p.path.startsWith("/resources/?q="));
  assert.equal(resource.kind, "resource", "a resource entry is a resource");
  const question = index.find((p) => p.path.includes("#q-"));
  assert.ok(question, "a question entry exists");
  assert.equal(question.kind, "question", "a question entry is a question");
  assert.match(question.path, /^\/[^#]+\/#q-[a-z0-9-]+$/, "the question entry is addressed to its page plus its hash");
  assert.ok(question.title.trim(), "the question entry is titled with the question");
});

/* WF89-64's arrival focus belongs to the Search page alone: a search box embedded on
   another page never takes focus on arrival, because loading a page moves nothing. */
test("WF89-62/64: the search script scores the exact phrase and focuses an empty box", () => {
  const src = read("src/client/search.js");
  assert.ok(src.includes('q.join(" ")'), "the exact phrase is scored");
  assert.ok(src.includes("search.kind."), "result kinds are labelled from the text table");
  assert.ok(src.includes('if (!input.value && document.body.dataset.page === "pg-search") input.focus();'), "an arrival with no query focuses the box on the Search page; an embedded box never takes focus on arrival");
});

test("WF89-65/66/68: the shell marks the section, prints the address, and lists the action in the phone menu", () => {
  const layout = read("src/render/layout.mjs");
  assert.ok(layout.includes("has-current"), "a sub-menu parent is marked when its child is current");
  assert.ok(layout.includes("footer-address"), "the footer prints the stored address");
  assert.ok(layout.includes("/directions/sac-mhh/"), "the address links to the Hub directions");
  assert.ok(layout.includes("nav-action-item"), "the header action stands in the menu list");
  const css = read("src/styles/layout.css");
  assert.ok(css.includes("summary.has-current"), "the parent's mark is styled");
  assert.ok(css.includes("html:not(.js) .a11y-fab"), "WF89-71: the Accessibility button is gated on the script-capable class");
});

test("WF89-70: a sub-menu closes when focus leaves it", () => {
  const src = read("src/client/site.js");
  assert.ok(src.includes('"focusout"'), "site.js watches focus leaving");
  assert.ok(src.includes("relatedTarget"), "the close checks where focus went");
});

test("WF89-72: at 150% text the header row may wrap instead of scrolling sideways", () => {
  const css = read("src/styles/base.css");
  assert.ok(css.includes('html[data-a11y-text="150"] .site-header .wrap { flex-wrap: wrap; }'), "the header wraps at the largest text size");
});

test("Q-1422: the navigation reset closes open submenus", () => {
  const src = read("src/client/site.js");
  assert.match(src, /if \(!open\) for \(const d of menus\) d\.open = false;/, "setMenu closing the menu closes its submenus too");
});
