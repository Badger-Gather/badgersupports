/* The Ribbons part of the staff page: the ribbon gallery's whole set, saved as records
   (src/shared/structure.mjs cleanRibbons / ribbonFields / layRibbons) and written back into
   content/pages/ribbons.json at a publish (src/shared/records.mjs). Before this, the inline
   word editor could change a ribbon's words but no setting could add, take away, or reorder
   a ribbon, or choose its artwork. The people here are fictional; the ribbons are the site's. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { ribbonProblems } from "../src/render/blocks/ribbons.mjs";
import { cleanRibbon, cleanRibbons, ribbonFields, layRibbons } from "../src/shared/structure.mjs";
import { applyRecords, writeBackProblems, staleRecords, sameJson, RECORDS_SCHEMA } from "../src/shared/records.mjs";

const read = (file) => JSON.parse(fs.readFileSync(new URL("../" + file, import.meta.url)));
const page = () => read("content/pages/ribbons.json");
const gallery = (p) => p.blocks.find((b) => b.type === "ribbons");
const context = () => makeContext({ site: read("content/site.json"), media: read("media/manifest.json"), text: {}, builtPaths: ["/directions/sac-mhh/", "/join/peer-support-groups/"], data: {} });
const cardNames = (html) => [...html.matchAll(/<span class="ribbon-name">([^<]+)<\/span>/g)].map((m) => m[1].replaceAll("&amp;", "&"));

test("the seed is the set as drawn: 27 ribbons, in the cards' order, words intact", () => {
  const p = page(), b = gallery(p);
  const seed = ribbonFields(b);
  assert.equal(seed.length, 27);
  assert.deepEqual(seed.map((r) => r.title), cardNames(String(renderBlock(b, context()))));
  assert.equal(seed[0].tone, "red");
  assert.equal(seed[0].local, "Substance Abuse & Addiction");
  assert.deepEqual(seed[0].causes, ["Heart disease and stroke", "Substance-use awareness", "HIV/AIDS"]);
  assert.equal(seed.find((r) => r.tone === "green").title, "Green");
  assert.equal(seed.find((r) => r.tone === "jade").note, "This is a campaign-specific design; the illustration here is representative. Follow the reference for its context.");
});

test("a saved seed laid back over the block changes nothing", () => {
  const p = page(), b = gallery(p);
  const laid = layRibbons(b, ribbonFields(b));
  assert.ok(sameJson(laid.meanings, b.meanings), "the meanings stand as they were");
  const names = cardNames(String(renderBlock(laid, context())));
  assert.deepEqual(names, cardNames(String(renderBlock(b, context()))), "the cards draw in the same order");
  assert.equal(String(renderBlock(laid, context())), String(renderBlock(b, context())), "the gallery draws byte for byte as authored, paint IDs included");
  assert.deepEqual(ribbonProblems(laid), []);
});

test("the set's checks refuse what the gallery cannot draw", () => {
  const seed = ribbonFields(gallery(page()));
  assert.throws(() => cleanRibbons([]), /ribbon\.field/);
  assert.throws(() => cleanRibbons([...seed, seed[0]]), /ribbon\.tone/, "one card per colour");
  assert.throws(() => cleanRibbon({ tone: "zebra", title: "Zebra", local: "", causes: ["Stripes"], references: seed[0].references }), /ribbon\.tone/);
  assert.throws(() => cleanRibbon({ tone: "pink", title: "Pink", local: "", causes: [], references: seed[0].references }), /ribbon\.causes/);
  assert.throws(() => cleanRibbon({ tone: "pink", title: "", local: "", causes: ["x"], references: seed[0].references }), /ribbon\.title/);
  assert.throws(() => cleanRibbon({ tone: "pink", title: "Pink", local: "", causes: ["x"], references: [{ label: "Bad", href: "javascript:alert(1)" }] }), /ribbon\.references/);
  assert.throws(() => cleanRibbon({ tone: "pink", title: "Pink", local: "", causes: ["x"], references: seed[0].references, extra: 1 }), /ribbon\.field/);
});

test("a changed set — reordered, renamed, one taken away — is what the gallery draws", () => {
  const p = page(), b = gallery(p);
  const seed = ribbonFields(b);
  const [first, second, ...rest] = seed;
  const changed = [{ ...second, title: "Maroon, Renamed", causes: ["A first cause", "A second cause"], local: "A new local meaning" },
    first, ...rest.filter((r) => r.tone !== "parkinsons")];
  const laid = layRibbons(b, changed);
  assert.deepEqual(ribbonProblems(laid), []);
  const html = String(renderBlock(laid, context()));
  const names = cardNames(html);
  assert.equal(names.length, 26);
  assert.equal(names[0], "Maroon, Renamed");
  assert.equal(names[1], "Red");
  assert.ok(!names.includes("Parkinson\u2019s UK"));
  assert.match(html, /A new local meaning/);
  assert.match(html, /A second cause/);
});

test("the records write-back: the set is stale before, stands after, and nothing else on the page moves", () => {
  const p = page();
  const seed = ribbonFields(gallery(p));
  const changed = [...seed].reverse();
  const bundle = { schema: RECORDS_SCHEMA, version: "3", ribbons: changed };
  const files = { site: {}, mood: {}, hub: {}, places: {}, ribbonPage: p };
  assert.deepEqual(writeBackProblems(files, bundle, { media: new Set(), places: {} }), []);
  assert.deepEqual(staleRecords(files, bundle, { media: new Set(), places: {} }).map((s) => s.kind), ["ribbons"]);
  const out = applyRecords(files, bundle);
  assert.deepEqual(staleRecords(out, bundle, { media: new Set(), places: {} }), [], "nothing is stale after it");
  const before = gallery(p), after = gallery(out.ribbonPage);
  assert.equal(after.items.length, before.items.length);
  assert.equal(after.items[0].text, before.items.at(-1).text, "the set's order is the file's order now");
  const strip = (pg) => { const c = structuredClone(pg); c.blocks = c.blocks.filter((x) => x.type !== "ribbons"); return c; };
  assert.ok(sameJson(strip(out.ribbonPage), strip(p)), "every other block stands as it was");
  assert.equal(p.blocks.find((x) => x.type === "ribbons").items[0].text, "Red \u2014 Substance Abuse & Addiction", "the page given is not changed in place");
});

test("a set that fails its check cannot be written back, and is named", () => {
  const p = page();
  const bad = { schema: RECORDS_SCHEMA, version: "3", ribbons: [{ tone: "zebra", title: "Zebra", local: "", causes: ["Stripes"], references: [] }] };
  const problems = writeBackProblems({ site: {}, mood: {}, hub: {}, places: {}, ribbonPage: p }, bad, { media: new Set(), places: {} });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /the ribbons/);
});
