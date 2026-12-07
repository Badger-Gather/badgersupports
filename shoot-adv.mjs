import { chromium } from "playwright";
const label = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
await page.goto("http://localhost:8931/about/our-team/", { waitUntil: "networkidle" });
await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important;scroll-behavior:auto!important}" });
await page.waitForTimeout(400);
const box = await page.evaluate(() => {
  const el = document.querySelector("[data-block=\"b-team-advisors\"]");
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height };
});
await page.screenshot({ path: `/Users/nicholassinn/our-team-shots/${label}-desktop-advisors.png`, fullPage: true,
  clip: { x: box.x, y: box.y, width: box.width, height: Math.min(760, box.height) } });
await browser.close();
console.log("shot", label);
