/* Q-1509 (screen-reader audit HIGH-1, 16 Dec 2026): the bus address lookup's results
   must be announced to screen readers when the lookup finishes. Before this build the
   completion path cleared the visible status line to empty and the results container
   carried no live region, so a screen-reader user heard the search start and then
   silence. The completion now writes its announcement into an sr-only live line
   (data-bus-addr-live); the visible status line is still cleared, so nothing on
   screen changes. These tests drive the real completion path in a browser with the
   geocode and departures answers stubbed, and read the announcement back. */

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-bus-announce");
await build({ production: false, out: OUT, media: false, log: () => {} });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".avif": "image/avif" };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(OUT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, r));
const BASE = `http://127.0.0.1:${srv.address().port}`;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); srv.close(); });

/* One page whose network answers are stubbed: the geocode places any address at the
   first timetable stop's own coordinates (so a stop is always within a short walk),
   except an address containing "Nowhere", which it cannot place; departures answer
   one bus for every stop asked about. */
async function lookupPage() {
  const page = await browser.newPage();
  let stop = null;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/geocode") {
      const q = url.searchParams.get("q") || "";
      if (/nowhere/i.test(q) || !stop) return json({ results: { ok: false } });
      return json({ results: { ok: true, lat: stop.lat, lon: stop.lon, label: q, city: "Madison", state: "WI" } });
    }
    if (url.pathname === "/api/transit/departures") {
      const stops = {};
      for (const id of (url.searchParams.get("stops") || "").split(",").filter(Boolean)) {
        stops[id] = [{ trip: `t-${id}`, route: "80", headsign: "Example Park", time: new Date(Date.now() + 10 * 60_000).toISOString(), live: false }];
      }
      return json({ live: false, stops });
    }
    return json({});
  });
  await page.goto(BASE + "/explore/bus-routes/", { waitUntil: "load" });
  stop = await page.evaluate(() => {
    const island = document.querySelector("[data-bus-routes]")?.getAttribute("data-block");
    const data = JSON.parse(document.getElementById(`${island}-data`).textContent);
    return data.stops.find((s) => typeof s.lat === "number" && typeof s.lon === "number");
  });
  assert.ok(stop, "the page's data island carries a stop with coordinates");
  return page;
}

const liveText = (page) => page.evaluate(() => document.querySelector("[data-bus-addr-live]")?.textContent || "");
async function submitAndWait(page, expected) {
  await page.click("[data-bus-form] button[type=submit]");
  await page.waitForFunction((want) => document.querySelector("[data-bus-addr-live]")?.textContent === want, expected, { timeout: 15000 });
}

test("Q-1509: the built bus page carries an sr-only live line for the completion announcement", () => {
  const page = fs.readFileSync(path.join(OUT, "explore/bus-routes/index.html"), "utf8");
  assert.match(page, /<p class="sr-only" aria-live="polite" data-bus-addr-live><\/p>/, "the sr-only live line stands beside the visible status line");
  assert.match(page, /<div class="bus-status" aria-live="polite"><p data-bus-addr-status><\/p><\/div>/, "the visible status line is unchanged");
});

test("Q-1509: a placed address is announced when the lookup finishes", async () => {
  const page = await lookupPage();
  await page.fill("[data-bus-address]", "333 E Campus Mall, Madison, WI");
  await submitAndWait(page, "Bus results are ready for 1 address.");
  const cards = await page.evaluate(() => document.querySelectorAll("[data-bus-address-results] .bus-addrcard").length);
  assert.equal(cards, 1, "the result card stands when the announcement fires");
  const visible = await page.evaluate(() => document.querySelector("[data-bus-addr-status]").textContent);
  assert.equal(visible, "", "the visible status line is still cleared, as before — no visual change");
  await page.close();
});

test("Q-1509: a partly placed lookup announces how many were placed", async () => {
  const page = await lookupPage();
  const inputs = page.locator("[data-bus-address]");
  await inputs.nth(0).fill("333 E Campus Mall, Madison, WI");
  await inputs.nth(1).fill("1 Nowhere Lane, Madison, WI");
  await submitAndWait(page, "Bus results are ready for 1 of 2 addresses. The rest could not be placed — each one's card says what to check.");
  await page.close();
});

test("Q-1509: an unplaceable address is announced as not placed", async () => {
  const page = await lookupPage();
  await page.fill("[data-bus-address]", "1 Nowhere Lane, Madison, WI");
  await submitAndWait(page, "The address could not be placed. The result card says what to check.");
  await page.close();
});
