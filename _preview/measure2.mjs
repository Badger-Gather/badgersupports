import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(DIST, p);
  if (!f.startsWith(DIST) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/about/history/`, { waitUntil: "networkidle" });
console.log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".era-chapter-when")].map((el) => {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return { text: el.textContent, fontSize: cs.fontSize, whiteSpace: cs.whiteSpace, rectW: +r.width.toFixed(0), rectH: +r.height.toFixed(0), scrollW: el.scrollWidth, lines: Math.round(r.height / parseFloat(cs.lineHeight)) };
})), null, 1));
await browser.close();
server.close();
