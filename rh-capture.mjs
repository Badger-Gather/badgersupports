import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:8951";
const PREFIX = process.argv[2];
const OUT = "/tmp/rh-out";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const overlap = (a, b) => a && b && a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;

// desktop: measure + still
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE + "/initiatives/ribbons/", { waitUntil: "networkidle" });
await page.waitForTimeout(2600);
const boxes = await page.evaluate(() => {
  const out = {};
  const grab = (name, el) => { if (!el) { out[name] = null; return; } const r = el.getBoundingClientRect(); out[name] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const sec = document.querySelector('[data-block="b-rb-head"]');
  grab("section", sec);
  grab("h1", sec.querySelector("h1"));
  grab("words", sec.querySelector(".pagehead-words"));
  grab("actions", sec.querySelector(".pagehead-actions"));
  grab("photos", sec.querySelector(".pagehead-photos"));
  sec.querySelectorAll(".ph-ribbon").forEach((s, i) => { const r = s.getBoundingClientRect(); if (r.width) out["rib" + i] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; });
  return out;
});
console.log(JSON.stringify(boxes));
for (const k of Object.keys(boxes).filter((k) => k.startsWith("rib"))) {
  const r = boxes[k];
  console.log(`${k}: vs h1 ${overlap(r, boxes.h1)} | vs words ${overlap(r, boxes.words)} | vs actions ${overlap(r, boxes.actions)} | vs photos ${overlap(r, boxes.photos)}`);
}
await page.locator('[data-block="b-rb-head"]').screenshot({ path: `${OUT}/${PREFIX}-desktop.png` });
await ctx.close();

// phone still
const pctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const ppage = await pctx.newPage();
await ppage.goto(BASE + "/initiatives/ribbons/", { waitUntil: "networkidle" });
await ppage.waitForTimeout(2200);
await ppage.locator('[data-block="b-rb-head"]').screenshot({ path: `${OUT}/${PREFIX}-phone.png` });
await pctx.close();

// GIF frames from a fresh load (entrance + settle into drift)
const gctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const gpage = await gctx.newPage();
await gpage.goto(BASE + "/initiatives/ribbons/", { waitUntil: "domcontentloaded" });
await gpage.waitForTimeout(300);
const box = await gpage.locator('[data-block="b-rb-head"]').boundingBox();
const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
const framesDir = `${OUT}/${PREFIX}-frames`;
fs.mkdirSync(framesDir, { recursive: true });
for (let i = 0; i < 22; i++) {
  await gpage.screenshot({ clip, path: `${framesDir}/f${String(i).padStart(2, "0")}.png` });
  await gpage.waitForTimeout(90);
}
await gctx.close();
await browser.close();
console.log("captured", PREFIX);
