import { chromium } from "playwright";
const BASE = "http://127.0.0.1:8951";
const browser = await chromium.launch();
for (const w of [1280, 390]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + "/initiatives/ribbons/", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const boxes = await page.evaluate(() => {
    const out = {};
    const grab = (name, el) => { if (!el) { out[name] = null; return; } const r = el.getBoundingClientRect(); out[name] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    const sec = document.querySelector('[data-block="b-rb-head"]');
    grab("section", sec);
    grab("wrap", sec.querySelector(".wrap"));
    grab("h1", sec.querySelector("h1"));
    grab("words", sec.querySelector(".pagehead-words"));
    grab("lead", sec.querySelector(".lead"));
    sec.querySelectorAll(".pagehead-words > p").forEach((p, i) => grab("wp" + i, p));
    grab("actions", sec.querySelector(".pagehead-actions"));
    sec.querySelectorAll(".pagehead-actions > *").forEach((a, i) => grab("act" + i, a));
    grab("photos", sec.querySelector(".pagehead-photos"));
    grab("photo0", sec.querySelector(".pagehead-photos .photo"));
    grab("ribbonLayer", sec.querySelector(".pagehead-ribbons"));
    sec.querySelectorAll(".ph-ribbon").forEach((s, i) => { const r = s.getBoundingClientRect(); out["rib" + i] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; });
    return out;
  });
  console.log("=== width", w, "===");
  console.log(JSON.stringify(boxes, null, 1));
  await ctx.close();
}
await browser.close();
