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

/* Recorded exceptions, each an approved refinement whose repeat is the
   design: REFINE-35 restores the three referral cards as the referral page's
   head fan, so the fan and the cards block show the same three cards;
   REFINE-36-39 sets the ribbons head photo to m-ribbons-table, which the
   pickup block also carries. No other repeat on any page is permitted. */
const REPEATABLE = {
  "referral-cards.json": ["m-referral-card-wish", "m-referral-card-housing", "m-referral-card-basic-needs"],
  "ribbons.json": ["m-ribbons-table"],
};

test("no photo repeats within a page, and every named photo exists", () => {
  assert.ok(pageFiles.length > 20, "page files found");
  for (const f of pageFiles) {
    const page = JSON.parse(fs.readFileSync(new URL(`../content/pages/${f}`, import.meta.url)));
    const ids = photoIds(page);
    const allowed = new Set(REPEATABLE[f] || []);
    const dups = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))].filter((x) => !allowed.has(x));
    assert.deepEqual(dups, [], `${f}: repeated photo ids`);
    for (const id of ids) assert.ok(known.has(id), `${f}: ${id} is not in the media manifest`);
  }
});
