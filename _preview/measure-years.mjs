/* Measure every year element on the History page: chapters and stops.
   Reports text, font size, box, line count, right edge, and the head's dot centre. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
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
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/about/history/`, { waitUntil: "networkidle" });
  const out = await page.evaluate(() => {
    const lines = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    };
    const probe = (el, headSel) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const head = el.closest(headSel);
      let dotCentre = null;
      if (head) {
        const hs = getComputedStyle(head, "::before");
        const hr = head.getBoundingClientRect();
        dotCentre = +(hr.left + parseFloat(hs.left) + parseFloat(hs.width) / 2).toFixed(1);
      }
      return {
        text: el.textContent.trim(),
        fontPx: +parseFloat(cs.fontSize).toFixed(1),
        left: +r.left.toFixed(0), right: +r.right.toFixed(0),
        w: +r.width.toFixed(0), h: +r.height.toFixed(0),
        lines: lines(el), dotCentre,
      };
    };
    return {
      nav: [...document.querySelectorAll(".era-jump .secnav a")].map((a) => a.textContent.trim()),
      chapters: [...document.querySelectorAll(".era-chapter-when")].map((el) => probe(el, ".era-chapter-head")),
      stops: [...document.querySelectorAll(".era-when")].map((el) => probe(el, ".era-head")),
    };
  });
  console.log(`=== ${w}px ===`);
  console.log("nav:", JSON.stringify(out.nav));
  console.log("chapters:", JSON.stringify(out.chapters, null, 1));
  console.log("stops:", JSON.stringify(out.stops, null, 1));
  await ctx.close();
}
await browser.close();
server.close();
