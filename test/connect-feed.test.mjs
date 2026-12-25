/* Connect's public lists as the site's events and resources (ops/connect-feed.mjs), read at build
   time through a fake Connect. Every event here is fictional; the resources are the shipped fixture's. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT, loadContent, unnamedLines } from "../ops/build.mjs";
import { TEAM_PATH, teamProblems } from "../src/render/team.mjs";
import { feedConfig, feedConfigGaps, feedRuleProblems, mapEvents, mapResources, mapTeam, mapWall, readConnectFeed, readFeedRules, roomFor } from "../ops/connect-feed.mjs";
import { BLOCKS } from "../src/render/registry.mjs";
import { rowsBetween, breakState } from "../src/render/events.mjs";
import { makeContext } from "../src/render/context.mjs";

const RULES = { ...readFeedRules(ROOT), exports: { team: false, wall: false } };
const RESOURCES = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8"));
const TEXT = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")).text).map(([k, v]) => [k, v.text]));
const WHO = "who-ticked-it-xq7";

const EVENTS = {
  ok: true, schema: 1, version: "ev-1", tz: "America/Chicago", today: "2026-10-20", until: "2026-12-15", unchanged: false,
  weekly: [
    { id: "w1", title: "Example directorate", weekday: 1, start: "17:00", end: "18:00", room: "", from: null, until: null, skip: [] },
    { id: "w2", title: "Example directorate", weekday: 3, start: "18:00", end: "19:00", room: "SAC Caucus Room", from: null, until: null, skip: [] },
  ],
  events: [
    { id: "e1", type: "craft", title: "Craft night: paint an example", short: "Paint an example", date: "2026-10-21", endDate: "2026-10-21", start: "17:30", end: "19:30", room: "SAC Caucus Room", full: true },
    { id: "e2", type: "openhouse", title: "Dogs on Call at Example Hall", short: "", date: "2026-10-22", endDate: "2026-10-22", start: "12:00", end: "14:00", room: "Example Hall lounge", full: false },
    { id: "e3", type: "hub", title: "Housing Hub drop-in", short: "", date: "2026-10-23", endDate: "2026-10-23", start: "13:00", end: "15:00", room: "Student Mental Health Hub, Student Activity Center 3203", full: false },
    { id: "e4", type: "workshop", title: "Example workshop with no time yet", short: "", date: "2026-10-24", endDate: "2026-10-24", start: "", end: "", room: "", full: false },
  ],
};
const RESOURCE_REPLY = { ok: true, schema: 1, catalogVersion: "cat-1", sourceUpdatedAt: "2026-08-02T04:30:00.000Z", publication: { updatedBy: WHO }, unchanged: false, resources: RESOURCES.resources };

/* Connect's team and Wall exports in the shapes the Exchange items ask for (bss.team/1, bss.wall/1). Every person
   and note is fictional. PRIVATE holds values a member's account has and their public profile must never carry;
   they are planted on a published profile so the build can be shown to drop them. */
const PRIVATE = { phone: "phone-priv-xq7", ssid: "ssid-priv-xq7", email: "private.xq7@example.com", tier: "tier-priv-xq7", roster: "roster-row-xq7", permissions: ["perm-priv-xq7"] };
const TEAM_REPLY = {
  ok: true, schema: "bss.team/1", generatedAt: "2026-10-30T15:00:00Z",
  people: [
    { id: "p111111111111111111111111", slug: "riley-example", published: true, name: "Riley Example", pronouns: "they/them", classYear: "Spring 2027", title: "Director of Outreach", role: "Outreach", group: "directors",
      bio: ["Riley wrote this paragraph about themself."], photo: { url: "https://home.badgersupports.org/p/p111111111111111111111111", alt: "Riley Example smiling", width: 600, height: 600 },
      contact: "riley.example@example.org", ...PRIVATE },
    { id: "p222222222222222222222222", slug: "jordan-sample", published: false, name: "Jordan Sample", title: "Volunteer", role: "Volunteer", group: "volunteers", bio: ["Jordan has not made this public."] },
    { id: "p333333333333333333333333", slug: "casey-test", published: true, name: "Casey Test", title: "Faculty Advisor", role: "Advisor", group: "advisors", bio: ["Casey wrote this one."] },
  ],
};
const WALL_REPLY = {
  ok: true, schema: "bss.wall/1",
  notes: [
    { id: "n1", text: "  A fictional   approved note.  ", approvedAt: "2026-10-29T12:00:00Z", approvedBy: WHO },
    { id: "n2", text: "Another fictional approved note.", approvedAt: "2026-10-29T12:05:00Z" },
    { id: "n3", text: "   ", approvedAt: "2026-10-29T12:06:00Z" },
    { id: "n4", text: "x".repeat(281), approvedAt: "2026-10-29T12:07:00Z" },
    { id: "n2", text: "The same id again.", approvedAt: "2026-10-29T12:08:00Z" },
    { id: "n5", text: "Another fictional approved note.", approvedAt: "2026-10-29T12:09:00Z" },
  ],
};
const EXPORTS_ON = { ...RULES, exports: { team: true, wall: true } };

/* A fake Connect: answers the public actions and records what it was sent. `refuse` names one action it answers
   as Connect answers an action it does not have; so does any action it has no reply for. */
function fakeConnect({ events = EVENTS, resources = RESOURCE_REPLY, team = TEAM_REPLY, wall = WALL_REPLY, fail = null, refuse = null } = {}) {
  const calls = [];
  return {
    calls,
    cfg: {
      url: "https://connect.test", keyId: "test-key", secret: "x".repeat(40),
      fetch: async (url, init) => {
        calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        if (fail === "unreachable") throw new Error("offline");
        const action = JSON.parse(init.body).action;
        const replies = { publicEvents: events, publicResourceExport: resources, publicTeam: team, publicWallNotes: wall };
        return { json: async () => (fail === "refused" || action === refuse || !replies[action] ? { ok: false, error: "Unknown action." } : replies[action]) };
      },
    },
  };
}

const section = (page, id) => {
  const m = page.match(new RegExp(`<section [^>]*data-block="${id}"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(m, `section ${id}`);
  return m[0];
};

test("the rules file names only rooms the site has", () => {
  assert.deepEqual(feedRuleProblems(RULES, loadContent().places), []);
  assert.match(feedRuleProblems({ ...RULES, rooms: [{ place: "nowhere", words: ["x"] }] }, loadContent().places).join(), /"nowhere" is not a room/);
  assert.match(feedRuleProblems({ ...RULES, types: { craft: { program: "knitting" } } }, {}).join(), /program is peer, craft/);
});

test("Connect's room words find the site's room, whole words only, longest phrase first", () => {
  assert.equal(roomFor(RULES, "Student Mental Health Hub, Student Activity Center 3203"), "sac-mhh");
  assert.equal(roomFor(RULES, "S-MHH"), "sac-mhh", "the Hub's short name in Connect names the same room");
  assert.equal(roomFor(RULES, "SMHH"), "sac-mhh");
  assert.equal(roomFor(RULES, "SAC Caucus Room"), "sac-caucus");
  assert.equal(roomFor(RULES, "Tripp Commons"), "memorial-union-tripp");
  assert.equal(roomFor(RULES, "Strippcommons"), null, "part of a word is not the word");
  assert.equal(roomFor(RULES, "Hearing Room"), null, "a room name shared by other buildings needs the building");
  const two = { rooms: [{ place: "a", words: ["hub"] }, { place: "b", words: ["mental health hub"] }] };
  assert.equal(roomFor(two, "The Mental Health Hub"), "b");
});

test("events become rows: program by type, series by title, room by words, and nothing is a sign-up", () => {
  const { events, dropped } = mapEvents(EVENTS, RULES);
  const by = Object.fromEntries(events.dated.map((e) => [e.id, e]));
  assert.deepEqual(Object.keys(by), ["connect-e1", "connect-e2", "connect-e3"]);
  assert.deepEqual(dropped, ["event e4 (2026-10-24): no start time"]);

  assert.equal(by["connect-e1"].program, "craft");
  assert.equal(by["connect-e1"].href, "/join/craft-nights");
  assert.equal(by["connect-e1"].place, "sac-caucus");
  assert.equal(by["connect-e1"].signup, "none", "a full event is full of volunteers, not closed to visitors");
  assert.equal(by["connect-e1"].short, "Paint an example");

  assert.equal(by["connect-e2"].series, "dogs-on-call");
  assert.equal(by["connect-e2"].program, "other");
  assert.equal(by["connect-e2"].href, "/initiatives/dogs-on-call");
  assert.equal(by["connect-e2"].short, "Dogs on Call at Example Hall", "no short title: the title");
  assert.deepEqual(events.rooms[by["connect-e2"].place], { name: "Example Hall lounge", detail: "", href: null }, "words that name no room are shown as written, unlinked");

  assert.equal(by["connect-e3"].series, "housing-hub");
  assert.equal(by["connect-e3"].place, "sac-mhh");

  assert.deepEqual(events.recurring.map((r) => [r.id, r.program, r.title, r.weekday, r.place, r.href]), [
    ["connect-weekly-w1", "peer", "Peer support group", 1, "sac-mhh", "/join/peer-support-groups"],
    ["connect-weekly-w2", "peer", "Peer support group", 3, "sac-caucus", "/join/peer-support-groups"],
  ], "a weekly group with no room meets at the Hub");
  assert.equal(events.fixture, false);
});

/* An event type the rules file does not name falls to Other, or to its series when its title names one. The build names
   each such type, how many events carry it and where they went, so a new type in Connect never hides an event unseen. */
test("item 12: an event type the rules file does not name is named, with its events and where they went", () => {
  const night = (id, type, title = "An example evening") => ({ id, type, title, short: "", date: "2026-10-25", endDate: "2026-10-25", start: "18:00", end: "19:00", room: "", full: false });
  const r = mapEvents({ ...EVENTS, events: [...EVENTS.events, night("e5", "openhouse"), night("e6", "openhouse"), night("e7", "", "Another example")] }, RULES);
  assert.deepEqual(r.unnamed, [
    { type: "(no type)", shown: [{ program: "other", events: ["e7"] }] },
    { type: "hub", shown: [{ program: "other", events: ["e3"] }] },
    { type: "openhouse", shown: [{ program: "other", events: ["e2", "e5", "e6"] }] },
  ]);
  assert.equal(unnamedLines(r.unnamed)[2], 'event type "openhouse" is not named in content/connect-feed.json: 3 events shown as other (e2, e5, e6)', "the line the build prints");
  assert.deepEqual(mapEvents({ ...EVENTS, events: [EVENTS.events[0]] }, RULES).unnamed, [], "a named type is not listed");
  assert.deepEqual(mapEvents({ ...EVENTS, events: [EVENTS.events[3]] }, RULES).unnamed, [], "an event left out is not listed twice");
});

/* Q-1455 (CodeRabbit PR #13, T13-9): an id is reserved only once its row is kept. A first row with no start
   time is left out; a later valid row with the same id is the event, not a duplicate. */
test("an event id is reserved only after its row passes validation (Q-1455 T13-9)", () => {
  const rows = [
    { id: "dup1", type: "craft", title: "First row, no time yet", short: "", date: "2026-10-21", endDate: "2026-10-21", start: "", end: "", room: "", full: false },
    { id: "dup1", type: "craft", title: "Second row, valid", short: "", date: "2026-10-22", endDate: "2026-10-22", start: "17:00", end: "18:00", room: "", full: false },
  ];
  const { events, dropped } = mapEvents({ ...EVENTS, weekly: [], events: rows }, RULES);
  assert.deepEqual(events.dated.map((e) => [e.id, e.title]), [["connect-dup1", "Second row, valid"]]);
  assert.deepEqual(dropped, ["event dup1 (2026-10-21): no start time"]);
});

/* Q-1455 (CodeRabbit PR #13, T13-10): series words must be a list of phrases. A single string (or a list
   holding a non-string) is a rules problem named by feedRuleProblems, and mapping never throws on it. */
test("series words that are not a list of phrases are a rules problem, never a throw (Q-1455 T13-10)", () => {
  const places = loadContent().places;
  for (const words of ["Dog", [42], []]) {
    const bad = { ...RULES, series: [{ id: "dogs-on-call", words }] };
    assert.match(feedRuleProblems(bad, places).join(), /series dogs-on-call: needs words to match/, `words=${JSON.stringify(words)}`);
    assert.doesNotThrow(() => mapEvents({ ...EVENTS, weekly: [], events: [EVENTS.events[0]] }, bad));
  }
});

/* Q-1455 (CodeRabbit PR #13, T13-11): only a type the rules file itself names counts as configured. A type
   that merely exists on Object.prototype (constructor, toString) is unnamed and shown as other. */
test("an event type found only on Object.prototype is not a configured type (Q-1455 T13-11)", () => {
  const night = (id, type) => ({ id, type, title: "An example evening", short: "", date: "2026-10-25", endDate: "2026-10-25", start: "18:00", end: "19:00", room: "", full: false });
  const r = mapEvents({ ...EVENTS, weekly: [], events: [night("p1", "constructor"), night("p2", "toString")] }, RULES);
  assert.deepEqual(r.unnamed, [
    { type: "constructor", shown: [{ program: "other", events: ["p1"] }] },
    { type: "toString", shown: [{ program: "other", events: ["p2"] }] },
  ]);
  assert.deepEqual(r.events.dated.map((e) => e.program), ["other", "other"]);
});

/* The five types the 12 November 2026 publish found unnamed (11 events shown as other) are named in the
   shipped rules: each maps to the Other program, and the two with a page of their own link to it the way
   their series already did. An event of any of the five is no longer reported unnamed. */
test("the types the November publish found unnamed are named in the shipped rules", () => {
  const night = (id, type, title) => ({ id, type, title, short: "", date: "2026-11-20", endDate: "2026-11-20", start: "12:00", end: "13:00", room: "", full: false });
  const r = mapEvents({ ...EVENTS, weekly: [], events: [
    night("n1", "dogsoncall", "Dogs on Call"), night("n2", "navigatinghousing", "Navigating Housing"),
    night("n3", "outreach", "Outreach"), night("n4", "spill", "SPILL"), night("n5", "tabling", "Tabling"),
  ] }, RULES);
  assert.deepEqual(r.unnamed, [], "none of the five is reported unnamed");
  const by = Object.fromEntries(r.events.dated.map((e) => [e.id, e]));
  assert.deepEqual([by["connect-n1"].program, by["connect-n1"].href], ["other", "/initiatives/dogs-on-call"]);
  assert.deepEqual([by["connect-n2"].program, by["connect-n2"].href], ["other", "/initiatives/housing-hub"]);
  assert.deepEqual([by["connect-n3"].program, by["connect-n3"].href ?? null], ["other", null]);
  assert.deepEqual([by["connect-n4"].program, by["connect-n4"].href ?? null], ["other", null]);
  assert.deepEqual([by["connect-n5"].program, by["connect-n5"].href ?? null], ["other", null]);
});

/* Connect's live Craft Night type is `craftnight`; its shipped default is `craft`. Either one is a craft night, so the
   Craft Nights page lists it and its card links there. */
test("an event of either Craft Night type id is a craft night", () => {
  const night = (id, type) => ({ id, type, title: "Example craft night", short: "", date: "2026-11-18", endDate: "2026-11-18", start: "17:30", end: "20:00", room: "SAC Caucus Room", full: false });
  const { events, dropped } = mapEvents({ ...EVENTS, events: [night("n1", "craftnight"), night("n2", "craft")] }, RULES);
  assert.deepEqual(dropped, []);
  assert.deepEqual(events.dated.map((e) => [e.id, e.program, e.href]), [
    ["connect-n1", "craft", "/join/craft-nights"],
    ["connect-n2", "craft", "/join/craft-nights"],
  ]);
});

test("a bad row is left out and named, never guessed", () => {
  const { events, dropped } = mapEvents({ events: [{ id: "a", title: "T", date: "next week", start: "17:00" }, { id: "b", title: "", date: "2026-10-21", start: "17:00" }], weekly: [{ id: "c", weekday: 9, start: "17:00" }] }, RULES);
  assert.deepEqual(events.dated, []);
  assert.deepEqual(events.recurring, []);
  assert.equal(dropped.length, 3);
});

test("an event id that cannot be a calendar file name is left out, never written outside the site", () => {
  const ev = (id) => ({ id, title: "T", date: "2026-10-21", start: "17:00" });
  const { events, dropped } = mapEvents({ events: [ev("x/../../../escape"), ev("1\r\nATTACH:https://example.invalid/x"), ev("a.b"), ev("x".repeat(113)), ev("ok_Id-1")], weekly: [] }, RULES);
  assert.deepEqual(events.dated.map((r) => r.id), ["connect-ok_Id-1"]);
  assert.equal(dropped.length, 4);
  assert.ok(dropped.every((d) => !/[\r\n]/.test(d)), "a dropped id is named without its line breaks");
});

/* DS-27 (Q-1499): a weekly id was interpolated into the calendar file name unchecked, where a dated
   id was already allowlisted — a `../` segment in a weekly id wrote its calendar file outside the
   calendar folder, and far enough outside the output tree altogether. */
test("a weekly id that cannot be a calendar file name is left out, never written outside the calendar folder", async () => {
  const wk = (id) => ({ id, title: "Example directorate", weekday: 1, start: "17:00", end: "18:00", room: "", from: null, until: null, skip: [] });
  const { events, dropped } = mapEvents({ weekly: [wk("../../../../q1499-escape"), wk("a.b"), wk("x".repeat(113)), wk("bad\r\nid"), wk("ok_Id-1")], events: [] }, RULES);
  assert.deepEqual(events.recurring.map((r) => r.id), ["connect-weekly-ok_Id-1"]);
  assert.equal(dropped.length, 4);
  assert.ok(dropped.every((d) => !/[\r\n]/.test(d)), "a dropped weekly id is named without its line breaks");

  const out = path.join(ROOT, "local", "test-build-weekly-traversal");
  await build({ production: true, feedRules: RULES, connectConfig: fakeConnect({ events: { ...EVENTS, weekly: [wk("../../../../q1499-escape"), EVENTS.weekly[0]] } }).cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", log: () => {} });
  assert.equal(fs.existsSync(path.join(ROOT, "local", "q1499-escape.ics")), false, "no calendar file is written outside the output tree");
  const icsFiles = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".ics")).map((e) => path.relative(out, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"));
  assert.ok(icsFiles.length > 0, "the valid weekly group's calendar file is still built");
  assert.ok(icsFiles.every((f) => f.startsWith("calendar/")), `every calendar file stays in the calendar folder: ${icsFiles.join(", ")}`);
});

test("Q-2678: a weekly id whose prefixed identity would exceed the calendar route's 120 characters is left out", () => {
  const wk = (id) => ({ id, title: "Example directorate", weekday: 1, start: "17:00", end: "18:00", room: "", from: null, until: null, skip: [] });
  const { events, dropped } = mapEvents({ weekly: [wk("x".repeat(105)), wk("y".repeat(106)), wk("z".repeat(112))], events: [] }, RULES);
  assert.deepEqual(events.recurring.map((r) => r.id), [`connect-weekly-${"x".repeat(105)}`], "105 characters plus the 15-character prefix fits the route exactly");
  assert.equal(events.recurring[0].id.length, 120);
  assert.equal(dropped.length, 2, "106- and 112-character weekly ids are left out");
});

test("resources keep Connect's list and never who approved it", () => {
  const out = mapResources(RESOURCE_REPLY);
  assert.equal(out.resources.length, RESOURCES.resources.length);
  assert.equal(out.fixture, false);
  assert.doesNotMatch(JSON.stringify(out), new RegExp(WHO));
});

test("resource update dates preserve calendar dates and convert timestamp instants to Chicago days", () => {
  for (const [sourceUpdatedAt, day] of [
    ["2026-08-01", "2026-08-01"],
    ["2024-02-29", "2024-02-29"],
    ["2026-10-25T05:14:10.380Z", "2026-10-25"],
    ["2026-08-02T04:30:00.000Z", "2026-08-01"],
    ["2026-01-15T05:59:00Z", "2026-01-14"],
    ["2026-10-25T00:30:00+02:00", "2026-10-24"],
  ]) {
    const out = mapResources({ ...RESOURCE_REPLY, sourceUpdatedAt });
    assert.equal(out.sourceUpdatedAt, day, sourceUpdatedAt);
    assert.deepEqual(out.resources, RESOURCE_REPLY.resources, "the public resource records stay intact");
  }
});

test("invalid or missing optional resource update dates are omitted without losing resources", () => {
  for (const sourceUpdatedAt of [undefined, null, "", "not a date", "2026-02-30", "2026-13-01", "2026-02-30T12:00:00Z", "2026-10-25T12:00:00", 123, {}]) {
    const out = mapResources({ ...RESOURCE_REPLY, sourceUpdatedAt });
    assert.equal(out.sourceUpdatedAt, null, JSON.stringify(sourceUpdatedAt));
    assert.deepEqual(out.resources, RESOURCE_REPLY.resources);
  }
});

test("reading Connect: signed, and a problem in words when it cannot", async () => {
  const ok = fakeConnect();
  const feed = await readConnectFeed(ok.cfg, RULES);
  assert.equal(feed.problem, undefined);
  assert.deepEqual(ok.calls.map((c) => c.body.action), ["publicEvents", "publicResourceExport"]);
  for (const c of ok.calls) {
    assert.equal(c.url, "https://connect.test/api");
    assert.equal(c.headers["x-public-key-id"], "test-key");
    assert.match(c.headers["x-public-signature"], /^[A-Za-z0-9_-]{43}$/);
  }
  assert.deepEqual(feed.version, { events: "ev-1", resources: "cat-1" });

  assert.match((await readConnectFeed(null, RULES)).problem, /CONNECT_URL/);
  assert.match((await readConnectFeed(fakeConnect({ fail: "unreachable" }).cfg, RULES)).problem, /connect\.unreachable/);
  assert.match((await readConnectFeed(fakeConnect({ fail: "refused" }).cfg, RULES)).problem, /connect\.refused/);
  assert.match((await readConnectFeed(fakeConnect({ events: { ok: true, schema: 2 } }).cfg, RULES)).problem, /schema 1/);

  assert.match((await readConnectFeed(null, RULES, { CONNECT_URL: "https://connect.test", PUBLIC_SITE_SERVICE_KEY_ID: "k" })).problem, /\(PUBLIC_SITE_SERVICE_SECRET is missing/);
  assert.deepEqual(feedConfigGaps({}), ["CONNECT_URL is missing", "PUBLIC_SITE_SERVICE_KEY_ID is missing", "PUBLIC_SITE_SERVICE_SECRET is missing (on the laptop the publish file passes it as PUBLISH_SERVICE_SECRET)"]);
  assert.deepEqual(feedConfigGaps({ CONNECT_URL: "https://connect.test/a", PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "short" }), ["CONNECT_URL is not an address such as https://connect.example.org", "PUBLIC_SITE_SERVICE_SECRET is shorter than 32 characters (on the laptop the publish file passes it as PUBLISH_SERVICE_SECRET)"]);
  assert.deepEqual(feedConfigGaps({ PUBLIC_SITE_SERVICE_SECRET: "y".repeat(32), PUBLISH_SERVICE_SECRET: "short" }).slice(-1), ["PUBLIC_SITE_SERVICE_SECRET is shorter than 32 characters"]);
  assert.doesNotMatch(feedConfigGaps({ PUBLIC_SITE_SERVICE_SECRET: "short-secret-value" }).join(" "), /short-secret-value/);
  assert.deepEqual(feedConfigGaps({ CONNECT_URL: "https://connect.test/", PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "y".repeat(32) }), []);
  assert.equal(feedConfig({}), null);
  // Netlify's short stand-in for a secret loses to the key the publish file passes under its own name.
  const laptop = { CONNECT_URL: "https://connect.test", PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "stand-in" };
  assert.equal(feedConfig(laptop), null);
  assert.equal(feedConfig({ ...laptop, PUBLISH_SERVICE_SECRET: "p".repeat(64) }).secret, "p".repeat(64));
  assert.deepEqual(feedConfigGaps({ ...laptop, PUBLISH_SERVICE_SECRET: "p".repeat(64) }), []);
  assert.equal(feedConfig({ CONNECT_URL: "https://connect.test", PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "short" }), null);
  assert.equal(feedConfig({ CONNECT_URL: "https://connect.test/", PUBLIC_SITE_SERVICE_KEY_ID: "k", PUBLIC_SITE_SERVICE_SECRET: "y".repeat(32) }).url, "https://connect.test");
});

test("Connect's recent events fill a page's Recent list; a Connect that sends none leaves it hidden", () => {
  const night = (id, date, title) => ({ id, type: "craft", title, short: "", date, endDate: date, start: "17:30", end: "19:30", room: "SAC Caucus Room", full: false });
  const recent = [night("r1", "2026-10-14", "Craft night: an example that happened"), night("r2", "2026-10-20", "Craft night: dated today"), { ...EVENTS.events[0] }];
  const { events, dropped } = mapEvents({ ...EVENTS, recent }, RULES);
  assert.deepEqual(events.dated.map((e) => e.id), ["connect-e1", "connect-e2", "connect-e3", "connect-r1"]);
  assert.ok(dropped.includes("event r2 (2026-10-20): listed as recent but not before today"));
  assert.ok(dropped.includes("event e1 (2026-10-21): listed twice"));

  const block = { id: "b-cn-recent", type: "events", title: "Recent Craft Nights", source: "events", program: "craft", show: "recent", recent: 4 };
  const render = (src) => String(BLOCKS.events.render(block, makeContext({ site: {}, media: { items: [] }, data: { events: { ...src, places: {} } }, text: TEXT, today: "2026-10-20" })));
  const shown = render(events);
  assert.match(shown, /an example that happened/);
  assert.match(shown, /class="evcard is-recent"/);
  assert.doesNotMatch(shown, /evcard-cal|paint an example/i, "a night that happened has no calendar button, and nothing to come is listed");
  assert.equal(render(mapEvents(EVENTS, RULES).events), '<section data-block="b-cn-recent" hidden></section>');
});

test("a room Connect saves as S-MHH is the Student Mental Health Hub here", () => {
  const reply = {
    ...EVENTS,
    weekly: [{ id: "w9", title: "Example directorate", weekday: 2, start: "17:00", end: "18:00", room: "S-MHH", from: null, until: null, skip: [] }],
    events: [{ id: "e9", type: "hub", title: "Hub drop-in with the short room name", short: "", date: "2026-10-21", endDate: "2026-10-21", start: "13:00", end: "15:00", room: "S-MHH", full: false }],
  };
  const { events } = mapEvents(reply, RULES);
  assert.equal(events.dated[0].place, "sac-mhh");
  assert.equal(events.recurring[0].place, "sac-mhh");
  assert.deepEqual(Object.keys(events.rooms), [], "the short name never becomes a room of its own");
});

test("a timetable row with no sign-up and nowhere to drop in shows a blank sign-up cell", () => {
  const events = {
    recurring: [], dated: [
      { id: "x1", program: "other", title: "Example open house", date: "2026-10-21", start: "13:00", end: "15:00", place: "hall", signup: "none" },
      { id: "x2", program: "peer", title: "Example group at the Hub", date: "2026-10-21", start: "17:00", end: "18:00", place: "hub", signup: "none" },
      { id: "x3", program: "other", title: "Example booked talk", date: "2026-10-21", start: "19:00", end: "20:00", place: "hall", signup: "link" },
    ],
    places: { hall: { name: "Example Hall", detail: "", href: null }, hub: { name: "Student Mental Health Hub", detail: "", href: "/directions/sac-mhh" } },
  };
  const ctx = makeContext({ site: {}, media: { items: [] }, data: { events }, text: TEXT, today: "2026-10-20" });
  const out = String(BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, ctx));
  assert.doesNotMatch(out, /No Sign-Up/, "no row says a sign-up is missing");
  const rowOf = (title) => { const row = out.split("<li").find((r) => r.includes(title)); assert.ok(row, `a timetable row stands for ${title}`); return row; };
  const cellOf = (title) => { const cell = rowOf(title).match(/<span class="ev-sign">([\s\S]*?)<\/span>\s*<\/li>/); assert.ok(cell, `the row for ${title} carries its sign-up cell`); return cell[1]; };
  const bare = (cell) => cell.replace(/<span class="ongoing-tag">[\s\S]*?<\/span>/, "").replace(/<span class="ended-tag">[\s\S]*?<\/span>/, "").trim();
  assert.equal(bare(cellOf("Example open house")), "", "the open house's sign-up cell holds nothing of its own (the state tags are CSS-hidden until they apply)");
  assert.match(cellOf("Example group at the Hub"), />Drop In</, "the Hub row keeps its Drop In button");
  assert.ok(cellOf("Example booked talk").includes(TEXT["schedule.signup.link"]), "a row that needs a sign-up elsewhere still says so");
});

test("a week with nothing on says so", () => {
  const ctx = makeContext({ site: {}, media: { items: [] }, data: { events: { recurring: [], dated: [], places: {} } }, text: TEXT, today: "2026-10-20" });
  const out = String(BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, ctx));
  assert.match(out, /class="week-empty"/);
  assert.ok(out.includes(TEXT["schedule.none"]));
  assert.doesNotMatch(out, /class="days"/);
});

test("a production build with no way to reach Connect builds nothing and leaves the last build alone", async () => {
  const out = path.join(ROOT, "local", "test-build-noconnect");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "keep.txt"), "the last build");
  await assert.rejects(build({ production: true, feedRules: RULES, connectConfig: null, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20" }), /Connect: .*Nothing was built/);
  await assert.rejects(build({ production: true, feedRules: RULES, connectConfig: fakeConnect({ fail: "unreachable" }).cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20" }), /Nothing was built/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "the last build");
});

test("the published site shows Connect's events, each page its own, and no sample people or notes", async () => {
  const out = path.join(ROOT, "local", "test-build-connect");
  const said = [];
  const report = await build({ production: true, feedRules: RULES, connectConfig: fakeConnect().cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", log: (s) => said.push(s) });
  const read = (p) => fs.readFileSync(path.join(out, p), "utf8");
  assert.match(read("resources/index.html"), /<span class="res-updated">Last Updated August 1, 2026<\/span>/,
    "Connect's timestamp renders as its Chicago calendar day in the production resource list");
  assert.deepEqual({ ...report.connect, dropped: report.connect.dropped.length, unnamed: report.connect.unnamed.length }, { unnamed: 2, events: 3, weekly: 2, resources: RESOURCES.resources.length, dropped: 1, version: { events: "ev-1", resources: "cat-1" } });
  assert.ok(said.some((s) => s.includes("left out event e4")), "the build says what it left out");
  assert.ok(said.some((s) => s === 'connect: event type "openhouse" is not named in content/connect-feed.json: 1 event shown as other (e2)'), `item 12: the build names an unnamed type; it said: ${said.filter((s) => s.includes("type")).join(" | ") || "nothing about types"}`);
  assert.deepEqual(report.connect.unnamed?.map((u) => u.type), ["hub", "openhouse"], "item 12: and the report lists them");

  const week = section(read("index.html"), "b-home-week");
  assert.match(week, /Paint an example|Craft night: paint an example/);
  assert.match(week, /Dogs on Call at Example Hall/);
  assert.match(week, /Example Hall lounge/);
  assert.doesNotMatch(week, /href="[^"]*Example Hall/, "an unknown room has no link");
  assert.match(week, /Peer support group/);
  assert.doesNotMatch(week, /make a bracelet/i, "nothing from the hand-typed list");

  const dogs = section(read("initiatives/dogs-on-call/index.html"), "b-dc-hero");
  assert.match(dogs, /Dogs on Call at Example Hall/);
  assert.doesNotMatch(dogs, /Housing Hub|paint an example/i, "the page's own series only");
  const housing = section(read("initiatives/housing-hub/index.html"), "b-hh-hero");
  assert.match(housing, /Housing Hub drop-in/);
  assert.doesNotMatch(housing, /Dogs on Call/);
  assert.match(section(read("join/craft-nights/index.html"), "b-cn-hero"), /Paint an example/);

  for (const p of report.pages) {
    const file = p.path.endsWith(".html") ? p.path.slice(1) : path.join(p.path, "index.html");
    assert.doesNotMatch(read(file), new RegExp(WHO), `${p.path}: who approved the list`);
  }
  assert.ok(!report.pages.some((p) => p.path.startsWith(TEAM_PATH) && p.path !== TEAM_PATH), "no sample person has a page");
  const prototype = loadContent();
  assert.ok(prototype.pages.some((p) => p.path.startsWith(TEAM_PATH) && p.path !== TEAM_PATH), "(the prototype has them, so the check above means something)");

  // With nobody published, the team page says so once per empty block: WF89-74 deliberately
  // gives the advisors block its own empty line (team.noneAdvisors) and keeps the block (and
  // its Advisors heading) on the page, so the pagehead link to its anchor never dangles.
  // This supersedes the earlier one-notice / no-Advisors-heading expectations.
  const team = read(path.join(TEAM_PATH.slice(1), "index.html"));
  assert.equal(team.match(/class="team-none"/g)?.length, 2);
  assert.match(team, /Advisors &amp; Campus Partners<\/h2>/);
  // Profiles are public unless their owner turns them off, so the page never says a person chooses to share one.
  assert.doesNotMatch(team.match(/<p class="team-none">[^<]*<\/p>/)?.[0] ?? "", /choose|opt[- ]in|share theirs/i,
    "the empty team page says profiles are shared by choice");
  assert.match(team, /<p class="team-none">[^<]+<\/p>/, "the empty team page says something");

  // The live site, not a prototype: no notice saying so, and open to search engines.
  assert.doesNotMatch(read("index.html"), /class="proto"|noindex/);
  // Crawler policy (X3, as amended by the exposure fixes, 30 November 2026): robots.txt asks for a From
  // address and points at the page that says so; the general group refuses only the API area and never
  // names the staff sign-in address; the named AI training crawlers are refused everywhere; and the
  // sitemap lists the policy page.
  const robots = read("robots.txt");
  assert.match(robots, /^# Crawlers: please send a working email address in the HTTP From header \(https:\/\/[^)]+\/crawlers\/\)\.$/m);
  assert.doesNotMatch(robots, /\/staff\//, "robots.txt names no staff address");
  const groups = robots.split(/\n\n+/);
  const general = groups.find((g) => /^User-agent: \*$/m.test(g));
  assert.ok(general, "a general crawler group");
  assert.deepEqual(general.match(/^Disallow: .*$/gm), ["Disallow: /api/"], "the general group refuses the API area only");
  const ai = groups.find((g) => /GPTBot/.test(g));
  assert.ok(ai, "a named AI crawlers group");
  for (const bot of ["GPTBot", "ClaudeBot", "CCBot", "Google-Extended", "Applebot-Extended", "Bytespider", "anthropic-ai", "cohere-ai"])
    assert.match(ai, new RegExp(`^User-agent: ${bot}$`, "m"), `${bot} is named`);
  assert.deepEqual(ai.match(/^Disallow: .*$/gm), ["Disallow: /"], "the named AI crawlers are refused everywhere");
  assert.doesNotMatch(ai, /User-agent: (Googlebot|Bingbot|DuckDuckBot)/, "ordinary search engines are not in the refused group");
  assert.match(read("sitemap.xml"), /<loc>[^<]+\/crawlers\/<\/loc>/);
  assert.match(read("crawlers/index.html"), /HTTP From header/);
  // The page speaks for this site only: badgerspill.org asks every crawler to stay off (Exchange SPILL-CRAWLER-CONTACT).
  assert.match(read("crawlers/index.html"), /Crawlers may read this site(?:'|’|&#39;|&#x27;|&apos;)s public pages\./);
});

/* Connect sends each event's endDate (Exchange PUBLIC-EVENTS-RECENT-2026-10-23; run log §6). An event that runs over
   several days shows on each of them, names its dates, and leaves once its last day is over. */
test("an event over several days shows on each day it runs, names its dates, and leaves once it has ended", async () => {
  const weekend = { id: "e5", type: "craft", title: "Craft night: an example weekend", short: "An example weekend", date: "2026-10-23", endDate: "2026-10-25", start: "10:00", end: "16:00", room: "SAC Caucus Room", full: false };
  const { events, dropped } = mapEvents({ ...EVENTS, events: [weekend] }, RULES);
  assert.deepEqual(dropped, []);
  assert.equal(events.dated[0].endDate, "2026-10-25");

  const ctx = (today) => makeContext({ site: {}, media: { items: [] }, data: { events: { ...events, places: {} } }, text: TEXT, today });
  const week = String(BLOCKS.schedule.render({ id: "b-w", type: "schedule", title: "This week", source: "events" }, ctx("2026-10-24")));
  const days = [...week.matchAll(/<li class="day[^"]*" data-date="([\d-]+)">[\s\S]*?<\/ul><\/div><\/li>/g)].filter((m) => /An example weekend|an example weekend/i.test(m[0])).map((m) => m[1]);
  assert.deepEqual(days, ["2026-10-24", "2026-10-25"], "on each day it still runs, from today");
  assert.match(week, /data-ends="2026-10-25T16:00:00-05:00"/, "it ends on its last day");
  const across = String(BLOCKS.schedule.render({ id: "b-w", type: "schedule", title: "This week", source: "events" }, ctx("2026-10-17")));
  assert.equal(across.match(/An example weekend/gi)?.length, 1, "one that starts in the week and ends after it is in the week, not again under Coming Up");

  const cards = (today) => String(BLOCKS.events.render({ id: "b-c", type: "events", title: "Craft", source: "events", program: "craft" }, ctx(today)));
  const during = cards("2026-10-24");
  assert.match(during, /class="evcard"[^>]*data-ends="2026-10-25T16:00:00-05:00"/, "still to come on its second day");
  assert.ok(during.includes(`${TEXT["date.dow.5"]} ${TEXT["date.mon.9"]} 23`) && during.includes(`${TEXT["date.dow.0"]} ${TEXT["date.mon.9"]} 25`), "the card names its first and last day");
  assert.match(during, /today-tag/, "its second day is today");
  assert.doesNotMatch(cards("2026-10-26"), /class="evcard"[^>]*data-ends/, "gone from what is to come the day after it ends");
  assert.match(cards("2026-10-26"), /An example weekend/, "and listed with what has happened");
  assert.doesNotMatch(String(BLOCKS.events.render({ id: "b-c", type: "events", title: "Craft", source: "events", program: "craft", show: "recent" }, ctx("2026-10-25"))), /An example weekend/, "not recent while it still runs");

  // Connect's `recent` list: an event still running is not recent yet.
  const notOver = mapEvents({ ...EVENTS, today: "2026-10-24", events: [], recent: [weekend] }, RULES);
  assert.deepEqual(notOver.dropped, ["event e5 (2026-10-23): listed as recent but not over before today"]);
  // An end before the start, or a month away, is not believed: the event shows on its first day, and the build says so.
  const odd = mapEvents({ ...EVENTS, events: [{ ...weekend, endDate: "2026-10-20" }, { ...weekend, id: "e6", endDate: "2027-01-10" }] }, RULES);
  assert.deepEqual(odd.events.dated.map((e) => e.endDate), [undefined, undefined]);
  assert.equal(odd.dropped.length, 2);
  assert.match(odd.dropped.join(" "), /e5 .*end date 2026-10-20 .*first day only/);

  // The published files: a calendar file that ends on the last day, written while the event still runs.
  const out = path.join(ROOT, "local", "test-build-connect-days");
  await build({ production: true, feedRules: RULES, connectConfig: fakeConnect({ events: { ...EVENTS, today: "2026-10-24", events: [weekend] } }).cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-24", log: () => {} });
  const ics = fs.readFileSync(path.join(out, "calendar", "connect-e5.ics"), "utf8");
  assert.match(ics, /DTSTART:20261023T150000Z/);
  assert.match(ics, /DTEND:20261025T210000Z/);
});

/* Item 19: the team and the Wall from Connect (Exchange PUBLIC-TEAM-PROFILES-2026-10-30,
   PUBLIC-WALL-OF-SUPPORT-2026-10-30). Connect has built neither; these run against the fake above. */

test("a person appears only from their own profile: one marked published, with its public fields only", () => {
  const { team, dropped } = mapTeam(TEAM_REPLY);
  assert.equal(team.fixture, false);
  assert.deepEqual(team.people.map((p) => p.id), ["p111111111111111111111111", "p333333333333333333333333"], "the unpublished profile is not there at all");
  const riley = team.people[0];
  assert.deepEqual(Object.keys(riley).sort(), ["bio", "classYear", "contact", "group", "id", "name", "photo", "pronouns", "published", "role", "slug", "title"]);
  assert.deepEqual(riley.photo, { link: "https://home.badgersupports.org/p/p111111111111111111111111", alt: "Riley Example smiling" });
  assert.deepEqual(dropped, ["profile p111111111111111111111111: ignored email, permissions, phone, roster, ssid, tier", "profile p222222222222222222222222: not marked published"]);
  assert.doesNotMatch(dropped.join(" "), /xq7/, "a dropped field is named by its key, never its value");
  assert.deepEqual(teamProblems(team, { production: true }), [], "what Connect sends passes the site's own checks");

  // Anything short of published: true is not published.
  for (const published of [false, "true", 1, undefined]) assert.equal(mapTeam({ people: [{ ...TEAM_REPLY.people[2], published }] }).team.people.length, 0);
  assert.deepEqual(mapTeam({ people: [{ ...TEAM_REPLY.people[2], photo: { alt: "no address" } }] }).dropped, ["profile p333333333333333333333333: photo has no approved url, so none is shown"]);
  // A slug the site cannot use stops the build rather than publishing a broken page.
  assert.equal(mapTeam({ people: [{ ...TEAM_REPLY.people[2], slug: "Casey Test" }] }).team.people.length, 0, "a malformed row is omitted without breaking the catalogue");
});

test("the Wall carries the words of approved notes and nothing else", () => {
  const { wall, dropped } = mapWall(WALL_REPLY);
  assert.equal(wall.fixture, false);
  assert.deepEqual(wall.notes, ["A fictional approved note.", "Another fictional approved note."]);
  assert.deepEqual(dropped, ["note n3: no text", "note n4: longer than 280 characters", "note n2: listed twice", "note n5: listed twice"]);
  assert.deepEqual(mapWall({ notes: [{ id: "n9", text: "y".repeat(280) }] }).wall.notes.length, 1, "280 characters is allowed");
});

test("the team and the Wall are read only when turned on, and a refusal says which and what to do", async () => {
  assert.deepEqual({ team: RULES.exports.team, wall: RULES.exports.wall }, { team: false, wall: false }, "both stay off until Connect answers them live");
  const off = await readConnectFeed(fakeConnect().cfg, RULES);
  assert.equal(off.team, null);
  assert.equal(off.wall, null);

  const on = fakeConnect();
  const feed = await readConnectFeed(on.cfg, EXPORTS_ON);
  assert.equal(feed.problem, undefined);
  assert.deepEqual(on.calls.map((c) => c.body.action), ["publicEvents", "publicResourceExport", "publicTeam", "publicWallNotes"]);
  for (const c of on.calls) assert.match(c.headers["x-public-signature"], /^[A-Za-z0-9_-]{43}$/);
  assert.equal(feed.team.people.length, 2);
  assert.equal(feed.wall.notes.length, 2);
  assert.ok(feed.dropped.includes("profile p222222222222222222222222: not marked published"));

  const lacks = (await readConnectFeed(fakeConnect({ refuse: "publicTeam" }).cfg, EXPORTS_ON)).problem;
  assert.match(lacks, /\(connect\.refused, publicTeam\)/);
  assert.match(lacks, /set exports\.team to false in content\/connect-feed\.json/);
  assert.match((await readConnectFeed(fakeConnect({ refuse: "publicWallNotes" }).cfg, EXPORTS_ON)).problem, /exports\.wall to false/);
  assert.match((await readConnectFeed(fakeConnect({ team: { ok: true, schema: 1, people: [] } }).cfg, EXPORTS_ON)).problem, /team export .*bss\.team\/1/);
  assert.match((await readConnectFeed(fakeConnect({ wall: { ok: true, schema: "bss.wall/1" } }).cfg, EXPORTS_ON)).problem, /Wall of Support .*bss\.wall\/1/);
  assert.doesNotMatch((await readConnectFeed(fakeConnect({ fail: "refused" }).cfg, EXPORTS_ON)).problem, /exports\./, "a refusal of the events is not blamed on the exports");

  const places = loadContent().places;
  assert.deepEqual(feedRuleProblems({ ...RULES, exports: { team: "yes", wall: true } }, places), ["exports.team: only team and wall, each true or false"]);
  assert.deepEqual(feedRuleProblems({ ...RULES, exports: { staff: true } }, places), ["exports.staff: only team and wall, each true or false"]);
  assert.deepEqual(feedRuleProblems({ ...RULES, exports: [] }, places), ["exports: team and wall, each true or false"]);
});

test("with the exports on, the published site shows each person from their own profile and only approved notes", async () => {
  const out = path.join(ROOT, "local", "test-build-connect-team");
  const said = [];
  const report = await build({ production: true, feedRules: RULES, connectConfig: fakeConnect().cfg, feedRules: EXPORTS_ON, out, serverDir: path.join(out, "_server"), media: false, today: "2026-10-20", log: (s) => said.push(s) });
  const read = (p) => fs.readFileSync(path.join(out, p), "utf8");
  assert.equal(report.connect.team, 2);
  assert.equal(report.connect.wall, 2);
  assert.ok(said.includes("connect: left out profile p222222222222222222222222: not marked published"), "the build says who it left out, by id");

  const people = report.pages.map((p) => p.path).filter((p) => p.startsWith(TEAM_PATH) && p !== TEAM_PATH);
  assert.deepEqual(people, [], "production never bakes current people into immutable routes");
  assert.doesNotMatch(read("about/our-team/index.html"), /Riley Example|Casey Test/);
  const { useContent } = await import("../netlify/lib/content.mjs");
  const { useConnect } = await import("../netlify/lib/connect.mjs");
  const { useStore, memoryStore } = await import("../netlify/lib/published.mjs");
  const { handlePage, useDist } = await import("../netlify/lib/pages.mjs");
  useContent(JSON.parse(read("_server/server.json")));useConnect(fakeConnect().cfg);useStore(memoryStore());useDist(out);
  const page = async p => (await handlePage(new Request("http://site.test" + p), {today:"2026-10-20", now:Date.parse("2026-10-20T12:00:00Z")})).text();
  try {
    const team = await page(TEAM_PATH);
    assert.match(team, /Riley Example/);assert.match(team, /Casey Test/);assert.doesNotMatch(team, /class="team-none"/);
    assert.match(await page("/about/our-team/riley-example/"), /Riley wrote this paragraph about themself\./);
    assert.doesNotMatch(await page("/about/our-team/casey-test/"), /Riley/, "a page carries its own person only");
  } finally {useConnect(null);}
  assert.doesNotMatch(read("_redirects"), /sample-group\/riley-e/, "unexported aliases are not invented");

  const wall = section(read("index.html"), "b-home-wall");
  assert.match(wall, /A fictional approved note\./);
  assert.doesNotMatch(wall, /You are allowed to take up space/, "no sample note");

  // Nothing private, nothing about the unpublished member, and nothing saying who approved a note reaches any
  // file the build wrote, the server's data included. The build's own report, which is never deployed, names a
  // profile it left out by its id; no other file does.
  const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.join(d.parentPath ?? d.path, d.name));
  assert.ok(files.length > 50);
  const never = new RegExp([...Object.values(PRIVATE).flat(), WHO, "Jordan Sample", "jordan-sample", "approvedAt"].map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"));
  for (const f of files) {
    const body = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(body, never, path.relative(out, f));
    if (path.basename(f) !== "report.json") assert.doesNotMatch(body, /\bp222222222222222222222222\b/, path.relative(out, f));
  }
});

/* PSG BREAKS (Q-1506, 16 December 2026): a break set in Connect reaches the timetable as a
   break — the sessions inside it are gone, not cancelled, and the panel names the break
   and the day sessions start again. The dates mirror the winter instance: a Monday group,
   a break from mid-October to 1 November, back on Monday 2 November. */
const BRK_WEEKLY = [{ id: "w7", title: "Example directorate", weekday: 1, start: "17:00", end: "18:00", room: "", from: null, until: null, skip: [],
  breaks: [{ from: "2026-10-19", until: "2026-11-01", label: "Example break" }] }];

test("the feed keeps a group's break with its label", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: BRK_WEEKLY, events: [] }, RULES);
  assert.deepEqual(events.recurring[0].breaks, [{ from: "2026-10-19", until: "2026-11-01", label: "Example break" }]);
});

test("the feed leaves a break that is not a real range behind", () => {
  const bad = [{ ...BRK_WEEKLY[0], breaks: [{ from: "2026-11-02", until: "2026-10-26" }, { from: "soon", until: "2026-10-26" }, "nope", null] }];
  const { events } = mapEvents({ ...EVENTS, weekly: bad, events: [] }, RULES);
  assert.equal(events.recurring[0].breaks, undefined);
  const none = mapEvents({ ...EVENTS, weekly: [{ ...BRK_WEEKLY[0], breaks: undefined }], events: [] }, RULES);
  assert.equal(none.events.recurring[0].breaks, undefined, "a Connect that sends no breaks changes nothing");
});

test("sessions inside a break do not show, and do not show as cancelled", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: BRK_WEEKLY, events: [] }, RULES);
  const rows = rowsBetween({ ...events, places: {} }, "2026-10-12", 35, { includeSkipped: true });
  assert.deepEqual(rows.map((r) => r.date), ["2026-10-12", "2026-11-02", "2026-11-09"],
    "the Mondays inside the break (19 and 26 October) are missing entirely; the first day back is 2 November");
});

test("a break covering its first and last day suppresses the sessions on both", () => {
  const edge = [{ ...BRK_WEEKLY[0], breaks: [{ from: "2026-10-19", until: "2026-10-26", label: "" }] }];
  const { events } = mapEvents({ ...EVENTS, weekly: edge, events: [] }, RULES);
  const rows = rowsBetween({ ...events, places: {} }, "2026-10-19", 21, { includeSkipped: true });
  assert.deepEqual(rows.map((r) => r.date), ["2026-11-02"]);
});

test("during a break the timetable shows the break and the day sessions start again", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: BRK_WEEKLY, events: [] }, RULES);
  const ctx = makeContext({ site: {}, media: { items: [] }, data: { events: { ...events, places: {} } }, text: TEXT, today: "2026-10-20" });
  const out = String(BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, ctx));
  assert.ok(out.includes("Example break"), "the panel names the break in the group's own words");
  assert.ok(out.includes("Monday, November 2"), "and the first session day after it");
  assert.ok(!out.includes(TEXT["schedule.none"]), "the generic empty words are not used");
});

test("Q-2567: breakState searches each entry from the end of its own break, not the latest break's end", () => {
  const src = { recurring: [
    { id: "mon", weekday: 1, breaks: [{ from: "2026-12-07", until: "2026-12-20", label: "Short break" }] },
    { id: "wed", weekday: 3, breaks: [{ from: "2026-11-30", until: "2027-01-10", label: "Long break" }] },
  ] };
  const st = breakState(src, "2026-12-15");
  assert.equal(st.label, "Long break", "the named break is still the earliest-starting one covering today");
  assert.equal(st.back, "2026-12-21", "the Monday entry's first session after its own break (Monday 21 December), not a date after the Wednesday entry's longer break");
});

test("a break with no label uses the site's words, and before the break the week is ordinary", () => {
  const plain = [{ ...BRK_WEEKLY[0], breaks: [{ from: "2026-10-19", until: "2026-11-01" }] }];
  const { events } = mapEvents({ ...EVENTS, weekly: plain, events: [] }, RULES);
  const during = makeContext({ site: {}, media: { items: [] }, data: { events: { ...events, places: {} } }, text: TEXT, today: "2026-10-20" });
  const outD = String(BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, during));
  assert.ok(outD.includes(TEXT["schedule.break"]), "the site's break words stand in for a missing label");
  assert.ok(outD.includes(TEXT["schedule.breakBack"].replace("{{date}}", "Monday, November 2")), "with the return day filled in");
  const before = makeContext({ site: {}, media: { items: [] }, data: { events: { ...events, places: {} } }, text: TEXT, today: "2026-10-12" });
  const outB = String(BLOCKS.schedule.render({ id: "b-x", type: "schedule", title: "This week", source: "events" }, before));
  assert.match(outB, /class="days"/, "the week before the break lists its sessions");
  assert.ok(!outB.includes(TEXT["schedule.break"]), "and says nothing about a break that has not started");
});

/* THE STANDARD BREAKS (SB-1's second half): Connect's four yearly breaks cross in the same
   list as a group's own, merged at Connect's door — the ranges below are the ones the default
   rules make for Winter Break 2026–27 (16 December to 19 January) and Spring Break 2027
   (20 to 28 March), on a Monday group with no break of its own. The timetable must agree
   with Connect's own screens: the sessions inside either break are gone, and the ones
   either side of them stand. */
const STD_WEEKLY = [{ id: "w9", title: "Example directorate", weekday: 1, start: "17:00", end: "18:00", room: "", from: null, until: null, skip: [],
  breaks: [{ from: "2026-12-16", until: "2027-01-19", label: "Winter Break" }, { from: "2027-03-20", until: "2027-03-28", label: "Spring Break" }] }];

test("the feed keeps the standard ranges with their names, beside a group's own breaks", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: STD_WEEKLY, events: [] }, RULES);
  assert.deepEqual(events.recurring[0].breaks, [
    { from: "2026-12-16", until: "2027-01-19", label: "Winter Break" },
    { from: "2027-03-20", until: "2027-03-28", label: "Spring Break" },
  ]);
});

test("a Monday group shows the week before Winter Break, none of the Mondays inside it, and is back on 25 January", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: STD_WEEKLY, events: [] }, RULES);
  const rows = rowsBetween({ ...events, places: {} }, "2026-12-07", 50, { includeSkipped: true });
  assert.deepEqual(rows.map((r) => r.date), ["2026-12-07", "2026-12-14", "2027-01-25"],
    "21 and 28 December and 4, 11 and 18 January are inside the break; 14 December and 25 January stand");
});

test("during Winter Break the panel names it and gives the first session day after it", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: STD_WEEKLY, events: [] }, RULES);
  const st = breakState({ ...events, places: {} }, "2026-12-24");
  assert.equal(st.label, "Winter Break");
  assert.equal(st.back, "2027-01-25", "the first Monday after 19 January");
});

test("a Monday group shows the week before Spring Break, not the Monday inside it, and is back on 29 March", () => {
  const { events } = mapEvents({ ...EVENTS, weekly: STD_WEEKLY, events: [] }, RULES);
  const rows = rowsBetween({ ...events, places: {} }, "2027-03-08", 22, { includeSkipped: true });
  assert.deepEqual(rows.map((r) => r.date), ["2027-03-08", "2027-03-15", "2027-03-29"],
    "22 March is inside the break (20 to 28 March); 15 and 29 March stand");
  const st = breakState({ ...events, places: {} }, "2027-03-24");
  assert.equal(st.label, "Spring Break");
  assert.equal(st.back, "2027-03-29");
});
