/* Measure the timeline marks (chapter heads vs stop heads) and the years on the History page.
   Reports ::before width/height/outline/box-shadow/centre for every head, and font size,
   line count and right edge for every year, at desktop and phone widths. */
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
    const mark = (head) => {
      const hs = getComputedStyle(head, "::before");
      const hr = head.getBoundingClientRect();
      const wpx = parseFloat(hs.width), hpx = parseFloat(hs.height);
      return {
        w: +wpx.toFixed(1), h: +hpx.toFixed(1),
        centreX: +(hr.left + parseFloat(hs.left) + wpx / 2).toFixed(1),
        outline: hs.outlineWidth + " " + hs.outlineStyle,
        shadow: hs.boxShadow === "none" ? "none" : "set",
        bg: hs.backgroundColor,
      };
    };
    const year = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { text: el.textContent.trim(), fontPx: +parseFloat(cs.fontSize).toFixed(1), lines: lines(el), right: +r.right.toFixed(0) };
    };
    return {
      chapterMarks: [...document.querySelectorAll(".era-chapter-head")].map(mark),
      stopMarks: [...document.querySelectorAll(".era-head")].map(mark),
      chapterYears: [...document.querySelectorAll(".era-chapter-when")].map(year),
      stopYears: [...document.querySelectorAll(".era-when")].map(year),
    };
  });
  console.log(`=== ${w}px ===`);
  console.log("chapterMarks:", JSON.stringify(out.chapterMarks));
  console.log("stopMarks:", JSON.stringify(out.stopMarks));
  console.log("chapterYears:", JSON.stringify(out.chapterYears));
  console.log("stopYears:", JSON.stringify(out.stopYears));
  await ctx.close();
}
await browser.close();
server.close();
