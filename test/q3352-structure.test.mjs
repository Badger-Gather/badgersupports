/* Q-3352: heading ids in the retirement check, the one-notice rule on restore, and
   query/fragment preserved when a menu link follows a moved page. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyChange, emptyStructure, layStructure, addMadeSections } from "../src/shared/structure.mjs";

const page = (blocks, extra = {}) => ({ id: "pg-x", path: "/x/", title: "X", blocks, ...extra });
const ctxFor = (pages, links = []) => ({
  pages, authored: new Set(["pg-x"]), menu: [], offMenu: [],
  site: { name: "Site", description: "d", built: "Site" },
  redirected: () => false, links, places: {}, media: null, hubEvents: [],
});
const compose = (doc, pages, site = { nav: [] }) => {
  const ps = structuredClone(pages);
  addMadeSections(doc, ps);
  return layStructure(doc, { site: structuredClone(site), pages: ps });
};

test("a link to a block's heading id blocks retirement", () => {
  const blocks = [{ id: "b-x-head", type: "pagehead", title: "X" }, { id: "b-x-text", type: "text", title: "Words", body: ["hi"] }];
  const doc = emptyStructure();
  const { pages } = compose(doc, [page(blocks)]);
  const links = [{ from: { page: "pg-y", block: "b-y-1" }, href: "/x/#b-x-text-h" }];
  assert.throws(
    () => applyChange(doc, { action: "sectionRetire", page: "pg-x", section: "b-x-text" }, ctxFor(pages, links)),
    (e) => e.code === "section.linked",
  );
});

test("restoring a retired notice fails when a replacement of its kind is shown", () => {
  const blocks = [
    { id: "b-x-head", type: "pagehead", title: "X" },
    { id: "b-x-note", type: "announcement", text: "Old notice" },
  ];
  const doc = emptyStructure();
  doc.pages["pg-x"] = { state: "live", sections: { made: { "b-x-note2": { id: "b-x-note2", type: "announcement", text: "New notice" } }, order: null, retired: ["b-x-note"] } };
  const { pages } = compose(doc, [page(blocks)]);
  assert.throws(
    () => applyChange(doc, { action: "sectionBack", page: "pg-x", section: "b-x-note" }, ctxFor(pages)),
    (e) => e.code === "section.notice",
  );
});

test("restoring a retired non-notice section still works", () => {
  const blocks = [{ id: "b-x-head", type: "pagehead", title: "X" }, { id: "b-x-text", type: "text", title: "Words", body: ["hi"] }];
  const doc = emptyStructure();
  doc.pages["pg-x"] = { state: "live", sections: { made: {}, order: null, retired: ["b-x-text"] } };
  const { pages } = compose(doc, [page(blocks)]);
  const out = applyChange(doc, { action: "sectionBack", page: "pg-x", section: "b-x-text" }, ctxFor(pages));
  assert.deepEqual(out.doc.pages["pg-x"].sections.retired, []);
});

test("a menu link to a moved page keeps its query and fragment", () => {
  const doc = emptyStructure();
  doc.pages["pg-x"] = { state: "live", oldPaths: ["/old/"] };
  const site = { nav: [{ id: "nav-x", label: "X", href: "/old/?topic=a#part" }] };
  const { pages } = compose(doc, [page([{ id: "b-x-head", type: "pagehead", title: "X" }])], site);
  assert.equal(pages.length, 1);
  const laid = layStructure(doc, { site: structuredClone(site), pages: [page([{ id: "b-x-head", type: "pagehead", title: "X" }])] });
  assert.equal(laid.pages[0].path, "/x/");
  // layStructure returns the laid menu on site.nav via the passed site object copy; check through a fresh compose:
  const site2 = { nav: [{ id: "nav-x", label: "X", href: "/old/?topic=a#part" }] };
  layStructure(doc, { site: site2, pages: [page([{ id: "b-x-head", type: "pagehead", title: "X" }])] });
  assert.equal(site2.nav[0].href, "/x/?topic=a#part");
});
