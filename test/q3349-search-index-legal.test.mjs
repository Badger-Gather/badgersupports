/* Q-3349: a legal page's displayed document text belongs in the search index.
   The words never arrive through pageStrings — the stored copy is structural to
   the edit machinery and the published document lives in the legal store — so
   the index builder reads them the way the block draws them: the published
   document when Connect has published one, the stored copy otherwise. Indexing
   of every other block type is unchanged. */

import test from "node:test";
import assert from "node:assert/strict";
import { searchIndex } from "../src/render/search-index.mjs";

const legalPage = (extra = {}) => ({
  id: "pg-privacy-policy",
  path: "/operations/privacy-policy/",
  title: "Privacy Policy",
  description: "How we handle information.",
  blocks: [
    { id: "b-head", type: "pagehead", title: "Privacy Policy" },
    { id: "b-legal", type: "legal", doc: "privacy-policy", fallback: "## Who we are\n\nThe stored copy names the zebrafish rule.", ...extra },
  ],
});
const content = (pages, legal) => ({ pages, places: {}, team: undefined, resources: { resources: [] }, site: { name: "Badger Supports" }, ...(legal === undefined ? {} : { legal }) });
const entryFor = (out, path) => out.find((e) => e.path === path && e.kind === "page");

test("Q-3349: the stored copy's words are indexed when nothing is published", () => {
  const out = searchIndex(content([legalPage()]), { today: "2026-12-27" });
  const e = entryFor(out, "/operations/privacy-policy/");
  assert.ok(e, "the legal page has an entry");
  assert.ok(e.text.includes("The stored copy names the zebrafish rule."), "the displayed document text is in the entry");
  assert.ok(!e.text.includes("##"), "heading markers are not indexed as words");
});

test("Q-3349: the published document's words are indexed in place of the stored copy", () => {
  const legal = { "privacy-policy": { id: "privacy-policy", version: 3, publishedAt: "2026-12-01", words: "## Who we are\n\nThe published text names the quokka rule." } };
  const out = searchIndex(content([legalPage()], legal), { today: "2026-12-27" });
  const e = entryFor(out, "/operations/privacy-policy/");
  assert.ok(e.text.includes("The published text names the quokka rule."), "the published words are in the entry");
  assert.ok(!e.text.includes("zebrafish"), "the stored copy is not indexed beside the published document");
});

test("Q-3349: a published document with blank or missing words still stands in for the stored copy", () => {
  for (const words of ["", "   ", undefined, 42]) {
    const legal = { "privacy-policy": { id: "privacy-policy", version: 4, publishedAt: "2026-12-02", words } };
    const out = searchIndex(content([legalPage()], legal), { today: "2026-12-27" });
    const e = entryFor(out, "/operations/privacy-policy/");
    assert.ok(!e.text.includes("zebrafish"), `with a published document (words: ${JSON.stringify(words)}), the stored copy is not indexed — the page does not display it`);
  }
});

test("Q-3349: a legal block with nothing to draw adds no words", () => {
  const page = legalPage({ fallback: "" });
  const out = searchIndex(content([page], {}), { today: "2026-12-27" });
  const e = entryFor(out, "/operations/privacy-policy/");
  assert.ok(e, "the page itself is still indexed by its own words");
  assert.ok(e.text.includes("Privacy Policy"), "the page's heading is in the entry");
});

test("Q-3349: other block types index exactly as before", () => {
  const page = {
    id: "pg-plain", path: "/plain/", title: "Plain Page", description: "",
    blocks: [{ id: "b-words", type: "words", title: "A Heading", body: "Body words about otters." }],
  };
  const out = searchIndex(content([page]), { today: "2026-12-27" });
  const e = entryFor(out, "/plain/");
  assert.ok(e.text.includes("A Heading") && e.text.includes("Body words about otters."), "a non-legal page's strings are indexed unchanged");
});
