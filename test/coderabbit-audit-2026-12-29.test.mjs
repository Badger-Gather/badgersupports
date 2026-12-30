/* The corrections from the CodeRabbit review adjudication of Public PRs #32 and #33
 * (the audit batches over production 804f841): one deterministic check per corrected
 * finding. Behavioural checks run the module itself wherever it is importable;
 * source-shape checks are labelled as such and used only where no importable harness
 * exists (client scripts, stylesheets, CLI plumbing) — the same standing the repo
 * gives its other source checks. Every check here fails on 804f841 and passes with
 * the corrections. All people, events and data are fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

import { applyChange, emptyStructure, layHubEvents, layStructure, addMadeSections } from "../src/shared/structure.mjs";
import { writeBackProblems, RECORDS_SCHEMA } from "../src/shared/records.mjs";
import { definitionProblems, validateAnswers } from "../src/shared/forms.mjs";

/* ---------- structure: the hub-event findings (PR #33) ---------- */

const EVENT = { schema: "bss.hubevent/1", id: "picnic", path: "/initiatives/picnic/", hidden: false, order: 2, title: "Picnic", description: "", label: "", lead: "", body: [], details: [], photos: [], primary: null, links: [], peopleTitle: "", people: [], highlights: null, programme: null, gallery: [], place: null, directionsTitle: "" };
const structCtx = (over = {}) => ({
  pages: [], authored: new Set(), menu: [], offMenu: [],
  site: { name: "Site", description: "d", built: "Site" },
  redirected: () => false, links: [], places: {}, media: null, hubEvents: [],
  ...over,
});

test("PR #33: a hidden event whose saved record fails its check stays hidden over the build's record", () => {
  const seed = [{ ...EVENT, id: "gala-night", path: "/initiatives/gala/", title: "Gala Night", place: "sac-mhh" }];
  const saved = { "gala-night": { ...seed[0], hidden: true } };
  /* The saved record's place is not published, so the record fails cleaning;
     the build's record stands in — and must not publish what staff hid. */
  const laid = layHubEvents(seed, saved, { media: null, places: {} });
  assert.equal(laid.length, 1);
  assert.equal(laid[0].hidden, true, "the hidden flag is carried onto the build's record");
});

test("PR #33: a build event's address is reserved against a new page, saved or not", () => {
  const doc = emptyStructure();
  const ctx = structCtx({ hubEvents: [{ id: "open-house", path: "/initiatives/open-house/", title: "Open House" }] });
  assert.throws(
    () => applyChange(doc, { action: "add", title: "New Page", path: "/initiatives/open-house/" }, ctx),
    (e) => e.code === "page.path.taken",
  );
});

test("PR #33: a build event's page id is reserved against a new page id", () => {
  const doc = emptyStructure();
  const ctx = structCtx({ hubEvents: [{ id: "gala", path: "/events/gala/", title: "Gala" }] });
  const out = applyChange(doc, { action: "add", title: "Gala", path: "/gala/" }, ctx);
  assert.equal(out.page, "pg-gala-2", "pg-gala belongs to the build event's page");
});

test("PR #33: an event save cannot take an ordinary page's suffix as its id", () => {
  const doc = emptyStructure();
  const ctx = structCtx({ pages: [{ id: "pg-news", path: "/news/", title: "News", blocks: [] }] });
  assert.throws(
    () => applyChange(doc, { action: "event", events: [{ id: "news", title: "News Night", body: [], details: [], photos: [], links: [], gallery: [] }] }, ctx),
    (e) => e.code === "event.unknown",
    "a page pg-news is not an event named news",
  );
});

test("PR #33: a page cannot take back an old address another page now holds", () => {
  const doc = emptyStructure();
  doc.pages["pg-a"] = { state: "live", oldPaths: ["/old/"] };
  const pages = [
    { id: "pg-a", path: "/a/", title: "A", blocks: [{ id: "b-a-1", type: "pagehead", title: "A" }] },
    { id: "pg-b", path: "/old/", title: "B", blocks: [{ id: "b-b-1", type: "pagehead", title: "B" }] },
  ];
  const ctx = structCtx({ pages, authored: new Set(["pg-a", "pg-b"]) });
  assert.throws(
    () => applyChange(doc, { action: "details", page: "pg-a", path: "/old/" }, ctx),
    (e) => e.code === "page.path.taken",
  );
});

test("PR #33: a menu entry a later build added takes its build position, not the end", () => {
  const doc = emptyStructure();
  doc.menu = [{ id: "nav-a" }, { id: "nav-c" }];
  const mk = (id, p, title) => ({ id, path: p, title, blocks: [{ id: `b-${id}-1`, type: "pagehead", title }] });
  const pages = [mk("pg-a", "/a/", "A"), mk("pg-b", "/b/", "B"), mk("pg-c", "/c/", "C")];
  const site = { nav: [{ id: "nav-a", label: "A", href: "/a/" }, { id: "nav-b", label: "B", href: "/b/" }, { id: "nav-c", label: "C", href: "/c/" }] };
  const ps = structuredClone(pages);
  addMadeSections(doc, ps);
  const laidSite = structuredClone(site);
  layStructure(doc, { site: laidSite, pages: ps });
  assert.deepEqual(laidSite.nav.map((n) => n.id), ["nav-a", "nav-b", "nav-c"]);
});

test("PR #33: the records check holds a bundle event to the save's id and address rules", () => {
  const files = { site: {}, mood: null, hub: { schema: "bss.hubevents/1", events: [] }, places: {} };
  const ctx = { media: new Set(), places: {} };
  const badPath = writeBackProblems(files, { schema: RECORDS_SCHEMA, events: { picnic: { ...EVENT, path: "initiatives/picnic" } } }, ctx);
  assert.ok(badPath.some((p) => p.includes('event "picnic"')), `a path no save could produce is named: ${badPath.join("; ")}`);
  const dupe = writeBackProblems(files, { schema: RECORDS_SCHEMA, events: { picnic: EVENT, social: { ...EVENT, id: "social", title: "Social" } } }, ctx);
  assert.ok(dupe.some((p) => p.includes('event "social"') && p.includes("already held")), `two bundle events on one address are named: ${dupe.join("; ")}`);
});

/* ---------- forms (PR #33) ---------- */

const formDef = { schema: "bss.form/1", key: "audit-fixture", version: 1, title: "T", state: "open", sections: [{ id: "s1", title: "S", questions: [
  { id: "pickq", type: "choice", label: "Pick one", required: true, allowOther: true, options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] },
  { id: "why", type: "short", label: "Why", showIf: { question: "pickq", equals: "__other" } },
] }] };

test("PR #33: a condition may name the Other value of a question that allows it", () => {
  const codes = definitionProblems(formDef).map((p) => p.code);
  assert.ok(!codes.includes("condition-option-unknown"), codes.join(","));
});

test("PR #33: an over-limit Other answer is refused as too long, padding and all", () => {
  const { errors, answers } = validateAnswers(formDef, { pickq: "__other", pickq__other: `${" ".repeat(16400)}word` });
  assert.equal(errors.pickq, "too-long");
  assert.notEqual(answers.pickq__other, "word");
});

/* ---------- transit (PR #32) ---------- */

import { buildTransitData } from "../ops/transit.mjs";
import { unzipTextOptional } from "../ops/transit-build.mjs";
import { scheduleIndex } from "../netlify/lib/transit-live.mjs";

const GTFS = {
  stopsTxt: ["stop_id,stop_code,stop_name,stop_lat,stop_lon",
    "a1,0001,Alpha West,43.0700,-89.4100", "a2,0002,Alpha Mid,43.0750,-89.4050",
    "a3,0003,Alpha East,43.0752,-89.4000", "b1,0004,Beta South,43.0600,-89.4050"].join("\n"),
  routesTxt: ["route_id,route_short_name,route_long_name,route_color,route_text_color,route_sort_order",
    "RA,A,Alpha Line,FF0000,FFFFFF,1", "RB,B,Beta Line,00FF00,000000,0"].join("\n"),
  tripsTxt: ["trip_id,route_id,service_id,trip_headsign,direction_id,shape_id",
    "t1,RA,wd,ALPHA EAST,0,shp-a", "t2,RB,wd,BETA SOUTH,1,shp-b"].join("\n"),
  stopTimesTxt: ["trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type",
    "t1,08:00:00,08:00:00,a1,1,0,0", "t1,08:05:00,08:05:00,a2,2,0,0",
    "t2,11:00:00,11:00:00,b1,1,0,0", "t2,11:06:00,11:06:00,a2,2,1,0", "t2,11:11:00,11:11:00,a3,3,1,0"].join("\n"),
  shapesTxt: ["shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence",
    "shp-a,43.0700,-89.4100,1", "shp-a,43.0752,-89.4000,2", "shp-b,43.0600,-89.4050,1", "shp-b,43.0750,-89.4050,2"].join("\n"),
  calendarTxt: ["service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
    "wd,1,1,1,1,1,0,0,20260101,20261231"].join("\n"),
  calendarDatesTxt: ["service_id,date,exception_type"].join("\n"),
  feedInfoTxt: "",
  panels: [],
};

test("PR #32: an explicit route sort order of 0 is honoured, not read as unset", () => {
  const { client } = buildTransitData(GTFS);
  assert.equal(client.routes[0].id, "RB", "the route sorted 0 stands first");
});

test("PR #32: a trip with one boardable departure stands, and its pattern carries the boardable marks", () => {
  const { schedule } = buildTransitData(GTFS);
  const t2 = schedule.trips.find((t) => t.id === "t2");
  assert.ok(t2, "the trip is kept: it departs once, from Beta South");
  assert.deepEqual(schedule.patterns[t2.pattern].boards, "1/0/0");
});

test("PR #32: the live index never lists a departure from a visit where no boarding is available", () => {
  const schedule = {
    feed: { version: "TEST", from: "2026-11-01", to: "2026-12-31" },
    stops: ["100", "200"], routes: [{ id: "80", name: "80", long: "", color: "", textColor: "" }],
    headsigns: ["Memorial Union"],
    patterns: [{ route: "80", dir: 0, headsign: 0, stops: "0/1", offsets: "0/300", seqs: "1/2", boards: "1/0" }],
    services: [{ start: "2026-11-01", end: "2026-12-31", days: [1, 1, 1, 1, 1, 0, 0] }],
    exceptions: {}, trips: [{ id: "T1", pattern: 0, service: 0, start: 28800 }],
  };
  const index = scheduleIndex(schedule);
  assert.equal((index.byStop.get(0) || []).length, 1, "the boardable visit is indexed");
  assert.equal((index.byStop.get(1) || []).length, 0, "the no-boarding visit is not a departure");
});

test("PR #32: a corrupt zip directory is not read as a missing optional file", () => {
  const name = "calendar.txt", data = Buffer.from("service_id,monday\nwd,1\n", "utf8");
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const cdAt = 30 + name.length + data.length;
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(cdAt, 16);
  const zip = Buffer.concat([local, Buffer.from(name), data, cd, Buffer.from(name), eocd]);
  assert.equal(unzipTextOptional(zip, name), data.toString("utf8"), "a sound archive reads");
  const corrupt = Buffer.from(zip); corrupt.writeUInt32LE(0x02014b51, cdAt);
  assert.throws(() => unzipTextOptional(corrupt, name), /corrupt/, "corruption is named, not read as absence");
});

/* ---------- team photo cache (PR #32) ---------- */

import { usePhotoStore, memoryPhotoStore, cachedPhoto, cachePhoto, dropCachedPhoto, photoRemovedAt, forgetPhotoCache } from "../netlify/lib/team-photo-cache.mjs";

const PHOTO_ID = `p${"a".repeat(24)}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=", "base64");
const quiet = () => { const old = console.error; console.error = () => {}; return () => { console.error = old; }; };

test("PR #32: a removal marker's time never moves backwards", async () => {
  const restore = quiet();
  try {
    const store = memoryPhotoStore();
    usePhotoStore(store); forgetPhotoCache();
    const future = Date.now() + 60_000;
    await store.set(`${PHOTO_ID}:gone`, { version: null, type: "", body: Buffer.alloc(0), at: future });
    await dropCachedPhoto(PHOTO_ID);
    assert.ok((await photoRemovedAt(PHOTO_ID)) >= future, "the newer barrier stands");
  } finally { restore(); usePhotoStore(null); }
});

test("PR #32: a removal landing while a fill clears its marker suppresses the fill", async () => {
  const restore = quiet();
  try {
    const inner = memoryPhotoStore();
    const at = Date.now();
    let planted = false;
    const store = { ...inner,
      get: (k) => inner.get(k), set: (k, v) => inner.set(k, v), clear: () => inner.clear(),
      getEntry: (k) => inner.getEntry(k), setEntry: (k, v, c) => inner.setEntry(k, v, c),
      deleteEntry: async (k, c) => {
        if (!planted && k === `${PHOTO_ID}:gone`) {
          planted = true;
          await inner.set(k, { version: null, type: "", body: Buffer.alloc(0), at: at + 5000 });
        }
        return inner.deleteEntry(k, c);
      },
      delete: (k) => inner.delete(k) };
    usePhotoStore(store); forgetPhotoCache();
    await inner.set(`${PHOTO_ID}:gone`, { version: null, type: "", body: Buffer.alloc(0), at: at - 1000 });
    const kept = await cachePhoto(PHOTO_ID, { version: "v1", type: "image/png", body: PNG, at });
    assert.equal(kept, false, "the fill reports suppression");
    assert.equal(await photoRemovedAt(PHOTO_ID), at + 5000, "the newer removal stands, uncleared");
    assert.equal(await cachedPhoto(PHOTO_ID), null, "the photo is not served");
  } finally { restore(); usePhotoStore(null); }
});

/* ---------- database-awake guard (PR #32) ---------- */

import { useDbAwakeGuard, guardEpisode } from "../netlify/lib/db-awake-guard.mjs";
import { useCallerLog } from "../netlify/lib/caller-log.mjs";

test("PR #32: an episode that has run its length refuses further calls until a full gap passes", async () => {
  const m = new Map(); const etags = new Map(); let version = 0;
  const store = {
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async getWithMetadata(key) { return m.has(key) ? { data: structuredClone(m.get(key)), etag: etags.get(key), metadata: {} } : null; },
    async setJSON(key, value, opts = {}) {
      if (opts.onlyIfNew && m.has(key)) return { modified: false };
      if (opts.onlyIfMatch && (!m.has(key) || etags.get(key) !== opts.onlyIfMatch)) return { modified: false };
      m.set(key, structuredClone(value)); etags.set(key, `etag-${++version}`);
      return { modified: true, etag: etags.get(key) };
    },
    async list() { return { blobs: [] }; },
    async delete(key) { m.delete(key); etags.delete(key); },
  };
  const T0 = Date.parse("2026-12-13T12:00:00Z");
  useDbAwakeGuard({ store, now: () => T0, alert: () => {} });
  useCallerLog({ store, now: () => T0 });
  const restore = quiet();
  try {
    const ask = (t) => guardEpisode({ callerId: "netlify-outbox", action: "outbox.tick", now: t });
    assert.equal((await ask(T0)).allowed, true, "the first call opens an episode");
    assert.equal((await ask(T0 + 4 * 60_000)).allowed, true, "a call inside the gap continues it");
    assert.equal((await ask(T0 + 8 * 60_000)).allowed, false, "the episode has run its five minutes: the database gets its suspend window");
    const next = await ask(T0 + 13 * 60_000);
    assert.equal(next.allowed, true, "after a full silent gap a new episode may start");
    assert.equal(next.episodes, 2);
  } finally { restore(); useDbAwakeGuard(); useCallerLog(); }
});

/* ---------- legal kept copy (PR #32) ---------- */

import { legalNow, forgetLegal, legalDocuments } from "../netlify/lib/legal.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import crypto from "node:crypto";

test("PR #32: a refused kept-copy write never retries older documents over a newer standing copy", async () => {
  const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
  const doc = (v) => ({ id: "privacy-policy", title: "Fictional Privacy Policy", version: v, words: `Fictional words ${v}.`, sha256: sha(`Fictional words ${v}.`), publishedAt: "2026-11-09T12:00:00Z" });
  const cfg = { url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40),
    fetch: async () => ({ json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [doc(1)] }) }) };
  useConnect(cfg);
  const inner = memoryStore();
  let tripped = false;
  useStore({ ...inner, setEntry: async (...args) => {
    if (!tripped) {
      tripped = true;
      await inner.setEntry(args[0], { source: cfg.url, at: Date.now(), documents: legalDocuments({ schema: "bss.legal-documents/1", documents: [doc(2)] }) });
      return { modified: false };
    }
    return inner.setEntry(...args);
  } });
  const restore = quiet();
  try {
    forgetLegal();
    await legalNow({ now: Date.now() });
    const kept = await noteGet("public-legal-documents");
    assert.equal(kept.documents["privacy-policy"].version, 2, "the newer standing copy is adopted, not overwritten by the older read");
  } finally { restore(); useConnect(null); useStore(null); forgetLegal(); }
});

/* ---------- ops gates (PR #32) ---------- */

import { publicationGateProblems } from "../ops/publication-gate.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "audit-fixes-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function gateTree(files, toml) {
  const root = fs.mkdtempSync(path.join(TMP, "tree-"));
  const dist = path.join(root, "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(root, "netlify.toml"), toml);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dist, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return { root, dist };
}

test("PR #32: the publication gate reads the effective publish directory, production context included", async () => {
  const { root, dist } = gateTree({ "index.html": "<p>Harmless.</p>" },
    '[build]\n  publish = "dist"\n  functions = "netlify/functions"\n\n[context.production]\n  publish = "public"\n');
  const problems = await publicationGateProblems(dist, { root });
  assert.ok(problems.some((p) => p.startsWith("deployment:") && p.includes('"public"')), problems.join("; "));
});

test("PR #32: the publication gate catches a credential behind a quoted JSON key", async () => {
  const { root, dist } = gateTree({ "index.html": '<script>const c = {"token":"AAAAAAAAAAAAAAAAAAAAAA"};</script>' },
    '[build]\n  publish = "dist"\n  functions = "netlify/functions"\n');
  const problems = await publicationGateProblems(dist, { root });
  assert.ok(problems.some((p) => p.startsWith("credentials:")), problems.join("; "));
});

test("PR #32: failures inside a quarantined file's block are not new failures to the known-failures report", () => {
  const log = path.join(TMP, "run.log");
  fs.writeFileSync(log, [
    "QUARANTINE FAIL test/ops-direct.test.mjs — 3 passed, 1 failed",
    " ✖ a quarantined case that flakes",
    "FAIL  tests — 30 passed, 1 failed",
    " ✖ a real new failure",
    "",
  ].join("\n"));
  const list = path.join(TMP, "list.json");
  fs.writeFileSync(list, JSON.stringify({ entries: [] }));
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "known-failures.mjs"), log, `--list=${list}`, "--check-exit=1"],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.ok(!out.includes("a quarantined case that flakes"), `the quarantined failure is not named as new:\n${out}`);
  assert.ok(out.includes("NEW FAILURE: a real new failure"), `the gating failure still is:\n${out}`);
});

test("PR #32: a gitleaks run whose report cannot be read is not a clean scan", async () => {
  const stub = path.join(TMP, "gitleaks-stub");
  fs.writeFileSync(stub, [
    "#!/bin/sh",
    'if [ "$1" = "version" ]; then echo "v0.0.0-stub"; exit 0; fi',
    'out=""; prev=""; for a in "$@"; do if [ "$prev" = "--report-path" ]; then out="$a"; fi; prev="$a"; done',
    'printf "this is not json" > "$out"',
    "exit 1",
    "",
  ].join("\n"), { mode: 0o755 });
  process.env.GITLEAKS_BIN = stub;
  try {
    const { gitleaksReport } = await import("../ops/gitleaks.mjs");
    const report = gitleaksReport(ROOT);
    assert.equal(report.failed, true, "an unreadable report is a failed scan, not no findings");
    assert.deepEqual(report.findings, []);
  } finally { delete process.env.GITLEAKS_BIN; }
});

/* ---------- source-shape checks (no importable harness exists for these) ---------- */

test("PR #33 (source shape): the coloured blocks build their ground from the fill shade", () => {
  const css = read("src/styles/tokens.css");
  const base = css.match(/:root, \[data-program\] \{[\s\S]*?\n\}/)?.[0] || "";
  assert.ok(base.includes("var(--tex-crumpled) 0 0 / var(--tex-size) var(--accent-fill)"), "the base --tex-block ground is the fill shade");
});

test("PR #33 (source shape): the dark nav hover covers the current-page link forms", () => {
  const css = read("src/styles/layout.css");
  assert.ok(css.includes('html.a11y-dark .site-header .nav a.has-current:hover'), "the link form is covered");
  assert.ok(css.includes('html.a11y-dark .site-header .nav summary.has-current:hover'), "the summary form is covered");
});

test("PR #33 (source shape): the workshops focus ring is scoped to the grounds it belongs on", () => {
  const css = read("src/styles/blocks.css");
  assert.ok(css.includes('[data-block="b-home-workshops"] .ws-head :focus-visible'), "the head keeps the cream ring");
  assert.ok(css.includes('[data-block="b-home-workshops"] .ws-tab:focus-visible'), "the tabs keep the cream ring");
  assert.ok(!/\[data-block="b-home-workshops"\] :focus-visible/.test(css), "no blanket rule reaches the light panels and cards inside");
});

test("PR #33 (source shape): the edit dialog's close and settings words use tokens that exist", () => {
  const css = read("src/styles/blocks.css");
  assert.ok(!css.includes("var(--ink-2)") && !css.includes("var(--ink-3)") && !css.includes("var(--r2)"), "no undefined token is referenced");
  assert.ok(css.includes(".edit-dialog--minimal .edit-x {") && css.includes("color: var(--ink-fixed)"), "the close button's words take the fixed ink on its fixed cream ground");
});

test("PR #33 (source shape): dark hover keeps the cream ground under the deep-red words", () => {
  const css = read("src/styles/blocks.css");
  assert.ok(css.includes("html.a11y-dark .still:hover { background: var(--cream); }"), "the pause chip's hover keeps its ground");
  assert.ok(css.includes("html.a11y-dark .cta .btn:hover"), "the call-to-action button's hover is covered");
});

test("PR #33 (source shape): the composed site carries hidden record state across its copies, and the menu drop reads links whole", () => {
  const src = read("src/render/site.mjs");
  assert.ok(src.includes("carryHidden"), "non-enumerable record state is carried across the withLegal and hidePrograms copies");
  assert.ok(/gone\.has\(linkKey\(item\.href\)\)/.test(src), "a hidden page linked with a fragment still leaves the menu");
});

test("PR #33 (source shape): the search index strips the built site's name as the page title does", () => {
  assert.ok(read("src/render/search-index.mjs").includes("content.site.built?.name"), "bareTitle strips the built name too");
});

test("PR #33 (source shape): an empty resources catalogue still registers its data payload", () => {
  assert.ok(read("src/render/blocks/resources.mjs").includes('schema: "bss.resources-data/1", cards: []'), "the deferred payload stands even with no cards");
  assert.ok(read("src/client/resources.js").includes("well-formed"), "the client reads a well-formed empty payload as an empty catalogue");
});

test("PR #33 (source shape): the gallery list keeps its list semantics, and the no-script event buttons stay hidden until script stands", () => {
  assert.ok(!read("src/render/blocks/gallery.mjs").includes('role="region"'), "no region role on the list");
  assert.ok(read("src/render/blocks/exploreevents.mjs").includes("data-ce-actions hidden"), "the Today / All Dates line waits for its handlers");
  assert.ok(read("src/client/campus-events.js").includes("data-ce-actions"), "the script unhides it where the handler attaches");
});

test("PR #32 (source shape): live content re-checks ownership after its reads, before it writes or falls back", () => {
  const src = read("netlify/lib/live-content.mjs");
  assert.ok(src.includes("seq > teamCommittedSeq"), "the failed-read fallback is ownership-guarded");
  assert.ok(/await entryPromise[\s\S]{0,400}gen !== teamGen/.test(src), "persist re-checks ownership after the entry read");
});

test("PR #32 (source shape): an unversioned team refresh forgets the versioned copy it supersedes", () => {
  assert.ok(read("netlify/lib/live-team.mjs").includes("invalidateCachedCopy"), "the refresh no longer reports ok over a stale kept copy");
  assert.ok(read("netlify/lib/team-photo-cache.mjs").includes("export async function invalidateCachedCopy"), "the cache offers the forget-without-a-marker the refresh needs");
});

test("PR #32 (source shape): a page response never outlives the roster it shares", () => {
  const src = read("netlify/lib/pages.mjs");
  assert.ok(src.includes("sharedExpiry"), "the shared results' earliest expiry bounds the response lifetime");
});

test("PR #32 (source shape): the live transit merge pairs a stop update by sequence before it falls back to the stop", () => {
  const src = read("netlify/lib/transit-live.mjs");
  assert.ok(src.includes("s.seq == null"), "the stop-id fallback is closed to an update that names a different sequence");
  assert.ok(src.includes("rtPending"), "concurrent reads of one feed share one upstream fetch");
});

test("PR #32 (source shape): a cancelled access copy scrubs its request, and a blocked swap spends nothing", () => {
  const src = read("netlify/lib/rights.mjs");
  assert.ok(src.includes("scrubCancelledCopyRequests"), "cancellation scrubs the request's own private fields");
  assert.ok(src.includes('kind: "blocked"'), "a swap blocked by a live claim is reported, and its token unspent");
  assert.ok(src.includes("sessionForToken"), "a session is offered only for the address the link was issued to");
  assert.ok(read("netlify/lib/router.mjs").includes("rightsSessionForToken"), "the token's session route stands");
  assert.ok(read("netlify/lib/router.mjs").includes("wordsSaved: true"), "a settings failure after the words saved says so and clears the cache");
});

test("PR #33 (source shape): the staff ribbons keep their draft through a version conflict", () => {
  const src = read("src/client/staff.js");
  assert.ok(src.includes("startedRibbons") && src.includes("conflictVersion"), "the ribbons reconcile like the events do");
  assert.ok(!src.includes("fill(list.ribbons);\n      problem.replaceChildren(noteBox(t(\"staff.ribbons.conflict\")))"), "the draft is never replaced unseen on a conflict");
});

test("PR #32 (source shape): the staff settings stand disabled while their save is out", () => {
  const src = read("src/client/staff.js");
  assert.ok(/for \(const \[, input\] of SETTINGS\) input\.disabled = true;/.test(src), "the fields are disabled for the save's duration");
});

test("PR #32 (source shape): a form's introduction is offered for editing only when it is plain words", () => {
  assert.ok(read("src/shared/forms.mjs").includes("export function introIsPlainText"), "the plainness test stands in the shared forms code");
  assert.ok(read("src/client/staff.js").includes("introEditable"), "the staff page honours it");
  assert.ok(read("netlify/lib/answers.mjs").includes("introEditable"), "the payload carries it");
});

test("PR #32 (source shape): a note conflict refills the box with the note as it now stands", () => {
  const src = read("src/client/edit.js");
  assert.ok(src.includes('t("edit.notes.conflict")'), "the conflict is said in the box");
  assert.ok(src.includes("mine.initial = now.text"), "the opening is rebased onto the current words");
});

test("PR #32 (source shape): a click on the page body anchors a note to the body, and the photo control disables whole", () => {
  const src = read("src/client/edit.js");
  assert.ok(src.includes('if (elm === document.body) return "body";'), "the body is named, never selector-less");
  assert.ok(/Object\.defineProperty\(pick, "disabled"/.test(src), "the photo wrapper disables its buttons while a save is out");
});

test("PR #32 (source shape): the bus page clears the old stop's alerts and a failed feed's markers", () => {
  const src = read("src/client/bus-routes.js");
  assert.ok((src.match(/renderAlerts\(\[\], routeAlerts\)/g) || []).length >= 2, "stop selection clears the alerts as a route change does");
  assert.ok((src.match(/busLayer\.clearLayers\(\)/g) || []).length >= 4, "every failed vehicle read clears the markers it can no longer stand behind");
});

test("PR #32 (source shape): every form draft save writes under a fresh instance token", () => {
  const src = read("src/client/form.js");
  assert.ok(src.includes("const fresh = newKey();") && src.includes("if (held) instance = fresh;"), "the token is adopted only once the write is held");
});

test("PR #32 (source shape): the workshop activities open the area or scene a fragment names", () => {
  const src = read("src/client/workshops.js");
  assert.ok(src.includes("areaForHash") && src.includes("sceneForHash"), "the nested activities resolve their fragment as the tabs do");
});

test("PR #32 (source shape): the hero watches the site's own Reduce motion choice during the visit", () => {
  assert.ok(read("src/client/hero.js").includes("MutationObserver"), "a change to the a11y-motion class re-runs the hero's choice");
});

test("PR #32 (source shape): the contributor gate writes its report synchronously, and a failed scheduled build is a failure", () => {
  assert.ok(read("ops/pr-gate.mjs").includes("fs.writeSync(1,"), "process.exit cannot discard the report");
  assert.ok(!read("ops/scheduled.mjs").includes('why: "the production-data build failed — see its stage in the log", unverified: true'), "a build that ran and failed is not recorded unverified");
  assert.ok(!read("ops/interact-forms.mjs").includes('"2026-12-25T09:00:00.000Z"'), "the draft fixture's first-save time is relative to the run");
});
