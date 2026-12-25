/* Accessibility and the real form in a real browser, against the running local site.
 *
 *   BASE=http://127.0.0.1:8911 node ops/a11y.mjs
 *
 * 1. axe-core (WCAG 2.0–2.2 A and AA rules) on every built page at 1280, 390 and 320 wide, with the
 *    browser's clock held one minute after the first listed event ends, so ended and coming events are
 *    both on the page whatever the hour; then every page with events again, held after its last one
 *    ends, so every event view is measured ended. A page whose clock is not the held one, or a run
 *    with no ended or no coming event in it, fails. On each page held after its last event, an ended row's
 *    "Ended" sits after a dot on a desktop and starts its own line, with no dot, on a phone.
 * 2. Keyboard: the first Tab reaches the skip link (found by its target, since its words are editable).
 * 3. The workshop request, filled in and sent with JavaScript on: a mistake is announced and
 *    focused, the corrected form sends, and the confirmation shows a reference.
 * 4. The programming feedback form: choosing a category opens only that branch.
 * 5. The same workshop request with JavaScript off: the server's reply is a page, not JSON.
 * 6. No page carries the same id twice: an in-page link goes to the first element with its id,
 *    so a card wearing a section's id takes the link to the wrong place (audit PUB-04,
 *    30 November 2026). axe does not look for this — its duplicate-id rule is best-practice only.
 * 7. Bus Routes: every address row the visitor adds keeps a label tied to its field, and taking
 *    a row away leaves the keyboard somewhere inside the form, not back at the top of the page
 *    (audit PUB-01 and PUB-02, 30 November 2026).
 * 8. Loading a page moves nothing: on the production build — the one that carries the
 *    development notice, which the prototype build never draws — no page load may move the
 *    keyboard on its own (audit PUB-03, 30 November 2026). The notice is measured as it ships:
 *    a production build of the site as it stands, fed a fictional Connect list, served from a
 *    folder of its own, so the run's own build is untouched.
 * Uses fictional answers only.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { chromium } from "playwright";
import { finish } from "./finish.mjs";
import { build } from "./build.mjs";
import { readFeedRules } from "./connect-feed.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://127.0.0.1:8899";
const AXE = fs.readFileSync(path.join(ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
const report = JSON.parse(fs.readFileSync(path.join(ROOT, ".build/report.json"), "utf8"));
const PAGES = report.pages.map((p) => p.path);
const results = [];
const fail = (what) => results.push({ ok: false, what });
const pass = (what) => results.push({ ok: true, what });

const browser = await chromium.launch();

/* "Ended" is decided in the browser (src/client/schedule.js) against its own clock, so the clock is
   held at a moment taken from the events the pages list, never the hour the suite happens to run.
   MARKED must stay the selector schedule.js marks with; the check below fails when they part. */
const MARKED = ".ev[data-ends], .evcard[data-ends]";
(fs.readFileSync(path.join(ROOT, "src/client/schedule.js"), "utf8").includes(`"${MARKED}"`) ? pass : fail)(`axe: the events measured as ended are the ones src/client/schedule.js marks (${MARKED})`);
const ENDS = new Map();
const IDS = new Map();
{
  const parser = await browser.newPage();
  for (const p of PAGES) {
    const html = await (await fetch(BASE + p)).text();
    ENDS.set(p, await parser.evaluate(([h, sel]) => [...new DOMParser().parseFromString(h, "text/html").querySelectorAll(sel)].map((e) => Date.parse(e.dataset.ends)), [html, MARKED]));
    /* Every id the page carries, for the duplicate check below: an empty id names nothing
       and no link can go to it, so only real ids are counted. */
    IDS.set(p, await parser.evaluate((h) => [...new DOMParser().parseFromString(h, "text/html").querySelectorAll("[id]")].map((e) => e.id).filter(Boolean), html));
  }
  await parser.close();
}
for (const p of PAGES) {
  const seen = new Set(), twice = new Set();
  for (const id of IDS.get(p)) (seen.has(id) ? twice : seen).add(id);
  (twice.size ? fail : pass)(`duplicate ids ${p}: ${twice.size ? [...twice].map((id) => `"${id}" ×${IDS.get(p).filter((x) => x === id).length}`).join(", ") : `all ${seen.size} ids used once`}`);
}
const listed = [...ENDS.values()].flat();
const MIXED = listed.length ? Math.min(...listed) + 60_000 : null;
const iso = (ms) => new Date(ms).toISOString();
const held = { pages: 0, onClock: 0, ended: 0, coming: 0, off: [] };

/* One axe run: the page loaded with its clock held at `at`; returns its violations and what it measured. */
async function axeAt(p, width, at) {
  // bypassCSP lets the harness inject axe; the page itself is served with its real policy,
  // which the other checks below run under.
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, bypassCSP: true });
  const page = await ctx.newPage();
  if (at != null) await page.clock.setFixedTime(at);
  await page.goto(BASE + p, { waitUntil: "networkidle" });
  const seen = await page.evaluate((sel) => ({ now: Date.now(), events: document.querySelectorAll(sel).length, ended: [...document.querySelectorAll(sel)].filter((e) => e.classList.contains("is-past")).length }), MARKED);
  // axe cannot read colour through a background image, so the paper textures (tokens.css,
  // "paper") are taken off and each light ground is darkened to the texture's darkest
  // measured tone (each channel x .950): the worst case a line of text can sit on. A coloured
  // block loses only its texture, which leaves its flat accent, the lightest case under cream.
  await page.addStyleTag({ content: "*, *::before, *::after { background-image: none !important; }" });
  await page.evaluate(() => {
    const root = document.documentElement;
    for (const name of ["--ground", "--paper-deep", "--red-wash", "--peer-wash", "--craft-wash", "--workshops-wash"]) {
      const hex = getComputedStyle(root).getPropertyValue(name).trim().match(/^#([0-9a-f]{6})$/i);
      if (!hex) continue;
      const dim = [0, 2, 4].map((i) => Math.round(parseInt(hex[1].slice(i, i + 2), 16) * 0.95).toString(16).padStart(2, "0"));
      root.style.setProperty(name, "#" + dim.join(""));
    }
  });
  await page.addScriptTag({ content: AXE });
  // every element a rule failed is named, so a faded row reads as the row, not its first word
  const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}× ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`));
  await ctx.close();
  return { violations, ...seen };
}

const report1 = (label, r) => (r.violations.length ? fail(`axe ${label}: ${r.violations.join(" | ")}`) : pass(`axe ${label}`));

for (const p of PAGES) {
  for (const width of [1280, 390, 320]) {
    const r = await axeAt(p, width, MIXED);
    held.pages++;
    if (r.now === MIXED) held.onClock++; else held.off.push(`${p} @${width} read ${r.now == null ? "nothing" : iso(r.now)}`);
    held.ended += r.ended;
    held.coming += r.events - r.ended;
    report1(`${p} @${width}`, r);
  }
}
(MIXED != null && held.onClock === held.pages ? pass : fail)(`axe: every page judged "ended" at the held clock, ${MIXED == null ? "none (no page lists an event)" : iso(MIXED)}: ${held.onClock} of ${held.pages} page loads${held.off.length ? `; not held: ${held.off.slice(0, 3).join("; ")}` : ""}`);
(held.ended > 0 && held.coming > 0 ? pass : fail)(`axe: ended and coming events both measured at the held clock: ${held.ended} ended, ${held.coming} coming, over ${held.pages} page loads`);

/* Every event view once more with each of its events ended: a page held a minute after its own last one. */
const withEvents = PAGES.filter((p) => ENDS.get(p).length);
for (const p of withEvents) {
  const at = Math.max(...ENDS.get(p)) + 60_000;
  for (const width of [1280, 390, 320]) {
    const r = await axeAt(p, width, at);
    (r.now === at && r.events > 0 && r.ended === r.events ? pass : fail)(`axe, all ended: ${p} @${width} held at ${iso(at)}, ${r.ended} of ${r.events} events ended${r.now === at ? "" : ` (the page read ${iso(r.now)})`}`);
    report1(`${p} @${width}, all ended`, r);
  }
}
(withEvents.length ? pass : fail)(`axe, all ended: ${withEvents.length} of ${PAGES.length} pages list events`);

/* An ended row's "Ended": on a desktop it sits after a dot in the row's sign-up cell; on a phone, where the row is one
   column and the cell wraps, it starts its own line with no dot. Each page with events is held a minute after its own
   last one, so every listed row is ended and every one is measured. An ended row hides its Drop in, so the pages' cells
   hold "Ended" alone; the first row of each page is measured again with its sign-up words ("Sign-Up Needed") put back. */
{
  const words = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")).text["schedule.signup.link"].text;
  const seen = { rows: 0, worded: 0, wrong: [], unmeasured: [] };
  const counts = {};
  for (const p of withEvents) {
    const at = Math.max(...ENDS.get(p)) + 60_000;
    for (const width of [1280, 390, 320]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      await page.clock.setFixedTime(at);
      await page.goto(BASE + p, { waitUntil: "networkidle" });
      const r = await page.evaluate((words) => {
        const measure = (ev) => {
          const tag = ev.querySelector(".ended-tag");
          const box = tag?.getClientRects()[0];
          if (!box) return { shown: false };
          const cell = tag.parentElement;
          const start = cell.getBoundingClientRect().left + parseFloat(getComputedStyle(cell).paddingLeft);
          return { shown: true, dot: getComputedStyle(tag, "::before").content, lineStart: Math.abs(box.left - start) < 1 };
        };
        const ended = [...document.querySelectorAll(".ev.is-past")];
        const rows = ended.map(measure);
        let worded = null;
        if (ended[0]) {
          ended[0].querySelector(".ended-tag").before(document.createTextNode(words));
          worded = measure(ended[0]);
        }
        return { listed: document.querySelectorAll(".ev[data-ends]").length, rows, worded };
      }, words);
      await ctx.close();
      const phone = width <= 860;
      const judge = (x, what) => {
        const ok = phone ? x.dot === "none" && x.lineStart : x.dot === '"·"';
        if (!ok) seen.wrong.push(`${p} @${width}${what}: dot ${x.dot}${phone ? `, ${x.lineStart ? "starts a line" : "mid-line"}` : ""}`);
      };
      const shown = r.rows.filter((x) => x.shown);
      counts[width] = (counts[width] || 0) + shown.length;
      if (shown.length !== r.listed) seen.unmeasured.push(`${p} @${width}: ${shown.length} of ${r.listed} rows`);
      for (const x of shown) { seen.rows++; judge(x, ""); }
      if (r.worded?.shown) { seen.worded++; judge(r.worded, ` with "${words}"`); }
    }
  }
  (seen.rows && seen.worded && !seen.wrong.length && !seen.unmeasured.length ? pass : fail)(
    `ended rows: "· Ended" on a desktop, "Ended" on its own line with no dot on a phone — ${Object.entries(counts).map(([w, n]) => `${n} rows at ${w}`).join(", ")}, ${seen.worded} with sign-up words${seen.wrong.length ? `; wrong: ${[...new Set(seen.wrong)].slice(0, 4).join("; ")} (${seen.wrong.length})` : ""}${seen.unmeasured.length ? `; not measured: ${seen.unmeasured.join("; ")}` : ""}`);
}

{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => ({ skip: document.activeElement?.matches("a.skip[href='#main']"), text: document.activeElement?.textContent?.trim() }));
  (first.skip ? pass : fail)(`first Tab reaches the skip link (got "${first.text}")`);
  await ctx.close();
}

/* Bus Routes, the address rows (audit PUB-01 and PUB-02, 30 November 2026): the two rows the
   page is drawn with are labelled by the renderer; a row the visitor adds is cloned by
   src/client/bus-routes.js, and what the clone keeps is that script's own doing. Adding two
   rows, every field must still have a label whose `for` is the field's own id; and taking a
   row away while its Remove button holds the keyboard must leave the keyboard inside the
   form — a focused element taken out of the page drops it to <body>, and the next Tab starts
   again from the skip link. */
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + "/explore/bus-routes/", { waitUntil: "networkidle" });
  await page.click("[data-bus-add]");
  await page.click("[data-bus-add]");
  await page.waitForFunction(() => document.querySelectorAll("[data-bus-row]").length === 4);
  const rows = await page.evaluate(() => [...document.querySelectorAll("[data-bus-row]")].map((row) => {
    const input = row.querySelector("[data-bus-address]");
    const label = row.querySelector("label");
    return { words: label?.textContent?.trim(), id: input?.id || "", for: label?.htmlFor || "", control: !!label && label.control === input };
  }));
  const unlabelled = rows.filter((r) => !r.id || r.for !== r.id || !r.control);
  const duplicated = rows.filter((r, idx) => r.id && rows.findIndex((x) => x.id === r.id) !== idx);
  (rows.length === 4 && !unlabelled.length && !duplicated.length ? pass : fail)(
    `bus routes: every address row is labelled after adding rows — ${rows.map((r) => `"${r.words}" (id "${r.id}", label for "${r.for}")`).join(", ")}${unlabelled.length ? `; unlabelled: ${unlabelled.map((r) => `"${r.words}"`).join(", ")}` : ""}${duplicated.length ? `; duplicate ids: ${duplicated.map((r) => `"${r.id}"`).join(", ")}` : ""}`);
  await page.locator("[data-bus-row]").nth(1).locator("[data-bus-remove]").focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("[data-bus-row]").length === 3);
  const after = await page.evaluate(() => {
    const a = document.activeElement;
    return { inside: !!a?.closest?.("[data-bus-form]"), what: a ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ""}${a.getAttribute?.("aria-label") ? ` "${a.getAttribute("aria-label")}"` : ""}` : "nothing" };
  });
  (after.inside ? pass : fail)(`bus routes: removing an address row leaves the keyboard inside the form (it fell to ${after.what})`);
  await ctx.close();
}

/* The development notice, measured as it ships (audit PUB-03, 30 November 2026). The notice is
   drawn only on a production build, and a production build reads its events, resources, team
   and wall from Connect — so the build below is fed a fictional Connect, the same shape
   test/live-content.test.mjs feeds it: no events, the sample resource list, nobody on the
   team, no wall notes. It is built into a scratch folder under local/ — the build will not
   write outside the project — and served from there; the run's own build and server are
   untouched, and the folder is taken away again at the end. On each page the keyboard is
   watched for a moment after the page arrives: nothing the visitor did not ask for may
   take it. */
{
  fs.mkdirSync(path.join(ROOT, "local"), { recursive: true });
  const out = fs.mkdtempSync(path.join(ROOT, "local", "a11y-production-"));
  const resources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8")).resources;
  const reply = {
    publicEvents: { ok: true, schema: 1, events: [], weekly: [] },
    publicResourceExport: { ok: true, schema: 1, resources },
    publicTeam: { ok: true, schema: "bss.team/1", people: [] },
    publicWallNotes: { ok: true, schema: "bss.wall/1", notes: [] },
  };
  const feedCfg = {
    url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40),
    fetch: async (u, init) => {
      if (init?.method === "GET") return new Response(null, { status: 404 });
      return { json: async () => structuredClone(reply[JSON.parse(init.body).action] || { ok: false }) };
    },
  };
  const rules = readFeedRules(ROOT);
  const built = await build({ production: true, connectConfig: feedCfg, feedRules: { ...rules, exports: { ...rules.exports, team: true, wall: true } }, out, serverDir: path.join(out, "_server"), media: false, today: report.today }).catch((e) => ({ failed: e.message }));
  if (built.failed) {
    fail(`development notice: the production build the check measures did not build (${built.failed})`);
  } else {
    const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain", ".xml": "application/xml", ".woff2": "font/woff2" };
    const server = http.createServer((req, res) => {
      // A malformed percent escape makes decodeURIComponent throw; uncaught,
      // that killed the whole audit. Answer 400 and keep auditing.
      let p;
      try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); }
      catch { res.writeHead(400); res.end(); return; }
      // The build writes the gated staff client under _server/ inside this
      // folder (ops/build.mjs, staff-client): the application serves those
      // modules only behind a staff session, so this unauthenticated
      // listener never serves them.
      const norm = path.posix.normalize(p);
      if (norm === "/_server" || norm.startsWith("/_server/")) { res.writeHead(404); res.end(); return; }
      const file = path.join(out, norm.endsWith("/") || !path.extname(norm) ? path.join(norm, "index.html") : norm);
      if (!(file === out || file.startsWith(out + path.sep)) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    const prod = `http://127.0.0.1:${server.address().port}`;
    for (const p of ["/", "/initiatives/housing-hub/"]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(prod + p, { waitUntil: "networkidle" });
      await page.waitForTimeout(1500);
      const seen = await page.evaluate(() => {
        const notice = document.querySelector("[data-dev-notice]");
        const a = document.activeElement;
        return { notice: !!notice, open: !!notice?.open, taken: !!a?.closest?.("[data-dev-notice]"), what: a ? `${a.tagName.toLowerCase()}${a.textContent?.trim() ? ` "${a.textContent.trim().slice(0, 30)}"` : ""}` : "nothing" };
      });
      (!seen.taken ? pass : fail)(`development notice ${p}: loading the page leaves the keyboard where it was${seen.notice ? ` (the notice ${seen.open ? "showed" : "did not show"})` : " (no notice on the page)"}${seen.taken ? ` — it was taken to ${seen.what} inside the notice` : ""}`);
      await ctx.close();
    }
    server.close();
  }
  fs.rmSync(out, { recursive: true, force: true });
}

/* A long form is walked a section at a time with JavaScript on: bring a question's step up
   before filling it. A no-op when the question is already on screen, as on a short form. */
const show = async (page, selector) => {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const sec = el?.closest("[data-section]");
    if (!sec || sec.getClientRects().length) return;
    document.querySelector(`[data-step-link="${sec.dataset.section}"]`)?.click();
  }, selector).catch(() => {});
};

/* The workshop form asks for its dates at least 14 days ahead — its stated rule, checked
   as stated since WF89-36 — so the three choices are counted from the day the suite runs.
   They were fixed dates once; the calendar went past them, and the corrected send was then
   refused for its dates and showed no reference, though the form itself was sound. */
const optionDate = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T18:00`;
};
const OPTION_DATES = [[1, optionDate(21)], [2, optionDate(22)], [3, optionDate(23)]];

/* Send stands only on the Check your answers step (UX placement audit, finding 4,
   16 Nov 2026): bring that step up, then press Send. */
const pressSend = async (page) => {
  await page.evaluate(() => {
    const submit = document.querySelector("[data-submit]");
    if (submit && submit.hidden) document.querySelector('[data-step-link="__review"]')?.click();
  });
  await page.click("[data-submit]");
};

{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/forms/workshop-request/", { waitUntil: "networkidle" });
  await page.fill("#f-name", "Avery Example");
  await page.fill("#f-email", "avery@example");
  await pressSend(page);
  const summaryFocused = await page.evaluate(() => document.activeElement?.matches("[data-error-summary]"));
  const emailError = await page.textContent("#e-email").catch(() => null);
  (summaryFocused && emailError ? pass : fail)(`a mistake is listed, focused and named beside its field ("${emailError}")`);
  await page.fill("#f-email", "avery@example.org");
  await page.fill("#f-affiliation", "Example Hall Council");
  await page.fill("#f-attendees", "25");
  await show(page, "#f-topics");
  await page.check("#f-topics");
  await show(page, "#f-option_1");
  for (const [i, d] of OPTION_DATES) await page.fill(`#f-option_${i}`, d);
  await page.fill("#f-location", "Example Hall lounge");
  await page.check("#f-projection");
  await show(page, "#f-group_notes");
  await page.fill("#f-group_notes", "First workshop for the group.");
  await page.fill("#f-access_needs", "None known.");
  await pressSend(page);
  await page.waitForSelector("[data-form-done]", { timeout: 5000 }).catch(() => {});
  const ref = await page.textContent("[data-form-done] .ref").catch(() => null);
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  (ref && /^WR-/.test(ref) && focused === "H2" ? pass : fail)(`the corrected form sends; confirmation focused with reference ${ref}`);
  (errors.length ? fail : pass)(`no script errors on the form${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await ctx.close();
}

{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + "/forms/programming-feedback/", { waitUntil: "networkidle" });
  const visible = async () => page.$$eval("[data-section]", (els) => els.filter((e) => !e.hidden).map((e) => e.dataset.section));
  const before = await visible();
  await page.check('input[name="category"][value="craft"]');
  const after = await visible();
  (before.join() === "start" && after.join() === "start,craft" ? pass : fail)(`branching: [${before}] then [${after}] after choosing craft`);
  await ctx.close();
}

{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(BASE + "/forms/workshop-request/");
  // Every field filled; the address passes the browser's own email check but not the server's,
  // so the browser sends and the server has to answer with a page.
  await page.fill("#f-name", "Avery Example");
  await page.fill("#f-email", "avery@example");
  await page.fill("#f-affiliation", "Example Hall Council");
  await page.fill("#f-attendees", "25");
  await page.check("#f-topics");
  for (const [i, d] of OPTION_DATES) await page.fill(`#f-option_${i}`, d);
  await page.fill("#f-location", "Example Hall lounge");
  await page.check("#f-projection");
  await page.fill("#f-group_notes", "First workshop for the group.");
  await page.fill("#f-access_needs", "None known.");
  await Promise.all([page.waitForNavigation(), page.click("[data-submit]")]);
  const title = await page.textContent(".error-summary h2").catch(() => "");
  const kept = await page.inputValue("#f-affiliation").catch(() => "");
  (title.includes("Unable to send yet") && kept === "Example Hall Council" ? pass : fail)(`without JavaScript the server returns the form with the error and every answer kept ("${title}")`);
  await page.fill("#f-email", "avery@example.org");
  await Promise.all([page.waitForNavigation(), page.click("[data-submit]")]);
  const ref = await page.textContent("[data-form-done] .ref").catch(() => null);
  (ref && /^WR-/.test(ref) ? pass : fail)(`without JavaScript the corrected form sends (reference ${ref})`);
  await ctx.close();
}

await browser.close();
for (const r of results) console.log(`${r.ok ? "  ok  " : "  FAIL"} ${r.what}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `a11y: ${failed} of ${results.length} failed` : `a11y: all ${results.length} passed`);
finish(failed ? 1 : 0);
