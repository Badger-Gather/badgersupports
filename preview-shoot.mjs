/* Serve a dist/ folder and screenshot the home page's footer strip
   (.footer-bottom) at desktop and phone width.
   Usage: node shoot.mjs <distDir> <outPrefix> */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [distDir, outPrefix] = process.argv.slice(2);
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain", ".xml": "text/xml" };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  let file = path.join(distDir, p);
  if (!fs.existsSync(file) && fs.existsSync(file + ".html")) file += ".html";
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
for (const [name, w, h] of [["desktop", 1280, 900], ["phone", 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    const sx = document.querySelector(".safety-exit");
    if (sx) sx.style.display = "none";
    await document.fonts.ready;
  });
  const el = page.locator(".footer-bottom");
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  const out = name === "desktop" ? `${outPrefix}.png` : `${outPrefix}-phone.png`;
  await el.screenshot({ path: out });
  console.log("shot", out);
  await ctx.close();
}
await browser.close();
server.close();
