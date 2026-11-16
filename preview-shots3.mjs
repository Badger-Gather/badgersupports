import { chromium } from "playwright";
const BASE = "http://127.0.0.1:8917";
const browser = await chromium.launch();
// classes redo (desktop + phone)
for (const [name, w, h] of [["desktop", 1280, 800], ["phone", 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const pg = await ctx.newPage();
  await pg.goto(`${BASE}/preview/classes.html`, { waitUntil: "networkidle", timeout: 60000 });
  await pg.waitForTimeout(900);
  await pg.screenshot({ path: `preview-shots/explore-redesign-classes-${name}-2026-11-15.png` });
  await ctx.close();
}
// bus phone with the map in view
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pg = await ctx.newPage();
  await pg.goto(`${BASE}/preview/bus.html`, { waitUntil: "networkidle", timeout: 60000 });
  await pg.waitForTimeout(1500);
  const map = pg.locator(".pv-mapwrap");
  await map.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(600);
  await map.screenshot({ path: "preview-shots/explore-redesign-bus-map-phone-2026-11-15.png" });
  await ctx.close();
}
console.log("done");
await browser.close();
