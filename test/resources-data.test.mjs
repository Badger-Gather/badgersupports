/* Q-1330: the /api/resources answer is held in-process, keyed on the shared catalogue's
   key — now as a slim index plus one chunk per topic group, each chunk's cards riding
   as one joined string, the build files' cards joined the way the client joins them.
   Repeat hits inside the held window skip the compose/render; a catalogue change the
   shared read has picked up re-renders at once, key first. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { readFeedRules } from "../ops/connect-feed.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { sharedNow, forgetShared, SHARED_FRESH_MS } from "../netlify/lib/live-content.mjs";
import { resourcesDataNow, forgetResourcesData } from "../netlify/lib/resources-data.mjs";

const OUT = path.join(ROOT, "local", "test-build-resources-data");
const baseResources = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "fixtures", "resources.json"), "utf8"));
const RULES = { ...readFeedRules(ROOT), exports: { team: true, wall: true } };
let reply;
const cfg = { url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40), fetch: async (url, init) => {
  if (init.method === "GET") return new Response(null, { status: 404 });
  return { json: async () => structuredClone(reply[JSON.parse(init.body).action] || { ok: false }) };
} };
function resetReply() {
  reply = {
    publicEvents: { ok: true, schema: 1, events: [], weekly: [] },
    publicResourceExport: { ok: true, schema: 1, resources: structuredClone(baseResources.resources) },
    publicTeam: { ok: true, schema: "bss.team/1", people: [] },
    publicWallNotes: { ok: true, schema: "bss.wall/1", notes: [] },
  };
}
/* Every card the held answer carries, across its group chunks. */
const allCards = (r) => Object.values(r.groups).join("");
/* Every card the build wrote, across its group files beside the page. */
const builtCards = () => fs.readdirSync(path.join(OUT, "resources", "resources-data"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(OUT, "resources", "resources-data", f), "utf8")).cards.join(""))
  .join("");
let SERVER;
const T0 = 1_800_000_000_000;
test.before(async () => {
  resetReply();
  await build({ production: true, connectConfig: cfg, feedRules: RULES, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-03" });
  SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server/server.json"), "utf8"));
});
test.beforeEach(() => {
  resetReply();
  useContent(SERVER); useStore(memoryStore()); useConnect(cfg);
  forgetShared(); forgetResourcesData();
});
test.afterEach(() => { useConnect(null); forgetShared(); forgetResourcesData(); });

test("the held answer is a slim index plus the build files' group chunks", async () => {
  const r = await resourcesDataNow({ today: "2026-11-03", now: T0 });
  assert.equal(r.schema, "bss.resources-data/2");
  assert.equal(r.stale, false, "Q-3325: a fresh catalogue answer says it is not stale");
  for (const [gid, cards] of Object.entries(r.groups)) assert.equal(typeof cards, "string", `group ${gid}: the cards ride as one joined string`);
  const built = JSON.parse(fs.readFileSync(path.join(OUT, "resources/resources-data.json"), "utf8"));
  assert.equal(built.schema, "bss.resources-data/2");
  assert.ok(!("cards" in built), "the build's index file carries no card markup — the chunks do");
  assert.equal(r.index.total, baseResources.resources.length, "the index counts the whole catalogue");
  assert.deepEqual(r.index.entries.map((e) => e.id).sort(), baseResources.resources.map((x) => x.id).sort(), "the index names every card once");
  const heldIds = [...new Set([...allCards(r).matchAll(/<li class="res-card" data-res="([^"]+)"/g)].map((m) => m[1]))];
  assert.deepEqual(heldIds.sort(), baseResources.resources.map((x) => x.id).sort(), "the chunks between them carry every card");
  assert.equal([...allCards(r)].length, [...builtCards()].length, "the held chunks are the build's chunks");
});

test("a repeat hit inside the window is the held answer, with no re-render", async () => {
  const first = await resourcesDataNow({ today: "2026-11-03", now: T0 });
  reply.publicResourceExport.resources = [{ ...baseResources.resources[0], name: "Changed Inside The Window" }];
  const second = await resourcesDataNow({ today: "2026-11-03", now: T0 + 60_000 });
  assert.equal(second, first, "the same held object answers");
  assert.doesNotMatch(allCards(second), /Changed Inside The Window/);
});

test("past the window the answer is drawn again from the catalogue as it stands", async () => {
  await resourcesDataNow({ today: "2026-11-03", now: T0 });
  reply.publicResourceExport.resources = [{ ...baseResources.resources[0], name: "Changed After The Window" }];
  const later = await resourcesDataNow({ today: "2026-11-03", now: T0 + SHARED_FRESH_MS + 1 });
  assert.match(allCards(later), /Changed After The Window/);
});

test("a changed catalogue key re-renders at once, inside the window", async () => {
  await resourcesDataNow({ today: "2026-11-03", now: T0 });
  reply.publicResourceExport.resources = [{ ...baseResources.resources[0], name: "Changed Under A New Key" }];
  forgetShared(); // the shared read picks the change up; its key moves
  const keyed = await sharedNow(SERVER.render, { now: T0 + 1_000, kinds: ["resources"] });
  assert.ok(keyed?.key);
  const r = await resourcesDataNow({ today: "2026-11-03", now: T0 + 1_000 });
  assert.match(allCards(r), /Changed Under A New Key/, "the key, not the clock, governs the held answer");
});

test("Q-2676: a published revision change re-renders at once, inside the window", async () => {
  const store = memoryStore();
  useStore(store);
  const first = await resourcesDataNow({ today: "2026-11-03", now: T0 });
  await store.set("current", { schema: "bss.revision/1", n: 2, at: "2026-11-03T00:00:00.000Z", by: "test", stamp: 1, edits: {}, structure: null });
  const second = await resourcesDataNow({ today: "2026-11-03", now: T0 + 1_000 });
  assert.notEqual(second, first, "the held answer is not served after the published revision changes");
  assert.equal(second.schema, first.schema);
});

test("the client parses either group payload shape", () => {
  const client = fs.readFileSync(path.join(ROOT, "src", "client", "resources.js"), "utf8");
  assert.match(client, /Array\.isArray\(got\.cards\) \? got\.cards\.join\(""\) : String\(got\.cards \|\| ""\)/, "the joined string and the build file's list both parse");
  assert.match(client, /bss\.resources-group\/1/, "a group chunk is checked for its own schema");
  assert.match(client, /bss\.resources-data\/2/, "the slim index is checked for its own schema");
});

test("Q-3325: a stale upstream catalogue carries its freshness signal in the answer", async () => {
  reply.publicResourceExport = { ok: false };
  const r = await resourcesDataNow({ today: "2026-11-03", now: Date.now() });
  assert.equal(r.stale, true, "the fallback answer is labelled stale, not passed off as fresh");
  assert.equal(allCards(r).length, builtCards().length, "the cards are the built fallback's, unchanged");
  assert.deepEqual([...new Set([...allCards(r).matchAll(/data-res="([^"]+)"/g)].map((m) => m[1]))].sort(), [...new Set([...builtCards().matchAll(/data-res="([^"]+)"/g)].map((m) => m[1]))].sort(), "the same cards, group for group");
});
