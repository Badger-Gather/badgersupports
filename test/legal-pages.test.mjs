/* Legal pages (Q-1377): a page holding a legal block shows that document alone — but only
   while the block is live. A legal block that is switched off, or outside its
   startsOn/endsOn window, draws nothing at render (liveBlocks), so it must not strip the
   page's authored blocks at compose time either. */

import test from "node:test";
import assert from "node:assert/strict";
import { siteSnapshot, composeSite } from "../src/render/site.mjs";

const page = (legal) => ({ id: "pg-legal", path: "/legal/", title: "Legal", blocks: [
  { id: "b-head", type: "pagehead", title: "Legal" },
  { id: "b-words", type: "text", body: ["Authored words."] },
  { id: "b-legal", type: "legal", doc: "privacy-policy", fallback: "Stored legal copy.", ...legal },
]});

const snap = (legal) => siteSnapshot({
  floor: { site: { name: "Test" }, pages: [page(legal)], text: {} },
  textRegistry: { text: {} }, textEdits: {}, places: {}, team: { people: [] }, forms: {},
  production: true, prototype: false, media: { items: [] }, routes: [],
  data: { legal: {} }, assets: {}, liveEvents: false, builtPaths: [], hubEvents: [],
});

const blocksOf = (composed) => composed.pages.find((x) => x.id === "pg-legal").blocks.map((b) => b.id);

test("a live legal block stands alone on its page", () => {
  assert.deepEqual(blocksOf(composeSite(snap({}), null, null, null, "2026-12-16")), ["b-head", "b-legal"]);
});

test("a switched-off legal block leaves the page's authored blocks in place (Q-1377)", () => {
  assert.deepEqual(blocksOf(composeSite(snap({ enabled: false }), null, null, null, "2026-12-16")), ["b-head", "b-words", "b-legal"]);
});

test("a legal block outside its window leaves the page's authored blocks in place (Q-1377)", () => {
  assert.deepEqual(blocksOf(composeSite(snap({ endsOn: "2026-12-01" }), null, null, null, "2026-12-16")), ["b-head", "b-words", "b-legal"], "ended before today");
  assert.deepEqual(blocksOf(composeSite(snap({ startsOn: "2027-01-01" }), null, null, null, "2026-12-16")), ["b-head", "b-words", "b-legal"], "starts after today");
  assert.deepEqual(blocksOf(composeSite(snap({ startsOn: "2026-12-01", endsOn: "2026-12-31" }), null, null, null, "2026-12-16")), ["b-head", "b-legal"], "inside its window it stands alone");
});

test("a legal block that can draw neither way leaves the page as authored", () => {
  const s = snap({});
  s.floor.pages[0].blocks[2] = { id: "b-legal", type: "legal", doc: "privacy-policy" };
  assert.deepEqual(blocksOf(composeSite(s, null, null, null, "2026-12-16")), ["b-head", "b-words", "b-legal"]);
});
