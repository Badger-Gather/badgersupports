import { chromium } from "playwright";

const label = process.argv[2];
const out = "/Users/nicholassinn/our-team-shots";
const browser = await chromium.launch();

async function shots(width, height, tag, clipH) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
  await page.goto("http://localhost:8931/about/our-team/", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important;scroll-behavior:auto!important}" });
  await page.waitForTimeout(400);
  const sec = await page.locator("[data-block=\"b-team\"]").boundingBox();
  // boundingBox is viewport-relative after scroll; use evaluate for document coords
  const box = await page.evaluate(() => {
    const el = document.querySelector("[data-block=\"b-team\"]");
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height };
  });
  await page.screenshot({ path: `${out}/${label}-${tag}-section.png`, fullPage: true,
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(clipH, box.height) } });
  // card row close-up: first group heading + first people row
  const row = await page.evaluate(() => {
    const h = document.querySelector("[data-block=\"b-team\"] .team-group-h");
    const ul = document.querySelector("[data-block=\"b-team\"] .people");
    const hr = h.getBoundingClientRect(), ur = ul.getBoundingClientRect();
    const firstLi = ul.querySelector("li").getBoundingClientRect();
    return { x: hr.x - 8, y: hr.y + window.scrollY - 8, width: hr.width + 16, height: (firstLi.bottom - hr.y) + 16 };
  });
  await page.screenshot({ path: `${out}/${label}-${tag}-cardrow.png`, fullPage: true, clip: row });
  await page.close();
}

await shots(1280, 900, "desktop", 1250);
await shots(390, 844, "phone", 1600);
await browser.close();
console.log("shot", label);
