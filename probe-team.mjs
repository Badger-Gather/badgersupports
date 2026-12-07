import { chromium } from "playwright";
const browser = await chromium.launch();
for (const [tag, width] of [["desktop", 1280], ["phone", 390]]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  await page.goto("http://localhost:8931/about/our-team/", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const barOverflow = await page.evaluate(() => { const ul = document.querySelector("[data-block=\"b-team\"] .secnav ul"); return ul.scrollWidth - ul.clientWidth; });
  const atTop = await page.evaluate(() => document.querySelector("[data-block=\"b-team\"] .secnav-item[aria-current]")?.textContent.trim());
  await page.click("[data-block=\"b-team\"] .secnav-item[href$=\"staff\"]");
  await page.waitForTimeout(600);
  const afterClick = await page.evaluate(() => document.querySelector("[data-block=\"b-team\"] .secnav-item[aria-current]")?.textContent.trim());
  console.log(tag, "pageOverflow:", overflow, "barOverflow:", barOverflow, "currentAtTop:", atTop, "currentAfterClick:", afterClick);
  await page.close();
}
await browser.close();
