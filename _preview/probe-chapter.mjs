/* Report the page Y of each chapter break and the mid-shot anchor, for cropping. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const MIME = { ".html": "text/html", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(DIST, p);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/about/history/`, { waitUntil: "networkidle" });
const out = await page.evaluate(() => {
  const y = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);
  return {
    chapters: [...document.querySelectorAll(".era-chapter")].map((el) => ({ id: el.id, y: y(el), h: Math.round(el.getBoundingClientRect().height) })),
    midAnchorY: y(document.querySelector("#more-ways-to-connect")),
    stops: [...document.querySelectorAll(".is-era")].map((el) => ({ id: el.id, y: y(el) })),
  };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
