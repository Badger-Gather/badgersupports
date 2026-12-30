/* Icon insets, the Resources opening cards and the Ribbons panel (owner, 7 Dec 2026).
   Three faults arrived in one morning: the Resources opening cards fanned over each
   other and the section below; the Ribbons decoration layer sat wider than its panel,
   so ribbons floated on the page background; and the round badge in the site's pills
   sat 4px — sometimes 0px — from the pill's edge, which read as crowding wherever the
   pill stood (the Directions pill in Ribbons; an envelope pill ending "…lability").
   The standard is the site's own: the Find Us pill fix of 23 Nov 2026 gives its badge
   .5rem (var(--s1), 8px) of air on every side. These tests build the site, measure the
   shipped pages in a browser, and hold every badge pattern to that 8px, the Resources
   cards to an upright grid inside their band, and the ribbons to their panel. */

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local/test-build-icon-insets");
const MIN = 7.5; /* the standard is 8px (var(--s1)); half a pixel of rounding is allowed */

/* Media follows the run's contract: away from the laptop (check --no-media,
   NO_MEDIA=1 — the CI workflows) the build renders photos from their cached
   records or placeholders, the mode ops/build.mjs documents for tests. The
   photo originals live only in the laptop's local/, and a build that demands
   them there stops before any test in this file runs. */
await build({ production: false, out: OUT, media: process.env.NO_MEDIA !== "1", log: () => {} });

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".avif": "image/avif" };
/* Containment (Q-1446, CWE-22): a decoded URL path may name a file only under
   OUT; anything resolving outside OUT is refused, never served. */
function resolveUnderOut(p) {
  const f = path.resolve(OUT, "." + p);
  return f === OUT || f.startsWith(OUT + path.sep) ? f : null;
}
/* Cleanup (Q-1446): the server closes even when there is no browser to close
   (chromium.launch() rejected, so the assignment never happened) and even
   when browser.close() itself throws. */
async function closeBrowserAndServer(b, s) {
  try { if (b) await b.close(); }
  finally {
    if (s) await new Promise((r) => { try { s.close(() => r()); s.closeIdleConnections?.(); } catch { r(); } });
  }
}
const srv = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split("?")[0]); } catch { res.writeHead(400); return res.end("bad"); }
  if (p.endsWith("/")) p += "index.html";
  const f = resolveUnderOut(p);
  if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${srv.address().port}`;

const pages = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "index.html") pages.push("/" + path.relative(OUT, f).replace(/index\.html$/, "").replaceAll(path.sep, "/")); } };
walk(OUT);

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await closeBrowserAndServer(browser, srv); });

test("the test server is bound to loopback only", () => {
  assert.equal(srv.address().address, "127.0.0.1");
});

test("the test server refuses a path outside OUT", async () => {
  assert.equal(resolveUnderOut("/../package.json"), null);
  const res = await fetch(BASE + "/%2e%2e%2fpackage.json");
  assert.equal(res.status, 404);
  await res.text();
});

test("cleanup closes the server when browser launch failed (no browser)", async () => {
  let closed = false;
  const fakeSrv = { close(cb) { closed = true; if (cb) cb(); } };
  await closeBrowserAndServer(undefined, fakeSrv);
  assert.equal(closed, true);
});

test("cleanup closes the server even when browser.close() throws", async () => {
  let closed = false;
  const fakeSrv = { close(cb) { closed = true; if (cb) cb(); } };
  const fakeBrowser = { async close() { throw new Error("no browser"); } };
  await assert.rejects(() => closeBrowserAndServer(fakeBrowser, fakeSrv));
  assert.equal(closed, true);
});

/* Measure with animations off: an entrance move mid-flight is not the resting inset.
   A badge's size comes from its computed layout size, not its bounding rect, so a
   badge whose icon rotates when its panel opens (the expect list's plus, whose
   bounding box grows by root two) measures true; an icon whose size cannot be
   measured counts as a failure, never as a pass. */
async function measure(page, selector, iconSelector, sides) {
  return page.evaluate(([sel, isel, sd]) => {
    const out = [];
    for (const cont of document.querySelectorAll(sel)) {
      const icon = cont.querySelector(isel);
      if (!icon) continue;
      if (cont.getBoundingClientRect().width === 0) continue; /* a copy the page keeps hidden is not rendered at all */
      const cr = cont.getBoundingClientRect(), ir = icon.getBoundingClientRect(), cs = getComputedStyle(cont);
      const is = getComputedStyle(icon);
      const cx = ir.left + ir.width / 2, cy = ir.top + ir.height / 2, w = parseFloat(is.width), h = parseFloat(is.height);
      if (!w || !h) { out.push({ text: cont.textContent.trim().replace(/\s+/g, " ").slice(0, 40), bad: ["icon size unmeasurable"] }); continue; }
      const ins = {
        left: (cx - w / 2) - (cr.left + parseFloat(cs.borderLeftWidth)),
        right: (cr.right - parseFloat(cs.borderRightWidth)) - (cx + w / 2),
        top: (cy - h / 2) - (cr.top + parseFloat(cs.borderTopWidth)),
        bottom: (cr.bottom - parseFloat(cs.borderBottomWidth)) - (cy + h / 2),
      };
      out.push({ text: cont.textContent.trim().replace(/\s+/g, " ").slice(0, 40), bad: sd.filter((s) => ins[s] < 7.5).map((s) => `${s}=${ins[s].toFixed(1)}`) });
    }
    return out;
  }, [selector, iconSelector, sides]);
}

async function crawl(selector, iconSelector, sides) {
  const failures = [];
  let seen = 0;
  for (const p of pages) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(BASE + p, { waitUntil: "load" });
    await page.addStyleTag({ content: "* { animation: none !important; transition: none !important; }" });
    await page.waitForTimeout(120);
    const rows = await measure(page, selector, iconSelector, sides);
    seen += rows.length;
    for (const r of rows) if (r.bad.length) failures.push(`${p} "${r.text}": ${r.bad.join(", ")}`);
    await page.close();
  }
  return { seen, failures };
}

test("go and door pills keep 8px of air around their badge on every side", async () => {
  const { seen, failures } = await crawl(".go, .door-go", ".go-ic", ["left", "right", "top", "bottom"]);
  assert.ok(seen > 100, `expected the site's go pills, saw ${seen}`);
  assert.deepEqual(failures, []);
});

test("hub tags and the Drop In pill keep 8px of air around their badge", async () => {
  const hub = await crawl(".hub-tag", ".go-ic", ["right", "top", "bottom"]);
  assert.ok(hub.seen >= 3, `expected the hub tags, saw ${hub.seen}`);
  assert.deepEqual(hub.failures, []);
  const drop = await crawl(".drop", ".go-ic", ["left", "top", "bottom"]);
  assert.ok(drop.seen >= 1, `expected the Drop In pill, saw ${drop.seen}`);
  assert.deepEqual(drop.failures, []);
});

test("a details row's round icon keeps 8px from the row's right edge", async () => {
  const { seen, failures } = await crawl("details:has(> summary)", "summary svg", ["right"]);
  assert.ok(seen > 10, `expected the site's details rows, saw ${seen}`);
  assert.deepEqual(failures, []);
});

test("the Resources opening cards stand upright in a grid inside their band", async () => {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    await page.goto(BASE + "/resources/", { waitUntil: "load" });
    await page.addStyleTag({ content: "* { animation: none !important; transition: none !important; }" });
    await page.waitForTimeout(200);
    const d = await page.evaluate(() => {
      const band = document.querySelector(".res-float").closest(".pagehead").getBoundingClientRect();
      const cards = [...document.querySelectorAll(".res-float .res-card")].map((c) => {
        const r = c.getBoundingClientRect();
        return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, transform: getComputedStyle(c).transform };
      });
      const overlap = [];
      for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++)
        if (cards[i].x < cards[j].right && cards[j].x < cards[i].right && cards[i].y < cards[j].bottom && cards[j].y < cards[i].bottom) overlap.push(`${i}/${j}`);
      return { bandBottom: band.bottom, cards, overlap };
    });
    assert.ok(d.cards.length >= 3, `expected the resource cards at ${width}px, saw ${d.cards.length}`);
    for (const c of d.cards) {
      assert.equal(c.transform, "none", `a card is tilted at ${width}px`);
      assert.ok(c.bottom <= d.bandBottom + 1, `a card spills below its band at ${width}px`);
    }
    assert.deepEqual(d.overlap, [], `cards overlap at ${width}px`);
    await page.close();
  }
});

/* The ribbons row steps aside on a phone (blocks.css: the row is display:none
   at 860px and under), so a hidden ribbon measures {0,0} — and a {0,0} rect is
   not a position: measured against an inset panel it reads as "outside" a
   panel the ribbon is not rendered in at all. The rule this test holds: a
   genuinely hidden element (display:none or visibility:hidden on it or any
   ancestor, or no client rects) is not measured; anything rendered is
   measured where it stands; and the page must not scroll sideways in any
   state — as loaded, and again after the page's own interactions (the menu
   opened, every collapsed section expanded) have revealed what they reveal,
   because content an interaction reveals is rendered content and is measured
   like any other. */
function ribbonsState() {
  const rendered = (el) => {
    if (!el.getClientRects().length) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    }
    return true;
  };
  const panel = document.querySelector(".pagehead-ribbons").closest(".pagehead").querySelector(".wrap").getBoundingClientRect();
  const ribbons = [...document.querySelectorAll(".pagehead-ribbons .ribbon-art")].map((r) => {
    const b = r.getBoundingClientRect();
    return { left: b.left, right: b.right, rendered: rendered(r) };
  });
  return { panel: { left: panel.left, right: panel.right }, ribbons, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
}

/* Mark every element rendered in the as-loaded state, so the post-interaction
   pass can tell what the interaction revealed. A data attribute does not
   affect layout. */
function markRendered() {
  const rendered = (el) => {
    if (!el.getClientRects().length) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    }
    return true;
  };
  for (const el of document.querySelectorAll("body *")) if (rendered(el)) el.setAttribute("data-was-rendered", "1");
}

/* Open the page's own reveals the way a visitor does, one kind at a time:
   each collapsed section through its summary, then the menu through its
   toggle. The two are measured as separate states because the page closes
   its menu when a click lands outside it — a single combined pass would
   measure the menu already closed and miss what it revealed. Only rendered
   controls are pressed; a control the page keeps hidden at this width stays
   unpressed. */
function expandSections() {
  const rendered = (el) => {
    if (!el.getClientRects().length) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    }
    return true;
  };
  for (const d of document.querySelectorAll("details:not([open])")) {
    const s = d.querySelector(":scope > summary");
    if (s && rendered(s)) s.click();
  }
}

function openMenu() {
  const rendered = (el) => {
    if (!el.getClientRects().length) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    }
    return true;
  };
  const toggle = document.querySelector("[data-menu-toggle]");
  if (toggle && rendered(toggle) && toggle.getAttribute("aria-expanded") !== "true") toggle.click();
}

/* Elements an interaction revealed, with their horizontal extent. An element
   inside a container that clips or scrolls horizontally by design is
   contained by that container and is not reported; the page-level scroll
   assertion remains the measure for everything else. Containment is judged
   from the ancestors only: an element's own overflow clips its content,
   never its own box. */
function newlyRevealedOverflow() {
  const rendered = (el) => {
    if (!el.getClientRects().length) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
    }
    return true;
  };
  const contained = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
    }
    return false;
  };
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.hasAttribute("data-was-rendered") || !rendered(el) || contained(el)) continue;
    const b = el.getBoundingClientRect();
    if (b.left < -1 || b.right > window.innerWidth + 1)
      out.push(`${el.tagName.toLowerCase()}.${(el.getAttribute("class") || "").split(" ")[0]} ${Math.round(b.left)}..${Math.round(b.right)} of ${window.innerWidth}`);
  }
  return out;
}

function assertRibbonsState(d, width, state) {
  assert.ok(d.ribbons.length >= 3, `expected the ribbons in the page at ${width}px (${state})`);
  const shown = d.ribbons.filter((r) => r.rendered);
  if (width > 860) assert.ok(shown.length >= 3, `expected the ribbons rendered at ${width}px (${state}), saw ${shown.length}`);
  for (const r of shown) assert.ok(r.left >= d.panel.left - 1 && r.right <= d.panel.right + 1, `a ribbon sits outside the panel at ${width}px (${state}): ${JSON.stringify(r)} vs panel ${JSON.stringify(d.panel)}`);
  assert.equal(d.scrollW, d.innerW, `the page scrolls sideways at ${width}px (${state})`);
}

test("the Ribbons decoration stays inside its panel and the page does not scroll sideways", async () => {
  for (const width of [1568, 1440, 1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    await page.goto(BASE + "/initiatives/ribbons/", { waitUntil: "load" });
    await page.addStyleTag({ content: "* { animation: none !important; transition: none !important; }" });
    await page.waitForTimeout(200);
    assertRibbonsState(await page.evaluate(ribbonsState), width, "as loaded");
    await page.evaluate(markRendered);
    await page.evaluate(expandSections);
    await page.waitForTimeout(120);
    assertRibbonsState(await page.evaluate(ribbonsState), width, "after expanding the page's sections");
    assert.deepEqual(await page.evaluate(newlyRevealedOverflow), [], `content revealed by expanding sections overflows at ${width}px`);
    await page.evaluate(markRendered);
    await page.evaluate(openMenu);
    await page.waitForTimeout(120);
    assertRibbonsState(await page.evaluate(ribbonsState), width, "after opening the menu");
    assert.deepEqual(await page.evaluate(newlyRevealedOverflow), [], `content revealed by opening the menu overflows at ${width}px`);
    await page.close();
  }
});
