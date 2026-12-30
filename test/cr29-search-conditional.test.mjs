/* Permanent checks for the search-index and shared-store conditional-write fixes:
   a stored search index is judged against the current roster when it is served, not
   only when it is rebuilt; a rebuild is never made from the roster's kept copy; a
   rebuild's write is conditioned on the store entry read before the build; and the
   alumni and catalogue kept copies are compared against — and replaced only over —
   the shared store entry observed before the upstream read, so one instance's
   memory of its own write never suppresses a write the shared store needs. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { build, ROOT } from "../ops/build.mjs";
import { readFeedRules } from "../ops/connect-feed.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useStore, memoryStore, usePurger, searchIndexGet, searchIndexSet, noteGet } from "../netlify/lib/published.mjs";
import { useAdapter, freshPglite } from "../netlify/lib/db.mjs";
import { searchIndexAnswer, refreshSearchIndex, SEARCH_INDEX_SCHEMA } from "../netlify/lib/search-index.mjs";
import { sharedNow, forgetShared, SHARED_FRESH_MS } from "../netlify/lib/live-content.mjs";

const OUT = path.join(ROOT, "local", "test-build-cr29-search");
const AVERY = { id: "p" + "1".repeat(24), slug: "avery-example", published: true, name: "Avery Example", title: "Program Coordinator", role: "Coordinator", group: "staff", bio: ["A public profile paragraph."], classYear: "Spring 2028" };
const WREN = { id: "p" + "2".repeat(24), slug: "wren-withdrawn", published: true, name: "Wren Withdrawn", title: "Coordinator", role: "Coordinator", group: "staff", bio: ["A withdrawn profile paragraph."], classYear: "Spring 2027" };
const RULES = { ...readFeedRules(ROOT), exports: { team: true, wall: true } };
const baseResources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8"));

let reply, offline, duringResourcesFetch;
const cfg = {
  url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40),
  fetch: async (url, init) => {
    if (offline) throw new Error("offline");
    const action = JSON.parse(init.body).action;
    if (action === "publicResourceExport" && duringResourcesFetch) { const run = duringResourcesFetch; duringResourcesFetch = null; await run(); }
    return { json: async () => structuredClone(reply[action] || { ok: false }) };
  },
};
function resetReply() {
  offline = false; duringResourcesFetch = null;
  reply = {
    publicEvents: { ok: true, schema: 1, events: [], weekly: [] },
    publicTeam: { ok: true, schema: "bss.team/1", people: [structuredClone(AVERY), structuredClone(WREN)] },
    publicResourceExport: { ok: true, schema: 1, resources: baseResources.resources },
    publicWallNotes: { ok: true, schema: "bss.wall/1", notes: [{ id: "w1", text: "A moderated public note." }] },
  };
}
let SERVER;
test.before(async () => {
  resetReply();
  await build({ production: true, connectConfig: cfg, feedRules: RULES, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-03" });
  SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server/server.json"), "utf8"));
  useAdapter(await freshPglite());
});
test.beforeEach(async () => {
  resetReply();
  useContent(SERVER);
  useStore(memoryStore());
  usePurger(async () => {});
  useConnect(cfg);
  forgetShared();
});
test.afterEach(() => { useConnect(null); forgetShared(); });
const quietly = async f => { const old = console.error; console.error = () => {}; try { return await f(); } finally { console.error = old; } };

const entry = (path, title) => ({ path, title, text: `${title} words`, kind: "page" });
const STORED = {
  schema: SEARCH_INDEX_SCHEMA, revision: 1,
  pages: [entry("/about/our-team/", "Our Team"), entry("/about/our-team/avery-example/", "Avery Example"), entry("/about/our-team/wren-withdrawn/", "Wren Withdrawn"), entry("/resources/", "Resources")],
};

test("the served index drops a withdrawn profile against the current roster, with no rebuild", async () => {
  reply.publicTeam.people = [structuredClone(AVERY)]; // Wren is withdrawn in Connect
  await searchIndexSet(structuredClone(STORED));
  const doc = await searchIndexAnswer();
  assert.deepEqual(doc.pages.map(p => p.path), ["/about/our-team/", "/about/our-team/avery-example/", "/resources/"],
    "the withdrawn profile leaves the served index at serve time, not at the next publish");
  assert.equal((await searchIndexGet()).pages.length, 4, "the stored index itself is untouched — the judgement is made per answer");
  reply.publicTeam.people = [structuredClone(AVERY), structuredClone(WREN)];
  forgetShared();
  const restored = await searchIndexAnswer();
  assert.ok(restored.pages.some(p => p.path.includes("wren-withdrawn")), "a profile back in the roster is served again");
});

test("a rebuild is refused while the roster is the kept copy, and lands once Connect answers", async () => {
  await sharedNow(SERVER.render, { kinds: ["team"] }); // a successful read keeps a copy in the store
  await searchIndexSet(structuredClone(STORED));
  offline = true; forgetShared();
  assert.equal(await quietly(() => refreshSearchIndex({ revision: 2 })), false, "no index is rebuilt from the last-good roster");
  assert.deepEqual(await searchIndexGet(), STORED, "the stored index stands untouched by the refused rebuild");
  offline = false;
  reply.publicTeam.people = [structuredClone(AVERY)]; // Wren withdrawn while Connect was down
  forgetShared();
  assert.equal(await refreshSearchIndex({ revision: 3 }), true, "a rebuild from a current roster lands");
  const stored = await searchIndexGet();
  assert.equal(stored.revision, 3);
  assert.ok(!stored.pages.some(p => p.path.includes("wren-withdrawn")), "the rebuilt index has no entry for the withdrawn profile");
  assert.ok(stored.pages.some(p => p.path.includes("avery-example")), "the rebuilt index keeps the roster member's entry");
});

test("a rebuild's write is conditioned on the entry read before the build, not a later one", async () => {
  const inner = memoryStore();
  await inner.set("search-index", { schema: SEARCH_INDEX_SCHEMA, pages: [entry("/old/", "Old")], revision: 5 });
  let landed = false;
  useStore({
    ...inner,
    setEntry: async (key, value, cond) => {
      if (key === "search-index" && !landed) {
        landed = true;
        await inner.set("search-index", { schema: SEARCH_INDEX_SCHEMA, pages: [entry("/fresher/", "Fresher")], revision: 5 });
      }
      return inner.setEntry(key, value, cond);
    },
  });
  assert.equal(await quietly(() => refreshSearchIndex({ revision: 5 })), false,
    "a same-revision index landing during the build refuses the slower build's write");
  assert.deepEqual((await searchIndexGet()).pages.map(p => p.path), ["/fresher/"], "the index that landed during the build still stands");
});

test("a catalogue write refused by a superseding copy still serves the read value", async () => {
  const inner = memoryStore();
  const seen = [];
  useStore({ ...inner, set: async (k, v) => { seen.push(k); await inner.set(k, v); }, setEntry: async (k, v, c) => { seen.push(k); return inner.setEntry(k, v, c); } });
  const t0 = Date.now();
  const first = await sharedNow(SERVER.render, { kinds: ["resources"], now: t0 });
  const key = seen.find(k => k.endsWith("-resources"));
  assert.ok(key, "the first read kept its copy");
  const superseding = { source: cfg.url, at: t0 + 1, value: { resources: [{ id: "r-other", name: "Written during the read" }], sourceUpdatedAt: null } };
  reply.publicResourceExport = { ok: true, schema: 1, resources: [{ id: "r-fresh", name: "Fresh from Connect" }] };
  duringResourcesFetch = async () => { await inner.set(key, superseding); };
  const second = await sharedNow(SERVER.render, { kinds: ["resources"], now: t0 + SHARED_FRESH_MS + 1 });
  assert.equal(second.resources.value.resources[0].name, "Fresh from Connect", "the public result is the read value even when persistence is refused");
  assert.deepEqual((await noteGet(key.replace(/^notes\//, ""))).value.resources, superseding.value.resources,
    "the copy that landed during the read is not overwritten by the older read's persistence");
});

test("alumni history is rewritten when the shared copy no longer matches, whatever this instance remembers", async () => {
  const other = await import("../netlify/lib/alumni-history.mjs?cr29-second-instance");
  const store = memoryStore();
  useStore(store);
  const rec = (revision, name) => ({
    schema: "bss.alumni-history/1", approved: true, revision, asOf: "2026-11-03",
    groups: [{ id: "g1", heading: "Founders", organization: "BSS", people: [{ id: "p1", name, years: "2021-2023", titles: ["Peer Facilitator"] }] }],
  });
  reply.publicAlumniHistory = { ok: true, ...rec("r2", "River Example") };
  const alumniCfg = {
    url: cfg.url, keyId: cfg.keyId, secret: cfg.secret,
    fetch: async (url, init) => ({ json: async () => structuredClone(reply[JSON.parse(init.body).action] || { ok: false }) }),
  };
  useConnect(alumniCfg);
  try {
    await other.alumniNow({ enabled: true });
    assert.equal((await noteGet("public-alumni-history"))?.revision, "r2", "the second instance kept its record");
    await store.set("notes/public-alumni-history", rec("r1", "Earlier Example")); // another writer replaced the shared copy
    other.forgetAlumni();
    const served = await other.alumniNow({ enabled: true });
    assert.equal(served.value.revision, "r2");
    assert.equal((await noteGet("public-alumni-history"))?.revision, "r2",
      "the read rewrites the shared copy it actually found, not the one it remembers writing");
  } finally { useConnect(cfg); }
});
