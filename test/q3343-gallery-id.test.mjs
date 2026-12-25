import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
const read = (p) => JSON.parse(fs.readFileSync(new URL("../" + p, import.meta.url)));
const text = Object.fromEntries(Object.entries(read("content/text.json").text).map(([k, v]) => [k, v.text]));
test("Q-3343: gallery section renders its fragment target id", () => {
  const ctx = makeContext({ site: {}, media: read("media/manifest.json"), text, today: "2026-11-04", data: {} });
  const out = String(BLOCKS.gallery.render({ id: "b-gal", type: "gallery", photos: ["m-people-nostalgic"] }, ctx));
  assert.match(out, /<section class="gallery band" id="b-gal"/, out);
  const anchored = String(BLOCKS.gallery.render({ id: "b-gal", anchor: "photos-anchor", type: "gallery", photos: ["m-people-nostalgic"] }, ctx));
  assert.match(anchored, /id="photos-anchor"/, anchored);
});
