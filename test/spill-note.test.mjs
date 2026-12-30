/* The homepage SPILL band's crisis line under its info icon (owner, 7 Dec 2026): the line
 * leaves the standing paragraphs and folds into the band's note, the way the Request a
 * Program band's line already did (owner, 23 Nov 2026) — same label, same fold, its phone
 * numbers woven in as call links. The Peer Support Groups band keeps its standing line:
 * only the homepage instance was directed. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
import { loadContent } from "../ops/build.mjs";

const read = (name) => JSON.parse(fs.readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const text = resolveText(read("text"));
const ctx = () => makeContext({ site: {}, text, data: {}, today: "2026-12-07", now: Date.parse("2026-12-07T17:00:00Z"), builtPaths: [] });

const CRISIS = "Badger SPILL isn’t a crisis service. If you’re in danger, call 911, call or text 988, or call UHS 24/7 at 608-265-5600, option 9.";

test("the homepage band's crisis line folds into its info note, word for word", () => {
  const page = read("pages/home");
  const band = page.blocks.find((b) => b.id === "b-home-spill");
  assert.equal(band.body.length, 1, "one standing paragraph: the description");
  assert.doesNotMatch(band.body.join(" "), /crisis service/, "the crisis line no longer stands in the band");
  assert.equal(band.note, CRISIS, "the note carries the line exactly as it stood");
  assert.equal(band.noteLabel, "Crisis help", "the same label the Request a Program band's fold carries");
});

test("the shipped edits still lay over the folded band", () => {
  const { pages } = loadContent();
  const band = pages.find((p) => p.id === "pg-home").blocks.find((b) => b.id === "b-home-spill");
  assert.equal(band.title, "SPILL IT!", "the saved title edit stands");
  assert.equal(band.body.length, 1);
  assert.match(band.body[0], /written peer support program/, "the saved wording edit stands on the one paragraph");
  assert.equal(band.note, CRISIS, "the note survives the edits overlay untouched");
});

test("the rendered band hides the line behind the icon and links its numbers", () => {
  const page = read("pages/home");
  const band = page.blocks.find((b) => b.id === "b-home-spill");
  const out = String(BLOCKS.spill.render(band, ctx()));
  const fold = out.match(/<details class="spill-note">[\s\S]*?<\/details>/);
  assert.ok(fold, "the band renders the info fold");
  assert.match(fold[0], /<span class="spill-note-label">Crisis help<\/span>/, "the label sits beside the icon");
  assert.match(fold[0], /<a href="tel:911">911<\/a>/, "911 is a call link");
  assert.match(fold[0], /<a href="tel:988">988<\/a>/, "988 is a call link");
  assert.match(fold[0], /<a href="tel:\+16082655600">608-265-5600<\/a>/, "the UHS number is a call link");
  assert.match(fold[0], /option 9/, "the words after the number stay words");
  const standing = out.replace(fold[0], "");
  assert.doesNotMatch(standing, /crisis service/, "no standing crisis paragraph remains in the band");
  assert.match(standing, /Write Your SPILL/, "the band's actions are unchanged");
});

test("the Peer Support Groups band is untouched: its line still stands", () => {
  const page = read("pages/peer-support-groups");
  const band = page.blocks.find((b) => b.id === "b-pg-spill");
  assert.equal(band.body.length, 2, "both paragraphs still stand");
  assert.equal(band.body[1], CRISIS, "the same line, still a standing paragraph there");
  assert.equal(band.note, undefined, "no fold was added to that band");
});
