/* The directory card in a page opening (pagehead `side: "directory"`, the University
   Square hero): the card is the page's own directory begun in the band — its title and
   its first group's places, read from the directory block at render time. It is never
   a copy stored on the opening, so it cannot drift from the directory. The Student
   Activity Center opening carries no card: its first directory group stands in full
   further down the same page, and the opening repeating it was a second, different
   listing of the same rooms (consistency review, 3 December 2026). */
import test from "node:test";
import assert from "node:assert/strict";
import { loadContent } from "../ops/build.mjs";
import { makeContext } from "../src/render/context.mjs";
import { renderPage } from "../src/render/layout.mjs";

const content = loadContent({ edits: {} });
const ctx = () => makeContext({ site: content.site, text: content.text, prototype: false, assets: { css: "/example.css", js: {} } });
const page = (id) => content.pages.find((p) => p.id === id);
const render = (p) => String(renderPage(ctx(), structuredClone(p)));
const panel = (html) => html.match(/<div class="pagehead-side is-directory">([\s\S]*?)<\/ul>/)?.[1] || "";

for (const [id, title, names] of [
  ["pg-university-square", "University Square Directory", ["Office of Student Conduct and Community Standards", "Office of Admissions and Recruitment", "McBurney Disability Resource Center"]],
]) {
  test(`${id}: the opening stores only the ask, never a copy of the entries`, () => {
    const head = page(id).blocks.find((b) => b.type === "pagehead");
    assert.equal(head.side, "directory");
    assert.equal("sideItems" in head, false);
    assert.equal("sideTitle" in head, false);
  });

  test(`${id}: the band's card is the directory's title and its first group's places`, () => {
    const html = render(page(id));
    assert.match(html, /<section class="pagehead band has-side[ "]/);
    const card = panel(html);
    assert.ok(card, "the card renders");
    assert.ok(card.includes(title), "the directory's own title");
    for (const n of names) assert.ok(card.includes(n), n);
    const dir = page(id).blocks.find((b) => b.type === "directory");
    assert.equal(dir.title, title);
    assert.deepEqual(dir.groups[0].items.map((it) => it.name.replaceAll("&", "&amp;")), names);
    for (const it of dir.groups[0].items) if (it.address) assert.ok(card.includes(it.address), it.address);
    assert.ok(!card.includes(dir.groups[1].items[0].name), "the second group stays below, in the directory");
  });
}

test("pg-student-activity-center: the opening carries no directory card, and the directory below is the one listing", () => {
  const head = page("pg-student-activity-center").blocks.find((b) => b.type === "pagehead");
  assert.equal(head.side, undefined);
  const html = render(page("pg-student-activity-center"));
  assert.ok(!html.includes("pagehead-side"), "no card in the opening");
  const dir = page("pg-student-activity-center").blocks.find((b) => b.type === "directory");
  assert.equal(dir.title, "Student Services Tower Directory");
  assert.ok(html.includes("Student Mental Health Hub"), "the Hub stands in the directory itself");
});

test("the card follows the directory: rename a place and the band renames it too", () => {
  const p = page("pg-university-square");
  const dir = p.blocks.find((b) => b.type === "directory");
  dir.groups[0].items[0] = { ...dir.groups[0].items[0], name: "Renamed Example Hub", address: "Room 000, Example Floor" };
  dir.title = "Renamed Example Directory";
  const card = panel(render(p));
  assert.ok(card.includes("Renamed Example Hub"));
  assert.ok(card.includes("Room 000, Example Floor"));
  assert.ok(card.includes("Renamed Example Directory"));
  assert.ok(!card.includes("Office of Student Conduct and Community Standards"));
});

test("the card's links resolve the way the directory's do (Q-1379)", () => {
  const p = page("pg-university-square");
  const dir = p.blocks.find((b) => b.type === "directory");
  dir.groups[0].items[0] = { ...dir.groups[0].items[0], href: "/example-room/" };
  const html = render(p);
  const card = panel(html);
  const cardAnchor = card.match(/<a [^>]*>/)?.[0] || "";
  const dirAnchor = html.slice(html.indexOf('data-block="' + dir.id + '"')).match(/<a [^>]*>/)?.[0] || "";
  assert.ok(cardAnchor.includes("data-pending"), "the card's link is resolved, not raw: " + cardAnchor);
  assert.equal(cardAnchor.match(/href="[^"]*"/)?.[0], dirAnchor.match(/href="[^"]*"/)?.[0], "the card and the directory resolve the same address the same way");
});

test("an opening that asks for a card on a page with no directory renders no card", () => {
  const p = {
    id: "pg-example", path: "/example/", title: "Example",
    blocks: [{ id: "b-example-head", type: "pagehead", title: "Example", side: "directory" }],
  };
  const html = render(p);
  assert.ok(!html.includes("pagehead-side"));
  assert.ok(!html.includes("has-side"));
});
