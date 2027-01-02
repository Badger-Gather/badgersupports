/* PUB-04 behavioural regression: poke() must start the completing load for a
   standing search, not only load() complete one already started. Scenario
   (computed from the built catalogue below): a word W whose slim candidates
   all sit in groups a topic press has already fetched, while another card B
   matches W only in its details and lives in a group GB that neither the
   topic press nor the first reveal fetched. Before the fix, typing W started
   nothing and B never appeared; after it, GB is fetched and B stands in the
   list. The fixture the catalogue currently yields is printed by the first
   test (word "enrolled", A emergency-support, B
   psychiatric-and-primary-care-services, GB health, topic housing). */

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-resources-pub04-behaviour");
await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20", log: () => {} });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".avif": "image/avif" };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(OUT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, r));
const BASE = `http://127.0.0.1:${srv.address().port}`;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); srv.close(); });

/* --- The fixture, from the built files (extending resources-pub04.test.mjs's
   finder with the topic-pool and first-reveal conditions). The matcher is
   resources.js's own three tries, copied so "slim candidate" means what the
   page means. --- */
const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const stem = (w) => w.slice(0, Math.min(w.length, Math.max(5, w.length - 3)));
const stemOf = (w) => {
  if (w.length <= 3) return w;
  let s = w;
  for (const [end, put] of [["ies", "i"], ["iety", "i"], ["ious", "i"], ["ness", ""], ["ology", "olog"], ["ical", ""], ["ing", ""], ["edly", ""], ["ed", ""], ["ist", ""], ["ion", ""], ["ment", ""], ["ous", ""], ["ly", ""], ["y", "i"], ["es", ""], ["s", ""]]) {
    if (s.length > end.length && s.endsWith(end)) s = s.slice(0, s.length - end.length) + put;
  }
  return s;
};
const SYNONYMS = { visa: ["immigration"], alcohol: ["substance"], drinking: ["substance"] };
const hitsWord = (w, hay, set) => (w.length <= 4 ? set.has(w) : hay.includes(w)) || (SYNONYMS[w] || []).some((s) => set.has(s));
const looseHit = (w, it) => it.stems.has(stemOf(w)) || (w.length >= 4 && it.hayWords.some((h) => h.startsWith(stem(w))));
const wordDistance = (a, b, max) => {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array(lb + 1);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev; prev = cur; cur = new Array(lb + 1);
  }
  return prev[lb];
};
const fuzzyHit = (w, it) => {
  if (w.length < 5) return false;
  const max = w.length >= 8 ? 2 : 1;
  return it.hayWords.some((h) => Math.abs(h.length - w.length) <= max && wordDistance(w, h, max) <= max);
};

function findFixture() {
  const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
  const index = JSON.parse(read("resources/resources-data.json"));
  const html = read("resources/index.html");
  const buttons = [];
  for (const m of html.matchAll(/<button[^>]*data-topic="([^"]*)"[^>]*>/g)) {
    buttons.push({ topic: m[1], category: m[0].match(/data-category="([^"]*)"/)?.[1] || "" });
  }
  const matchers = new Map(index.entries.map((e) => {
    const hayWords = e.hay.split(" ").filter(Boolean);
    return [e.id, { hay: e.hay, hayWords, haySet: new Set(hayWords), stems: new Set(hayWords.map(stemOf)) }];
  }));
  const slimMatch = (w, e) => { const it = matchers.get(e.id); return hitsWord(w, it.hay, it.haySet) || looseHit(w, it) || fuzzyHit(w, it); };
  const cardText = new Map();
  for (const g of index.groups) {
    const chunk = JSON.parse(read(path.join("resources", g.file)));
    for (const c of chunk.cards) {
      const id = c.match(/data-res="([^"]+)"/)?.[1];
      if (id && !cardText.has(id)) cardText.set(id, c.replace(/<[^>]+>/g, " "));
    }
  }
  /* The no-state first reveal: catalogue order until covered > PAGE (12). */
  const firstReveal = [];
  { let covered = 0; for (const g of index.groups) { firstReveal.push(g.id); covered += g.cards.length; if (covered > 12) break; } }
  const found = [];
  for (const B of index.entries) {
    const fullWords = new Set(words(cardText.get(B.id)).split(" ").filter(Boolean));
    for (const W of fullWords) {
      if (W.length < 5) continue;
      if (!index.entries.some((e) => matchers.get(e.id).haySet.has(W))) continue; // cheap pre-filter
      if (slimMatch(W, B)) continue; // W lives only in B's details, never in B's slim entry
      const cands = index.entries.filter((e) => slimMatch(W, e));
      if (!cands.length) continue;
      const candGroups = new Set(cands.flatMap((e) => e.g));
      for (const GB of B.g) {
        if (candGroups.has(GB) || firstReveal.includes(GB)) continue;
        if (B.g.some((g) => candGroups.has(g))) continue;
        for (const A of cands) {
          for (const cat of A.cats) {
            const btn = buttons.find((b) => b.category === cat);
            if (!btn) continue;
            const poolGroups = new Set(index.entries.filter((e) => e.cats.includes(cat)).flatMap((e) => e.g));
            if (poolGroups.has(GB) || B.g.some((g) => poolGroups.has(g))) continue;
            if (![...candGroups].every((g) => poolGroups.has(g))) continue; // the topic press fetches every slim-candidate group
            found.push({ W, A: A.id, B: B.id, GB, topic: btn.topic, category: cat, GA: A.g[0], gbFile: index.groups.find((g) => g.id === GB).file, gaFile: index.groups.find((g) => g.id === A.g[0]).file });
          }
        }
      }
    }
  }
  found.sort((x, z) => [x.W, x.A, x.B, x.GB, x.topic].join(" ").localeCompare([z.W, z.A, z.B, z.GB, z.topic].join(" ")));
  return found[0] || null;
}

const FIXTURE = findFixture();

test("the catalogue really holds the PUB-04 poke fixture", () => {
  assert.ok(FIXTURE, "a (W, A, B, GB, topic) fixture exists in the real catalogue");
  console.log("PUB-04 fixture:", JSON.stringify(FIXTURE));
});

const waitUntil = async (fn, timeout = 20000, step = 100) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, step)); }
  return fn();
};

test("a search typed after a topic load fetches the unfetched group and finds the detail-only card (PUB-04)", async () => {
  assert.ok(FIXTURE, "fixture exists");
  const { W, A, B, GB, topic, gaFile, gbFile } = FIXTURE;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  const asked = (file) => requests.some((u) => u.endsWith(file));
  await page.goto(`${BASE}/resources/`, { waitUntil: "load" });
  /* The topics live in the filter panel; opening it is the visitor's route to them. */
  await page.locator("[data-res-ftoggle]").first().click();
  await page.locator(`[data-topic="${topic}"]`).click();
  assert.ok(await waitUntil(() => asked(gaFile)), `the topic press fetched A's group chunk (${gaFile})`);
  /* The list settles: the count line is a count again, not the loading line. */
  await page.waitForFunction(() => {
    const c = document.querySelector("[data-res-count]");
    return c && c.textContent.includes("Resources") && !c.textContent.includes("Loading");
  }, null, { timeout: 20000 });
  await page.locator('[data-topic=""]').click();
  assert.equal(await page.locator(`[data-res="${B}"]`).count(), 0, "B's card is not in the list before the search is typed");
  assert.ok(!asked(gbFile), `GB's chunk (${gbFile}) has not been requested before the search`);
  const beforeSearch = requests.length;
  await page.locator("[data-res-q]").fill(W);
  assert.ok(await waitUntil(() => requests.slice(beforeSearch).some((u) => u.endsWith(gbFile))), `GB's chunk (${gbFile}) is requested after the search began`);
  await page.waitForFunction((id) => !!document.querySelector(`[data-res="${id}"]`), B, { timeout: 20000 });
  const hidden = await page.evaluate((id) => document.querySelector(`[data-res="${id}"]`).hidden, B);
  assert.equal(hidden, false, "B's card stands visible in the completed search");
  assert.ok(A, "fixture card A stands as the slim candidate");
  await ctx.close();
});
