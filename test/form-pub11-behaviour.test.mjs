/* PUB-11 behavioural regression: the send is claimed and the fields lock
   BEFORE the state check is awaited, so during that wait no second press can
   send again and no edit can change what is sent — the body and the
   confirmation describe the same answers.
   Form chosen: email-list (/forms/email-list/) — non-stepped (2 sections,
   1 question), no uploads, no captcha, one plain email answer field named
   "email"; its action is /api/forms/email-list/submit.
   The state check runs under deadline()'s 15s default (fetch-timeout.js);
   the held check below is released within about a second of being held. */

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-form-pub11-behaviour");
await build({ production: false, out: OUT, media: false, log: () => {} });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".avif": "image/avif" };

/* The forms API, held and released by the test: stateMode "hold" queues the
   state answers until releaseState() flushes them with the given body;
   otherwise the state answer is immediate. Every POST body is recorded. */
let stateMode = "open";
let stateBody = { state: "open" };
let heldState = [];
let stateRequests = 0;
const posts = [];
const releaseState = (body) => {
  stateBody = body;
  stateMode = "open";
  const waiters = heldState;
  heldState = [];
  for (const res of waiters) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }
};

const srv = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/api/forms/email-list/state") {
    stateRequests++;
    if (stateMode === "hold") { heldState.push(res); return; }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(stateBody));
  }
  if (p === "/api/forms/email-list/submit" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      posts.push(JSON.parse(raw));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, ref: "TEST-REF" }));
    });
    return;
  }
  let f = path.join(OUT, p.endsWith("/") ? p + "index.html" : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, r));
const BASE = `http://127.0.0.1:${srv.address().port}`;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); srv.close(); });

async function openForm(t) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/forms/email-list/`, { waitUntil: "load" });
  await page.waitForSelector("form[data-form] [data-submit]");
  return { ctx, page };
}

test("a second press and an edit during the held state check change nothing (PUB-11)", async () => {
  posts.length = 0;
  stateRequests = 0;
  stateMode = "hold";
  const { ctx, page } = await openForm();
  const field = page.locator('form[data-form] input[name="email"]');
  await field.fill("first@example.org");
  /* Filling the first answer arms the state watch; its first check is the
     one the server is holding. */
  await page.waitForTimeout(300);
  assert.ok(stateRequests >= 1, "the armed watch's first state check reached the server and is held");
  await page.click("form[data-form] [data-submit]");
  /* While the check is held: a second submission invoked directly (a
     disabled button cannot be clicked, which is itself part of the
     protection, but the handler must hold on its own), and a real attempt
     to change the answer. */
  await page.evaluate(() => document.querySelector("form[data-form]").requestSubmit());
  await field.fill("edited@example.org", { timeout: 3000 }).catch(() => {});
  assert.equal(await field.inputValue(), "first@example.org", "the locked form keeps the answer that was there when Send was pressed");
  releaseState({ state: "open" });
  await page.waitForSelector("[data-form-done]", { timeout: 15000 });
  const panelText = await page.locator("[data-form-done]").innerText();
  assert.equal(posts.length, 1, `exactly one POST was sent (got ${posts.length})`);
  assert.equal(posts[0].email, "first@example.org", "the sent body carries the answer as it stood at Send, not the attempted edit");
  assert.ok(panelText.includes("first@example.org"), "the confirmation shows that same answer");
  assert.ok(!panelText.includes("edited@example.org"), "the confirmation never shows the attempted edit");
  await ctx.close();
});

test("a plain send with no interference sends once and confirms what was filled (PUB-11 control)", async () => {
  posts.length = 0;
  stateMode = "open";
  stateBody = { state: "open" };
  const { ctx, page } = await openForm();
  await page.locator('form[data-form] input[name="email"]').fill("plain@example.org");
  await page.click("form[data-form] [data-submit]");
  await page.waitForSelector("[data-form-done]", { timeout: 15000 });
  const panelText = await page.locator("[data-form-done]").innerText();
  assert.equal(posts.length, 1, `exactly one POST was sent (got ${posts.length})`);
  assert.equal(posts[0].email, "plain@example.org");
  assert.ok(panelText.includes("plain@example.org"), "the confirmation matches the filled value");
  await ctx.close();
});

test("a form closed during the held check sends nothing (PUB-11 safeguard preserved)", async () => {
  posts.length = 0;
  stateMode = "hold";
  const { ctx, page } = await openForm();
  await page.locator('form[data-form] input[name="email"]').fill("closed@example.org");
  await page.waitForTimeout(300);
  await page.click("form[data-form] [data-submit]");
  releaseState({ state: "closed", closedMessage: "This form is closed." });
  await page.waitForTimeout(700);
  assert.equal(posts.length, 0, `no POST was sent once the check said closed (got ${posts.length})`);
  await ctx.close();
});
