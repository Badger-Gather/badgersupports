import test from "node:test";
import assert from "node:assert/strict";
import { siteSnapshot, composeSite } from "../src/render/site.mjs";
const page = (legal) => ({ id: "pg-legal", path: "/legal/", title: "Legal", blocks: [
  { id: "b-head", type: "pagehead", title: "Legal" },
  { id: "b-words", type: "text", body: ["Authored words."] },
  { id: "b-legal", type: "legal", doc: "privacy-policy", fallback: "Stored legal copy.", ...legal },
]});
const snap = (legal, over = {}) => siteSnapshot({
  floor: { site: { name: "Test" }, pages: [page(legal)], text: {} },
  textRegistry: { text: {} }, textEdits: {}, places: {}, team: { people: [] }, forms: {},
  production: true, prototype: false, media: { items: [] }, routes: [],
  data: { legal: {} }, assets: {}, liveEvents: false, builtPaths: [], hubEvents: [], ...over,
});
const blocksOf = (composed) => composed.pages.find((x) => x.id === "pg-legal").blocks.map((b) => b.id);
test("Q-3350: a dateless composition judges the legal window by the current date, not the build date", () => {
  assert.deepEqual(blocksOf(composeSite(snap({ endsOn: "2000-01-01" }), null, null, null)), ["b-head", "b-words", "b-legal"], "a long-ended block does not strip the page");
  assert.deepEqual(blocksOf(composeSite(snap({}), null, null, null)), ["b-head", "b-legal"], "a live block still stands alone");
});
test("Q-3350: a hidden hub event's address leaves builtPaths", () => {
  const ev = { id: "ev1", title: "Hidden Event", path: "/initiatives/hidden-event/", hidden: true, order: 1 };
  const s = snap({}, { hubEvents: [ev], builtPaths: ["/initiatives/hidden-event/", "/legal/"] });
  const composed = composeSite(s, null, null, { team: { value: { people: [] } } }, "2026-12-16");
  assert.ok(!composed.builtPaths.includes("/initiatives/hidden-event/"), "the hidden event's path is not built");
  assert.ok(composed.builtPaths.includes("/legal/"), "visible paths stay");
  assert.ok(!composed.pages.some((p) => p.path === "/initiatives/hidden-event/"), "and it makes no page");
});
