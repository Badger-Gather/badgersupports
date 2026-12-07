/* Verify: sticky jump bar while scrolled, a fold opened, jump-link landing, the closing entry. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const OUT = path.join(ROOT, "_preview", "after");
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(DIST, p);
  if (!f.startsWith(DIST) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/about/history/`, { waitUntil: "networkidle" });

// 1. Jump link: tap "2025" in the part row, confirm the chapter lands under the bar.
await page.click('.era-jump a[href="#chapter-2025"]');
await page.waitForTimeout(700);
const landed = await page.evaluate(() => {
  const ch = document.querySelector("#chapter-2025").getBoundingClientRect();
  const bar = document.querySelector(".era-jump").getBoundingClientRect();
  return { chapterTop: Math.round(ch.top), barBottom: Math.round(bar.bottom), barTop: Math.round(bar.top) };
});
console.log("jump landing:", JSON.stringify(landed));

// 2. Sticky: scroll deep, the bar should stay pinned at the same top.
await page.evaluate(() => window.scrollTo(0, 2600));
await page.waitForTimeout(400);
const stuck = await page.evaluate(() => {
  const bar = document.querySelector(".era-jump").getBoundingClientRect();
  return { barTop: Math.round(bar.top), barBottom: Math.round(bar.bottom) };
});
console.log("sticky at scroll 2600:", JSON.stringify(stuck));
await page.screenshot({ path: path.join(OUT, "desktop-stuck.png") });

// 3. Open the first fold and shoot its card.
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);
await page.click(".era-more summary");
await page.waitForTimeout(500);
const card = await page.evaluate(() => {
  const c = document.querySelector(".era-more").closest(".era-card");
  const r = c.getBoundingClientRect();
  return { y: r.top + window.scrollY, h: r.height };
});
await page.screenshot({ path: path.join(OUT, "desktop-fold-open.png"), fullPage: true, clip: { x: 300, y: Math.max(0, card.y - 190), width: 840, height: card.h + 260 } });
console.log("fold open card:", JSON.stringify(card));

// 4. The closing entry, whole.
const today = await page.evaluate(() => {
  const el = document.querySelector("#today");
  const r = el.getBoundingClientRect();
  return { y: r.top + window.scrollY, h: r.height };
});
await page.screenshot({ path: path.join(OUT, "desktop-today.png"), fullPage: true, clip: { x: 0, y: Math.max(0, today.y - 40), width: 1440, height: today.h + 120 } });
console.log("today:", JSON.stringify(today));
await browser.close();
server.close();
