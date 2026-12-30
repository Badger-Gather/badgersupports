/* Q-3298: (1) a route with no published text colour must take the black/white contrast
   fallback — before, relLum of the missing colour was NaN, NaN < 4.5 was false, and the
   badge shipped color:#undefined. (2) A build that read only one campus feed carries
   partial:true; that flag must reach the explorer's page and its data file, with words
   on the page saying the list is incomplete. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { routeCss } from "../ops/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Q-3298: a missing text colour takes the fallback, never #undefined", () => {
  const css = routeCss([{ name: "A", color: "FFFFFF" }, { name: "B", color: "000000" }, { name: "C", color: "C5050C", textColor: "FFFFFF" }]);
  assert.doesNotMatch(css, /undefined/);
  assert.match(css, /\.bus-badge--rA\{background:#FFFFFF;color:#000000\}/, "a white route takes black words");
  assert.match(css, /\.bus-badge--rB\{background:#000000;color:#FFFFFF\}/, "a black route takes white words");
  assert.match(css, /\.bus-badge--rC\{background:#C5050C;color:#FFFFFF\}/, "a valid published text colour that contrasts stands unchanged");
});

test("Q-3298: a low-contrast published text colour still falls back as before", () => {
  const css = routeCss([{ name: "A", color: "FFFFFF", textColor: "FFFF00" }]);
  assert.match(css, /color:#000000/, "valid inputs keep their existing colour choices");
});

test("Q-3298: the partial flag is carried to the page and disclosed", () => {
  const block = read("src/render/blocks/exploreevents.mjs");
  assert.match(block, /partial: !!data\.partial/, "the events-data payload carries the flag");
  assert.match(block, /data-ce-partial/, "the page carries the disclosure line");
  assert.match(block, /explore\.events\.partial/, "the disclosure uses the editable text key");
  const client = read("src/client/campus-events.js");
  assert.equal((client.match(/partial: !!got\.partial/g) || []).length, 2, "both client reads (data file and live refresh) keep the flag");
  assert.match(client, /data-ce-partial/, "the client updates the disclosure line");
  const text = JSON.parse(read("content/text.json"));
  assert.ok(text.text["explore.events.partial"]?.text.includes("incomplete"), "the disclosure words exist and are editable through the text store");
});
