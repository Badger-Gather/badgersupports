/* WF89 stream S5 (pages, people, resources, places): items 11–13, 16, 17, 27–30, 44–46,
   53, 69, 73–78, 80, 81 of the Public workflow review of 3 Dec 2026. Render-level checks
   against the shipped content and the blocks' own renderers; the two client-side resource
   behaviours (16, 17) are checked at the point in src/client/resources.js where they are
   decided, because the suites have no browser DOM for that script. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadContent } from "../ops/build.mjs";
import { renderBlock, blockProblems } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { sectionNav } from "../src/render/secnav.mjs";

const c = loadContent({ textEdits: {}, edits: {} });
const ctx = (data) => makeContext({ site: c.site, media: c.media, builtPaths: c.pages.map((p) => p.path), data, text: c.text, today: "2026-12-03", path: "/about/our-team/" });
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const pageJson = (rel) => JSON.parse(read(rel));

test("WF89-11: the SPILL band's folded note shows its label as visible text", () => {
  const out = String(renderBlock({ id: "b-spill", type: "spill", title: "Badger SPILL", body: ["Words."], note: "Call 988.", noteLabel: "Crisis help", primary: { href: "https://badgerspill.org/#spill-form", label: "Submit a SPILL" } }, ctx({})));
  assert.match(out, /<summary><span class="spill-note-label">Crisis help<\/span>/);
  assert.doesNotMatch(out, /sr-only">Crisis help/);
});

test("WF89-12: the shared SAC entrance step carries the entrance photo on all four room records", () => {
  for (const id of ["sac-mhh", "sac-hearing", "sac-multipurpose", "sac-caucus"]) {
    const place = pageJson(`content/places/${id}.json`);
    const step = place.steps.find((s) => s.id === "s-entrance");
    assert.equal(step.photo, "m-room-sac-entrance", id);
  }
});

test("WF89-13: directions as a section of another page still render the access section", () => {
  const place = pageJson("content/places/sac-mhh.json");
  const out = String(renderBlock({ id: "b-dir", type: "directions", place: "sac-mhh", heading: "h2", title: "Find the Hub" }, ctx({ places: { "sac-mhh": place }, events: [], eventsState: null })));
  assert.match(out, /Access Questions/);
  assert.match(out, /mailto:accessibility@badgersupports\.org/);
});

test("WF89-27/28: homepage hero circles open the programme pages; involve doors land on their sections", () => {
  const home = pageJson("content/pages/home.json");
  const hero = home.blocks.find((b) => b.id === "b-home-hero");
  assert.deepEqual(hero.circles.map((x) => x.href), ["/join/peer-support-groups/", "/join/request-a-workshop/", "/join/craft-nights/"]);
  const doors = home.blocks.find((b) => b.id === "b-home-involved");
  assert.equal(doors.items.find((i) => i.id === "inv-volunteer").link.href, "/join/get-involved/", "the volunteering panel the door once opened to is gone in the redesign; the door opens the page itself");
  assert.equal(doors.items.find((i) => i.id === "inv-staff").link.href, "/join/get-involved/", "the hiring panel the door once opened to is gone in the redesign; the door opens the page itself");
});

test("WF89-29: a closed application's door retargets to its own panel with the about label", () => {
  const item = { id: "inv-volunteer", title: "Volunteer", closedLabel: "About Volunteering", form: "volunteer-application", icon: "hand", link: { label: "View Volunteer Application", href: "/forms/volunteer-application/" }, more: { anchor: "volunteering", title: "Volunteers", lists: [] } };
  const out = String(renderBlock({ id: "b-inv", type: "involve", title: "Get Involved", heading: "h1", items: [item] }, ctx({ forms: { "volunteer-application": { state: "closed", closedMessage: "Applications are closed." } } })));
  assert.match(out, /href="#volunteering"|href=#volunteering/);
  assert.match(out, /About Volunteering/);
  assert.match(out, /Applications Closed/);
});

test("WF89-29 compact: a compact list renders no panel, so a closed door keeps its own link and label (Q-1380)", () => {
  const item = { id: "inv-volunteer", title: "Volunteer", closedLabel: "About Volunteering", form: "volunteer-application", icon: "hand", link: { label: "View Volunteer Application", href: "/forms/volunteer-application/" }, more: { anchor: "volunteering", title: "Volunteers", lists: [] } };
  const out = String(renderBlock({ id: "b-inv", type: "involve", title: "Get Involved", compact: true, items: [item] }, ctx({ forms: { "volunteer-application": { state: "closed", closedMessage: "Applications are closed." } } })));
  assert.doesNotMatch(out, /href="#volunteering"|href=#volunteering/, "no link to a panel the compact list never renders");
  assert.match(out, /View Volunteer Application/, "the door's own label stands");
  assert.doesNotMatch(out, /About Volunteering/, "the panel label goes with the panel");
});

test("WF89-30: the SPILL-share primary opens the SPILL form, like the rest of the site", () => {
  const gi = pageJson("content/pages/get-involved.json");
  assert.equal(gi.blocks.find((b) => b.id === "b-gi-spill-share").primary.href, "https://badgerspill.org/#spill-form");
});

const RES = (id, cost) => ({ id, name: `Resource ${id}`, summary: "Words.", categories: ["mental_emotional_health"], primaryCategory: "mental_emotional_health", cost: { code: cost }, location: { campus: "on_campus" }, modality: ["in_person"] });
const resCtx = (list) => ctx({ resources: list, resourcesSample: null, resourcesUpdated: null, resourcesState: null });
const resBlock = { id: "b-res", type: "resources", title: "Resources", source: "x", topics: [{ id: "mental-health", label: "Mental Health", category: "mental_emotional_health" }] };

test("WF89-44: the Cost filter offers every cost value a card can carry", () => {
  const out = String(renderBlock(resBlock, resCtx([RES("a", "free_or_covered"), RES("b", "reduced_cost"), RES("c", "paid"), RES("d", "varies"), RES("e", "free")])));
  for (const v of ["free", "covered", "reduced", "paid", "varies"]) assert.match(out, new RegExp(`data-fgroup="cost" data-fopt="${v}"`), v);
});

test("WF89-45/46: the no-matches block offers Suggest a Resource, and a noscript line states the list is partial", () => {
  const out = String(renderBlock(resBlock, resCtx([RES("a", "free")])));
  const none = out.slice(out.indexOf("res-none"), out.indexOf("res-closing"));
  assert.match(none, /\/forms\/resource-feedback\/\?path=suggest/);
  assert.match(out, /<noscript><p class="res-noscript">Without JavaScript, only the first resources are shown\./);
});

test("WF89-16/17: a failed resource load indexes the cards on the page, and a landed load replaces by id, carrying open details across", () => {
  const src = read("src/client/resources.js");
  assert.match(src, /buildItems\(\); partial = true; apply\(\);/);
  /* Q-1401 superseded WF89-17's merge: the fetched card replaces the standing one,
     so an updated card shows its new content; the open-details state is carried. */
  assert.doesNotMatch(src, /existing\.get\(node\.dataset\.res\)/);
  assert.match(src, /list\.replaceChildren\(\.\.\.\[\.\.\.doc\.body\.children\]\);/);
  assert.match(src, /openIds\.has\(li\.dataset\.res\)/);
  assert.match(src, /summary\.dataset\.resWired/);
});

test("Q-1401: both catalogue reads run under the shared deadline, so the fallback and the retry can run", () => {
  const src = read("src/client/resources.js");
  assert.match(src, /import \{ deadline \} from "\.\/fetch-timeout\.js";/);
  const fetchList = src.slice(src.indexOf("const fetchList"), src.indexOf("const load ="));
  assert.match(fetchList, /signal: limit\.signal/);
  assert.match(fetchList, /finally \{ limit\.clear\(\); \}/);
});

test("WF89-53: an address-only room's stub says Address & Map; a room with steps keeps Directions", () => {
  const base = { published: true, building: "SAC", address: "333 E Campus Mall", photo: null, links: [] };
  const places = {
    hub: { ...base, id: "hub", kind: "hub", name: "Hub" },
    stepped: { ...base, id: "stepped", kind: "room", name: "Stepped", steps: [{ text: "Go in." }] },
    plain: { ...base, id: "plain", kind: "room", name: "Plain", steps: [] },
  };
  const out = String(renderBlock({ id: "b-places", type: "places", title: "Rooms", heading: "h1" }, ctx({ places })));
  assert.match(out, /Plain[\s\S]*?Address &amp; Map|Address &amp; Map/);
  const plainAt = out.indexOf("Plain"), steppedAt = out.indexOf("Stepped");
  assert.ok(out.slice(steppedAt, steppedAt + 800).includes("Directions"));
  assert.ok(!out.slice(plainAt, plainAt + 800).includes(">Directions<"));
});

test("WF89-69: section navigation carries the hook its current-marking script reads", () => {
  const out = String(sectionNav(ctx({}), "On This Page", [{ href: "#x", label: "Route", icon: "pin" }]));
  assert.match(out, /data-secnav/);
  assert.match(read("src/client/secnav.js"), /aria-current", "location"/);
});

test("CR-Q1373: section navigation quotes its interpolated attribute values", () => {
  const out = String(sectionNav(ctx({}), "On This Page", [{ href: "#stop onclick=alert(1)", label: "Route", icon: "pin" }]));
  assert.ok(out.includes('aria-label="On This Page"'), "the multiword label stays one attribute value");
  assert.ok(out.includes('href="#stop onclick=alert(1)"'), "a spaced href stays one quoted attribute value");
  assert.ok(!out.includes("href=#stop"), "the href is never emitted unquoted");
});

const person = (slug, group, extra = {}) => ({ id: slug, slug, name: `Person ${slug}`, group, published: true, bio: ["Bio."], title: "Director", ...extra });
const teamCtx = (people) => ctx({ team: { people }, teamSample: null, teamState: null });

test("WF89-73: the team block links to each rendered group's heading", () => {
  const groups = [{ group: "directors", title: "Staff Directors" }, { group: "staff", title: "General Staff" }];
  const out = String(renderBlock({ id: "b-team", type: "team", title: "Our Team", source: "team", groups }, teamCtx([person("a", "directors"), person("b", "staff")])));
  assert.match(out, /href="#b-team-directors"/);
  assert.match(out, /href="#b-team-staff"/);
});

test("WF89-74: the advisors block has its own empty line and still renders when nobody has published", () => {
  const main = { id: "b-team", type: "team", title: "Our Team", source: "team", groups: [{ group: "directors", title: "Staff Directors" }] };
  const advisors = { id: "b-team-advisors", type: "team", title: "Advisors & Campus Partners", source: "team", groups: [{ group: "advisors" }], card: "title" };
  const shared = teamCtx([]);
  assert.match(String(renderBlock(main, shared)), /Profiles of our directors, staff and volunteers/);
  const out = String(renderBlock(advisors, shared));
  assert.ok(out.length > 0, "the advisors block is not suppressed");
  assert.match(out, /Profiles of our advisors and campus partners will appear here\./);
});

test("WF89-75/76: a profile's back link lands on its group, and a contactless profile offers the organisational contact", () => {
  const out = String(renderBlock({ id: "b-person", type: "person", person: "a" }, teamCtx([person("a", "staff")])));
  assert.match(out, /href="\/about\/our-team\/#b-team-staff"/);
  assert.match(out, /mailto:directors@badgersupports\.org/);
  assert.match(out, /Contact Badger Supports/);
  const withContact = String(renderBlock({ id: "b-person", type: "person", person: "b" }, teamCtx([person("b", "directors", { contact: ["b", "wisc.edu"].join("@") })])));
  assert.doesNotMatch(withContact, /mailto:directors@badgersupports\.org/);
  assert.match(withContact, /href="\/about\/our-team\/#b-team-directors"/);
});

test("WF89-77: a failed SPILL-share copy has a note in the box and the script selects the code", () => {
  const out = String(renderBlock({ id: "b-share", type: "spillshare", title: "Share", body: [], copyCode: "Copy", copied: "Copied", copyFailed: "Copy failed. Select the code and copy it by hand.", primary: { href: "https://badgerspill.org/#spill-form", label: "Submit a SPILL" } }, ctx({})));
  assert.match(out, /share-failed[^>]*>Copy failed\. Select the code and copy it by hand\./);
  assert.match(read("src/client/spillshare.js"), /selectNodeContents\(code\)/);
});

test("WF89-78: the gallery strip is a focusable, labelled scrolling region like the carousel track", () => {
  const out = String(renderBlock({ id: "b-gal", type: "gallery", title: "Photos", photos: [] }, ctx({})));
  assert.equal(out, "", "an empty strip renders nothing");
  const one = String(renderBlock({ id: "b-gal", type: "gallery", photos: ["m-hub-lounge"] }, ctx({})));
  assert.match(one, /class="gallery-track" tabindex="0" role="region" aria-label="[^"]*scroll sideways for more"/);
});

test("WF89-80/81: alumni history opens with a jump list over its sections, and its unavailable state offers Try Again", () => {
  const groups = [
    { heading: "2020–2021", organization: "BSS", people: [{ name: "A", years: "2020–2021", titles: [] }] },
    { heading: "2018–2019", organization: "BSN", people: [{ name: "B", years: "2018–2019", titles: [] }] },
  ];
  const out = String(renderBlock({ id: "b-alu", type: "alumni", title: "Alumni", contact: { href: "mailto:directors@badgersupports.org", label: "History Questions" } }, ctx({ alumni: { groups }, alumniState: "ready" })));
  assert.match(out, /href="#b-alu-g0"/);
  assert.match(out, /href="#b-alu-g1"/);
  const down = String(renderBlock({ id: "b-alu", type: "alumni", title: "Alumni", contact: { href: "mailto:directors@badgersupports.org", label: "History Questions" } }, ctx({ alumni: { groups: [] }, alumniState: "unavailable" })));
  assert.match(down, /Alumni history could not be loaded/);
  assert.match(down, />Try Again<\/a>/);
});

test("Q-1387: an alumnus's name is an h4, under the group title's h3", () => {
  const groups = [{ heading: "2020–2021", organization: "BSS", people: [{ name: "A", years: "2020–2021", titles: [] }] }];
  const out = String(renderBlock({ id: "b-alu", type: "alumni", title: "Alumni", contact: { href: "mailto:directors@badgersupports.org", label: "History Questions" } }, ctx({ alumni: { groups }, alumniState: "ready" })));
  assert.match(out, /<h4>A<\/h4>/, "the person's name is a subordinate heading");
  assert.doesNotMatch(out, /<h3>A<\/h3>/, "no name stands at the group title's level");
});
test("Q-1388: a profile's back link lands on its group's heading, its block anchor, or the page top", () => {
  const cases = [
    ["directors", "/about/our-team/#b-team-directors"],
    ["associate-directors", "/about/our-team/#b-team-associate-directors"],
    ["staff", "/about/our-team/#b-team-staff"],
    ["volunteers", "/about/our-team/#b-team-volunteers"],
    ["advisors", "/about/our-team/#b-team-advisors"],
    ["general-staff", "/about/our-team/"],
  ];
  for (const [group, href] of cases) {
    const out = String(renderBlock({ id: "b-person", type: "person", person: "a" }, teamCtx([person("a", group)])));
    assert.ok(out.includes(`href="${href}"`), `${group}: the back link goes to ${href}`);
  }
});
test("Q-1394: a SPILL share block without a copy label is a named problem, so no copy button renders nameless", () => {
  const base = { id: "b-share", type: "spillshare", title: "Share", primary: { href: "https://badgerspill.org/#spill-form", label: "Submit a SPILL" } };
  const missing = blockProblems({ id: "p", blocks: [{ ...base }] }).join(" | ");
  for (const f of ["copyCode", "copyPlain", "copyButton"]) assert.match(missing, new RegExp(`needs "${f}"`), missing);
  const full = { ...base, copyCode: "Copy the Code", copyPlain: "Copy the Smaller Code", copyButton: "Copy the Button Code" };
  assert.deepEqual(blockProblems({ id: "p", blocks: [full] }), []);
  const out = String(renderBlock({ ...full, body: [], plainLabel: "Smaller", copied: "Copied" }, ctx({})));
  for (const m of out.match(/<button type="button" class="btn" data-share-copy>([^<]*)<\/button>/g) || []) assert.ok(m.replace(/<[^>]+>/g, "").trim().length > 0, "every copy button has a name: " + m);
});
test("Q-2564: the SPILL share section carries its anchor as its id, falling back to the block id", () => {
  const base = { id: "b-share", type: "spillshare", title: "Share", body: [], copyCode: "Copy", copyPlain: "Copy", copyButton: "Copy", copied: "Copied", primary: { href: "https://badgerspill.org/#spill-form", label: "Submit a SPILL" } };
  const anchored = String(renderBlock({ ...base, anchor: "share-spill" }, ctx({})));
  assert.match(anchored, /<section[^>]*id="share-spill"/, "a link to the configured anchor has a destination");
  const bare = String(renderBlock(base, ctx({})));
  assert.match(bare, /<section[^>]*id="b-share"/, "without an anchor the section id falls back to the block id");
});

test("Q-1422: the section marker picks the section nearest the scroll threshold", () => {
  const src = read("src/client/secnav.js");
  assert.match(src, /let nearest = -Infinity;/, "the marker compares distances, not bar order");
  assert.match(src, /if \(top <= mid && top > nearest\) \{ nearest = top; current = a; \}/, "the greatest top still over the line wins");
});

test("Q-1422: accessibility Reset restores the system theme", () => {
  const src = read("src/client/accessibility.js");
  assert.match(src, /const DEFAULTS = \{ text: 100, theme: "system",/, "the defaults follow the system, as the file's header promises");
});
