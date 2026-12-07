/* Measure dot vs line geometry for era heads and chapter heads. */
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
    const probe = (headSel, wrapSel) => {
      const head = document.querySelector(headSel);
      const wrap = document.querySelector(wrapSel);
      if (!head || !wrap) return null;
      const hs = getComputedStyle(head, "::before");
      const ws = getComputedStyle(wrap, "::before");
      const hr = head.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      const dotLeft = hr.left + parseFloat(hs.left);
      const dotW = parseFloat(hs.width);
      const lineLeft = wr.left + parseFloat(ws.left);
      const lineW = parseFloat(ws.width);
      return { dotCentre: +(dotLeft + dotW / 2).toFixed(1), lineCentre: +(lineLeft + lineW / 2).toFixed(1), dotW, headFont: getComputedStyle(head).fontSize };
    };
    const items = document.querySelector(".era-chapter-items");
    const when = document.querySelector(".era-chapter-when");
    return {
      era: probe(".era-head", ".is-era .wrap"),
      chapter: probe(".era-chapter-head", ".era-chapter .wrap"),
      itemsFont: items ? { size: getComputedStyle(items).fontSize, family: getComputedStyle(items).fontFamily.slice(0, 30) } : null,
      whenFont: when ? getComputedStyle(when).fontSize : null,
      whenRect: when ? { w: +when.getBoundingClientRect().width.toFixed(0), h: +when.getBoundingClientRect().height.toFixed(0) } : null,
    };
  });
  console.log(w + "px", JSON.stringify(out));
  await ctx.close();
}
await browser.close();
server.close();
