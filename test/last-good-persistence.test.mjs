/* Q-1487 — the last-good persistence pattern (PR #14 T14-20–T14-23, T14-27, T14-28, T14-32).
 * A last-good copy may be recorded as persisted only after the store accepts the write;
 * a degraded or partial read never replaces the last complete copy; a held campus list
 * dies with its Chicago date; and a remembered calendar miss dies with Refresh Now.
 * Every case here is fictional and runs against stubbed feeds, a stubbed Connect, and a
 * memory store whose writes can be made to fail. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";

import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { campusEventsNow, forgetCampusEvents } from "../netlify/lib/campus-events.mjs";
import { eventsNow, calendarFile, forgetEvents, forgetEventsEverywhere } from "../netlify/lib/live-events.mjs";
import { legalNow, forgetLegal } from "../netlify/lib/legal.mjs";

const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const uwRows = JSON.parse(fs.readFileSync(new URL("./fixtures/campus-uw.json", import.meta.url), "utf8"));
const unionXml = fs.readFileSync(new URL("./fixtures/campus-union.xml", import.meta.url), "utf8");

/* A memory store whose note writes fail while `fail` is set, counting attempts per key. */
function flakyStore() {
  const inner = memoryStore();
  const attempts = new Map();
  const state = { fail: false };
  const store = {
    kind: "flaky",
    get: (k) => inner.get(k),
    set: async (k, v) => {
      attempts.set(k, (attempts.get(k) || 0) + 1);
      if (state.fail) throw new Error("store down");
      return inner.set(k, v);
    },
  };
  return { store, state, attempts, inner };
}

async function quietly(fn) {
  const was = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = was; }
}

/* --- The permanent pattern guard: no file in this card's set may record persistence
       after a swallowed store failure. The anti-pattern is an awaited noteSet whose
       rejection is swallowed on the same expression that lets the caller continue as
       if the write had landed. --- */
test("guard: no swallowed noteSet failure stands in for a successful write in the last-good files", () => {
  for (const f of ["campus-events.mjs", "live-events.mjs", "legal.mjs"]) {
    const src = fs.readFileSync(new URL(`../netlify/lib/${f}`, import.meta.url), "utf8");
    assert.ok(!/noteSet\([^;]*\.catch\(\(\) => \{\}\)/.test(src), `${f}: a noteSet failure is still swallowed where persistence is recorded`);
  }
});

/* --- T14-27: live-events records the last-good write only after the store accepts it. --- */
test("T14-27: a failed last-good write for the events list is retried on the next read", async () => {
  const { store, state, attempts } = flakyStore();
  useStore(store);
  forgetEvents();
  const reply = { ok: true, schema: 1, events: [], weekly: [] };
  useConnect({ url: "https://connect.test", keyId: "k", secret: "x".repeat(40), fetch: async () => ({ json: async () => reply }) });
  const ev = { source: "connect", built: [], rules: {}, placeNames: {} };
  const t0 = Date.parse("2026-11-11T12:00:00-06:00");
  state.fail = true;
  await eventsNow(ev, t0);
  assert.equal(attempts.get("notes/events-last-good"), 1, "the first write was attempted");
  assert.equal(await noteGet("events-last-good"), null, "and nothing landed");
  state.fail = false;
  await eventsNow(ev, t0 + 6 * 60_000);
  assert.equal(attempts.get("notes/events-last-good"), 2, "the identical next read retries the write instead of trusting the failed one");
  assert.ok(await noteGet("events-last-good"), "the retried write landed");
  useConnect(null); forgetEvents();
});

/* --- T14-32: legal records the kept copy only after the store accepts it. --- */
test("T14-32: a failed kept-copy write for the legal documents is retried on the next read", async () => {
  const { store, state, attempts } = flakyStore();
  useStore(store);
  forgetLegal();
  const good = { id: "privacy-policy", title: "Fictional Privacy Policy", version: 2, words: "Fictional words.", sha256: sha("Fictional words."), publishedAt: "2026-11-09T12:00:00Z" };
  let down = false;
  useConnect({ url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40), fetch: async () => { if (down) throw new TypeError("fictional outage"); return { json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [good] }) }; } });
  const t0 = Date.parse("2026-11-11T12:00:00-06:00");
  state.fail = true;
  assert.equal((await legalNow({ now: t0 }))["privacy-policy"].version, 2);
  assert.equal(attempts.get("notes/public-legal-documents"), 1);
  state.fail = false;
  assert.equal((await legalNow({ now: t0 + 61_000 }))["privacy-policy"].version, 2);
  assert.equal(attempts.get("notes/public-legal-documents"), 2, "the identical next read retries the write");
  down = true; forgetLegal();
  assert.equal((await quietly(() => legalNow({ now: t0 + 122_000 })))["privacy-policy"].version, 2, "the retried write is the fallback when Connect later fails");
  useConnect(null); forgetLegal();
});

/* --- P19-62: concurrent legal reads share the one pending read. --- */
test("P19-62: concurrent legalNow calls share the pending legal-document read", async () => {
  useStore(memoryStore());
  forgetLegal();
  const good = { id: "privacy-policy", title: "Fictional Privacy Policy", version: 2, words: "Fictional words.", sha256: sha("Fictional words."), publishedAt: "2026-11-09T12:00:00Z" };
  let calls = 0, release;
  const gate = new Promise((r) => { release = r; });
  useConnect({ url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40), fetch: async () => { calls++; await gate; return { json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [good] }) }; } });
  const pending = [legalNow(), legalNow(), legalNow()];
  release();
  const results = await Promise.all(pending);
  assert.equal(calls, 1, "three concurrent callers made one Connect read");
  for (const r of results) assert.equal(r["privacy-policy"].version, 2, "every caller settles on the shared answer");
  useConnect(null); forgetLegal();
});

/* --- Campus cases run on a frozen clock so two reads can be identical and a date
       boundary can be crossed without waiting. --- */
const RealDate = Date;
let fakeNow = RealDate.parse("2026-11-11T12:00:00-06:00");
class FakeDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [fakeNow])); }
  static now() { return fakeNow; }
}
function campusGiven({ store, unionDown = false, uwDown = false } = {}) {
  useStore(store);
  forgetCampusEvents();
  useContent({
    campus: { source: "live", interests: { interests: [] }, built: { events: [], updated: null } },
    events: { source: "fixture", built: [] },
  });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("today.wisc.edu")) { if (uwDown) throw new Error("down"); return { ok: true, json: async () => uwRows }; }
    if (u.endsWith("feed_1")) return { ok: true, text: async () => unionXml };
    if (u.includes("union.wisc.edu")) { if (unionDown) throw new Error("down"); return { ok: true, text: async () => unionXml }; }
    throw new Error(`unexpected fetch ${u}`);
  };
}

/* For T14-20 the second read must be byte-identical to the first: the clock that stamps
   the record stays frozen while the clock that ages the hold advances. */
const FROZEN = RealDate.parse("2026-11-11T12:00:00-06:00");
class FrozenDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [FROZEN])); }
  static now() { return fakeNow; }
}

test("T14-20: a failed last-good write for the campus list is retried on the next identical read", async () => {
  globalThis.Date = FrozenDate;
  try {
    fakeNow = RealDate.parse("2026-11-11T12:00:00-06:00");
    const { store, state, attempts } = flakyStore();
    campusGiven({ store });
    state.fail = true;
    const r1 = await campusEventsNow();
    assert.ok(r1.events.length >= 3);
    assert.equal(attempts.get("notes/campus-events-last-good"), 1);
    state.fail = false;
    fakeNow += 6 * 60_000; // past the five-minute hold, same Chicago date, identical list
    await campusEventsNow();
    assert.equal(attempts.get("notes/campus-events-last-good"), 2, "the identical next read retries the write");
    assert.ok((await noteGet("campus-events-last-good"))?.events.length >= 3, "the retried write landed");
  } finally { globalThis.Date = RealDate; }
});

test("T14-21: the held campus list is not reused once the Chicago date has changed", async () => {
  globalThis.Date = FakeDate;
  try {
    fakeNow = RealDate.parse("2026-11-11T23:59:00-06:00");
    const { store } = flakyStore();
    campusGiven({ store });
    const before = await campusEventsNow();
    assert.equal(before.today, "2026-11-11");
    fakeNow += 2 * 60_000; // 00:01 on 12 November in Chicago, inside the five-minute hold
    const after = await campusEventsNow();
    assert.equal(after.today, "2026-11-12", "a promise made before midnight is not reused after it");
  } finally { globalThis.Date = RealDate; }
});

test("T14-23: a one-feed failure does not replace the last good campus list", async () => {
  globalThis.Date = FakeDate;
  try {
    fakeNow = RealDate.parse("2026-11-11T12:00:00-06:00");
    const { store } = flakyStore();
    campusGiven({ store });
    const good = await campusEventsNow();
    const kept = await noteGet("campus-events-last-good");
    assert.ok(kept?.events.length >= 3, "the complete read was kept");
    assert.deepEqual(kept.events, good.events);
    fakeNow += 6 * 60_000;
    forgetCampusEvents();
    campusGiven({ store, unionDown: true });
    const partial = await campusEventsNow();
    assert.ok(partial.events.length >= 1, "the surviving feed still answers");
    assert.deepEqual((await noteGet("campus-events-last-good")).events, kept.events, "the partial list was not saved over the last complete one");
  } finally { globalThis.Date = RealDate; }
});

test("T14-22: a campus read whose Connect half is stale does not replace the last good list", async () => {
  globalThis.Date = FakeDate;
  try {
    fakeNow = RealDate.parse("2026-11-11T12:00:00-06:00");
    const { store } = flakyStore();
    useStore(store);
    forgetCampusEvents(); forgetEvents();
    useContent({
      campus: { source: "live", interests: { interests: [] }, built: { events: [], updated: null } },
      events: { source: "connect", built: [], rules: {}, placeNames: {} },
    });
    const craft = { id: "e1", type: "craft", title: "Example night one", short: "", date: "2026-11-12", endDate: "2026-11-12", start: "17:30", end: "19:30", room: "SAC Caucus Room", full: false };
    let connectDown = false;
    useConnect({ url: "https://connect.test", keyId: "k", secret: "x".repeat(40), fetch: async () => { if (connectDown) throw new Error("offline"); return { json: async () => ({ ok: true, schema: 1, events: [craft], weekly: [] }) }; } });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("today.wisc.edu")) return { ok: true, json: async () => uwRows };
      if (u.endsWith("feed_1")) return { ok: true, text: async () => unionXml };
      return { ok: true, text: async () => unionXml };
    };
    const good = await campusEventsNow();
    assert.ok(good.events.some((e) => e.id.startsWith("uw-")), "the complete read carries feed events");
    assert.ok(good.events.some((e) => e.badger), "and the Connect program");
    const kept = await noteGet("campus-events-last-good");
    // Six minutes on: the feeds answer empty and Connect is down, so the merge is built
    // from the stale Connect copy alone — a degraded record, not a new last good.
    fakeNow += 6 * 60_000;
    forgetCampusEvents();
    connectDown = true;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("today.wisc.edu")) return { ok: true, json: async () => [] };
      return { ok: true, text: async () => "<feed></feed>" };
    };
    const degraded = await quietly(() => campusEventsNow());
    assert.equal(degraded.stale, true, "the degraded read says it is stale");
    assert.deepEqual((await noteGet("campus-events-last-good")).events, kept.events, "the degraded merge was not saved over the last complete one");
    useConnect(null); forgetEvents();
  } finally { globalThis.Date = RealDate; }
});

/* --- T14-28: a remembered calendar miss is dropped when Refresh Now lands. --- */
test("T14-28: Refresh Now clears a remembered calendar miss", async () => {
  const { store } = flakyStore();
  useStore(store);
  forgetEvents();
  const TODAY = new RealDate().toISOString().slice(0, 10);
  const day = (n) => new RealDate(RealDate.parse(`${TODAY}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const craft = (id, title, n) => ({ id, type: "craft", title, short: "", date: day(n), endDate: day(n), start: "17:30", end: "19:30", room: "SAC Caucus Room", full: false });
  let events = [];
  useContent({ site: { origin: "http://site.test" }, events: { source: "connect", built: [], rules: {}, placeNames: {}, places: {}, pages: {} } });
  useConnect({ url: "https://connect.test", keyId: "k", secret: "x".repeat(40), fetch: async () => ({ json: async () => ({ ok: true, schema: 1, events, weekly: [] }) }) });
  const now = RealDate.parse(`${TODAY}T12:00:00Z`);
  /* The miss is remembered by another running copy; Refresh Now is taken by this one.
     Only the shared refresh token can reach the other copy's memory. */
  const other = await import("../netlify/lib/live-events.mjs?other-instance-q1487");
  assert.equal(await other.calendarFile("connect-e1", { today: TODAY, now }), null, "no such event yet: the miss is remembered");
  events = [craft("e1", "Example night one", 1)];
  await forgetEventsEverywhere();
  const file = await other.calendarFile("connect-e1", { today: TODAY, now: now + 1000 });
  assert.ok(file?.text.includes("Example night one"), "the event created after Refresh Now gets its calendar file at once");
  useConnect(null); forgetEvents();
});
