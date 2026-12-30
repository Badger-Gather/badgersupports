/* Q-3233 / Q-3234: a photo is used only once on a page. Every photo id a
   page file names — in a photos list or a single photo field — appears
   once in that file, and names a photo in the media manifest. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const manifest = JSON.parse(fs.readFileSync(new URL("../media/manifest.json", import.meta.url)));
const known = new Set((Array.isArray(manifest) ? manifest : manifest.items || []).map((m) => m.id));
const pageFiles = fs.readdirSync(new URL("../content/pages/", import.meta.url)).filter((f) => f.endsWith(".json"));

const photoIds = (page) => {
  const ids = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      if (k === "photo" && typeof x === "string") ids.push(x);
      else if (k === "photos" && Array.isArray(x)) ids.push(...x.filter((y) => typeof y === "string"));
      else walk(x);
    }
  };
  walk(page);
  return ids;
};

test("no photo repeats within a page, and every named photo exists", () => {
  assert.ok(pageFiles.length > 20, "page files found");
  for (const f of pageFiles) {
    const page = JSON.parse(fs.readFileSync(new URL(`../content/pages/${f}`, import.meta.url)));
    const ids = photoIds(page);
    const dups = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
    assert.deepEqual(dups, [], `${f}: repeated photo ids`);
    for (const id of ids) assert.ok(known.has(id), `${f}: ${id} is not in the media manifest`);
  }
});
