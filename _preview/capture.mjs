/* Capture the History page from the built dist/ at desktop + phone, full page and stretches.
   Usage: node _preview/capture.mjs <tag>   (tag = before | after) */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const OUT = path.join(ROOT, "_preview", process.argv[2] || "after");
fs.mkdirSync(OUT, { recursive: true });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain", ".xml": "text/xml", ".ics": "text/calendar" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(DIST, p);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("nope"); }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
async function shoot(width, height, name, mode, anchorSel) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/about/history/`, { waitUntil: "networkidle" });
  // Scroll through so lazy images load, then settle at the top.
  const H = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < H; y += height) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(90); }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(250);
  const fullH = await page.evaluate(() => document.documentElement.scrollHeight);
  if (mode === "full") {
    await page.screenshot({ path: path.join(OUT, name), fullPage: true });
  } else if (mode === "top") {
    await page.screenshot({ path: path.join(OUT, name), fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(1750, fullH) } });
  } else if (mode === "anchor") {
    const box = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { y: r.top + window.scrollY };
    }, anchorSel);
    const y = Math.max(0, (box ? box.y : 0) - 130);
    await page.screenshot({ path: path.join(OUT, name), fullPage: true, clip: { x: 0, y, width, height: Math.min(1500, fullH - y) } });
  }
  console.log(name, "pageHeight", fullH);
  await ctx.close();
}

await shoot(1440, 900, "desktop-full.png", "full");
await shoot(1440, 900, "desktop-top.png", "top");
await shoot(1440, 900, "desktop-mid.png", "anchor", "#more-ways-to-connect");
await shoot(390, 844, "phone-full.png", "full");
await shoot(390, 844, "phone-top.png", "top");
await browser.close();
server.close();
console.log("done", OUT);
