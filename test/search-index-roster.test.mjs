/* Q-1504 (Deep Scan DS-04): a publish-time search-index rebuild drops the person-page entry
   of anyone who is not in the current published roster, so a withdrawn person's name and
   biography leave the saved index at the next rebuild instead of being served from it
   indefinitely. The exclusion is a property of the rebuild itself
   (netlify/lib/search-index.mjs), independent of which roster source composed the site. */

import test from "node:test";
import assert from "node:assert/strict";
import { dropWithdrawnProfiles } from "../netlify/lib/search-index.mjs";

const entry = (path, title = "T", text = "words") => ({ path, title, text, kind: "page" });
const person = (slug, extra = {}) => ({ id: `id-${slug}`, slug, published: true, name: slug, group: "staff", bio: ["bio"], ...extra });
const PAGES = [
  entry("/about/our-team/", "Our Team"),
  entry("/about/our-team/avery-example/", "Avery Example", "Avery Example bio words"),
  entry("/about/our-team/withdrawn-person/", "Withdrawn Person", "Withdrawn Person bio words"),
  entry("/resources/", "Resources"),
];

test("a rebuild keeps roster members and ordinary pages, and drops withdrawn profiles (DS-04)", () => {
  const team = { schema: "bss.team-fixture/1", people: [person("avery-example")] };
  const out = dropWithdrawnProfiles(PAGES, team);
  assert.deepEqual(out.map((p) => p.path), ["/about/our-team/", "/about/our-team/avery-example/", "/resources/"]);
});

test("a profile its owner unpublished is not in the published roster, so its entry is dropped", () => {
  const team = { schema: "bss.team-fixture/1", people: [person("avery-example"), person("withdrawn-person", { published: false })] };
  const out = dropWithdrawnProfiles(PAGES, team);
  assert.ok(!out.some((p) => p.path.includes("withdrawn-person")));
});

test("an empty roster drops every person-page entry but keeps the team page itself", () => {
  const out = dropWithdrawnProfiles(PAGES, { schema: "bss.team-fixture/1", people: [] });
  assert.deepEqual(out.map((p) => p.path), ["/about/our-team/", "/resources/"]);
});

test("with no roster to judge against, the rebuild leaves the index unchanged", () => {
  assert.deepEqual(dropWithdrawnProfiles(PAGES, null), PAGES);
  assert.deepEqual(dropWithdrawnProfiles(PAGES, undefined), PAGES);
});
