import { chromium } from "playwright";
import fs from "node:fs";
const BASE = "http://127.0.0.1:8917";
const OUT = "preview-shots";
fs.mkdirSync(OUT, { recursive: true });
const pages = ["hub", "events", "classes", "resources", "navigator", "bus"];
const browser = await chromium.launch();
for (const p of pages) {
  for (const [name, w, h] of [["desktop", 1280, 800], ["phone", 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on("pageerror", (e) => errs.push(e.message));
    await pg.goto(`${BASE}/preview/${p}.html`, { waitUntil: "networkidle", timeout: 60000 }).catch((e) => errs.push("goto: " + e.message));
    await pg.waitForTimeout(1800);
    await pg.screenshot({ path: `${OUT}/explore-redesign-${p}-${name}-2026-11-15.png` });
    console.log(p, name, "errors:", errs.length ? errs.join(" | ") : "none");
    await ctx.close();
  }
}
await browser.close();
