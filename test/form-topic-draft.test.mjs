/* The request pages name a topic in the address (?topic=<value>, REFINE-31) and the
   request forms keep an on-device draft of a previous visit's answers. The draft
   restore ran after the address seeding and silently replaced the named topic
   with the draft's older one: a reader who followed "Request This Workshop" for
   Navigating Housing was presented with a form whose topic said Building a
   Support Network, because an earlier visit's draft held that topic. These tests
   drive the real forms in a browser: the address-named topic must stand after a
   draft restore, and the draft's other answers must survive beside it. */

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-form-topic-draft");
await build({ production: false, out: OUT, media: false, log: () => {} });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".avif": "image/avif" };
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

const checkedValues = (page) => page.evaluate(() => [...document.querySelectorAll("input:checked")].map((i) => i.value));

/* Visit a form in a fresh context (no device draft) and read its checked boxes. */
async function freshChecked(url) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: "load" });
  await page.waitForTimeout(700);
  const values = await checkedValues(page);
  await ctx.close();
  return values;
}

/* In one context: open the form under topic A, type an answer so a draft is kept,
   wait until the draft record on the device provably holds topic A and the typed
   answer, then follow topic B's link and read what the form presents. */
async function draftThenLink(formPath, topicA, topicB) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}${formPath}?topic=${topicA}`, { waitUntil: "load" });
  await page.waitForTimeout(700);
  /* The first text control in these forms is the anti-spam honeypot (name begins
     "_"); it is never drafted. Fill the first real answer field instead. */
  const first = page.locator('form input[type=text]:not([name^="_"]), form input[type=email]').first();
  const fieldName = await first.getAttribute("name");
  await first.fill("Avery Example");
  await page.waitForFunction(
    ([key, a]) => {
      const k = Object.keys(localStorage).find((x) => x.includes(key));
      if (!k) return false;
      const raw = localStorage.getItem(k) || "";
      return raw.includes(a) && raw.includes("Avery Example");
    },
    [formPath.split("/")[2], topicA],
    { timeout: 15000 },
  );
  await page.goto(`${BASE}${formPath}?topic=${topicB}`, { waitUntil: "load" });
  await page.waitForTimeout(700);
  const values = await checkedValues(page);
  const typed = await page.locator(`form input[name="${fieldName}"]`).first().inputValue().catch(() => null);
  await ctx.close();
  return { values, typed };
}

test("a topic named in the address is preselected on a first visit", async () => {
  assert.deepEqual(await freshChecked("/forms/workshop-request/?topic=housing"), ["housing"]);
  assert.deepEqual(await freshChecked("/forms/workshop-request/"), []);
  assert.deepEqual(await freshChecked("/forms/program-request/?topic=volunteer_training"), ["volunteer_training"]);
});

test("a saved draft does not displace the topic the address names (workshop form)", async () => {
  const { values, typed } = await draftThenLink("/forms/workshop-request/", "support_network", "housing");
  assert.ok(values.includes("housing"), `the address-named topic stands after the draft restore (got ${JSON.stringify(values)})`);
  assert.equal(typed, "Avery Example", "the draft's typed answers survive beside it");
});

test("a saved draft does not displace the topic the address names (program form)", async () => {
  const { values } = await draftThenLink("/forms/program-request/", "peer_support_group", "volunteer_training");
  assert.ok(values.includes("volunteer_training"), `the address-named request type stands after the draft restore (got ${JSON.stringify(values)})`);
});
