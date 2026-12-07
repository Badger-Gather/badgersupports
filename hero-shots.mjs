/* Hero screenshots for the alumni preview: the page top, clipped just past the hero band. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [base, prefix, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
for (const [name, w, h, extra] of [["desktop", 1280, 900, 170], ["phone", 390, 844, 130]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/join/alumni/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1600); // let the one entrance motion finish
  const bottom = await page.evaluate(() => {
    const el = document.querySelector(".pagehead");
    return Math.ceil(el.getBoundingClientRect().bottom + window.scrollY);
  });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}.png`), fullPage: true, clip: { x: 0, y: 0, width: w, height: bottom + extra } });
  console.log(`${prefix}-${name}: hero bottom ${bottom}px, clip ${bottom + extra}px, sideways overflow ${overflow}px${errors.length ? `, ERRORS: ${errors.join(" | ")}` : ""}`);
  await ctx.close();
}
await browser.close();
