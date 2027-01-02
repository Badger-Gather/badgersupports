/* PUB-04 regressions (adversarial review, 1 Jan 2027):
   (a) a detail-only search match must not be lost when slim candidates exist —
       a search is not settled until every group has been fetched;
   (b) chunk reads are keyed to the index generation they were fetched under,
       and a visibility-return re-ask advances the generation when the index
       has changed, so stale-generation groups are never presented as current. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-resources-pub04");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const client = fs.readFileSync(path.join(ROOT, "src/client/resources.js"), "utf8");

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

/* The real-data shape the bug needs: a word carried by one card's slim entry
   (so slim candidates exist) and by another card's full card text only, where
   that second card's groups are outside the candidate groups. */
test("the catalogue really holds a detail-only match beside a slim candidate (PUB-04a fixture)", () => {
  const index = JSON.parse(read("resources/resources-data.json"));
  const wordsOf = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
  const cardText = new Map();
  for (const g of index.groups) {
    const chunk = JSON.parse(read(path.join("resources", g.file)));
    for (const c of chunk.cards) {
      const id = c.match(/data-res="([^"]+)"/)?.[1];
      if (id) cardText.set(id, c.replace(/<[^>]+>/g, " "));
    }
  }
  const slimHay = new Map(index.entries.map((e) => [e.id, new Set(wordsOf(e.hay))]));
  let found = null;
  for (const e of index.entries) {
    for (const w of new Set(wordsOf(cardText.get(e.id)))) {
      if (w.length <= 4 || slimHay.get(e.id).has(w)) continue;
      const candidates = index.entries.filter((x) => slimHay.get(x.id).has(w));
      if (!candidates.length) continue;
      const candGroups = new Set(candidates.flatMap((x) => x.g));
      if (e.g.some((g) => !candGroups.has(g))) { found = { word: w, id: e.id }; break; }
    }
    if (found) break;
  }
  assert.ok(found, "a detail-only word with slim candidates elsewhere exists in the catalogue, so the completion step is load-bearing");
});

test("a search fetches the remaining groups and presents again before settling (PUB-04a)", () => {
  const at = client.indexOf("await present();");
  assert.ok(at >= 0, "load presents the fetched groups");
  const seg = client.slice(at, at + 1600);
  assert.match(seg, /qNow\.length && index\.groups\.some\(\(g\) => !held\(g\.id\)\)/, "with a search standing and groups unfetched, load does not settle");
  assert.match(seg, /index\.groups\.filter\(\(g\) => !held\(g\.id\)\)\.map\(\(g\) => fetchGroup\(g\.id\)\)/, "every remaining group is fetched, not only slim candidates");
  assert.ok(seg.indexOf("fetchGroup(g.id)") < seg.lastIndexOf("await present();"), "the list is presented again after the remaining groups land");
});

test("groups are keyed to the index generation they were fetched under (PUB-04b)", () => {
  assert.match(client, /const held = \(gid\) => groupDocs\.has\(gid\) && groupGen\.get\(gid\) === indexGen/, "held means held under the current generation");
  assert.match(client, /if \(gen !== indexGen\) return;/, "a fetch begun under an older generation never lands as current");
  assert.match(client, /groupGen\.set\(gid, gen\)/, "each fetched group records its generation");
  for (const use of [/neededGroups\(\)\.filter\(\(g\) => !held\(g\)\)/, /e\.g\.find\(\(g\) => held\(g\)\)/, /neededGroups\(\)\.some\(\(g\) => !held\(g\)\)/]) {
    assert.match(client, use, `the generation-aware held() governs: ${use}`);
  }
});

test("returning to the tab re-asks the index and advances the generation on change (PUB-04b)", () => {
  const at = client.indexOf('addEventListener("visibilitychange"');
  assert.ok(at >= 0, "a visibility-return arm exists");
  const seg = client.slice(at, at + 1400);
  assert.match(seg, /visibilityState !== "visible"/, "the re-ask runs on return to visibility");
  assert.match(seg, /print === indexPrint\) return;/, "an unchanged index changes nothing");
  assert.match(seg, /indexGen\+\+;/, "a changed index advances the generation");
  assert.match(seg, /groupDocs\.clear\(\)/, "held groups from the old generation are dropped");
  assert.match(seg, /poke\(\);/, "the needed groups are fetched again under the new index");
});
