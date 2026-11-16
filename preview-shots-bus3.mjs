import { chromium } from "playwright";
const BASE = "http://127.0.0.1:8919";
const D = "preview-shots/";
const browser = await chromium.launch();

const unstick = async (pg) => {
  await pg.evaluate(() => {
    const h = document.querySelector("header");
    if (h) { h.style.position = "absolute"; h.style.top = "0"; }
  });
};
// desktop: route 80 panel + diagram close-up
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pg = await ctx.newPage();
  await pg.goto(`${BASE}/preview/bus3.html`, { waitUntil: "networkidle", timeout: 60000 });
  await pg.waitForTimeout(900);
  await unstick(pg);
  const panel = pg.locator("#b2-route80");
  await panel.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(500);
  await panel.screenshot({ path: `${D}explore-redesign-bus3-route-2026-11-15.png` });
  const dia = pg.locator(".b2-diagram");
  await dia.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(400);
  await dia.screenshot({ path: `${D}explore-redesign-bus3-diagram-2026-11-15.png` });
  await ctx.close();
}
// phone: route 80 panel + diagram close-up
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pg = await ctx.newPage();
  await pg.goto(`${BASE}/preview/bus3.html`, { waitUntil: "networkidle", timeout: 60000 });
  await pg.waitForTimeout(900);
  await unstick(pg);
  const panel = pg.locator("#b2-route80");
  await panel.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(500);
  await panel.screenshot({ path: `${D}explore-redesign-bus3-route-phone-2026-11-15.png` });
  const dia = pg.locator(".b2-diagram");
  await dia.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(400);
  await dia.screenshot({ path: `${D}explore-redesign-bus3-diagram-phone-2026-11-15.png` });
  await ctx.close();
}
console.log("done");
await browser.close();
