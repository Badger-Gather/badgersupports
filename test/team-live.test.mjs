/* Real-handler export -> signed public reader -> runtime pages. The optional sibling fixture is
   produced by Connect's suite_public.mjs, not a hand-written substitute. Runtime mutations below
   remain fictional. The isolated two-repository run supplies the fixture and must not skip it. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { chromium } from "playwright";
import { build, ROOT } from "../ops/build.mjs";
import { readConnectFeed, readFeedRules } from "../ops/connect-feed.mjs";
import { useConnect, sha256Hex } from "../netlify/lib/connect.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useDist, handlePage, previewResponse, PAGE_CACHE } from "../netlify/lib/pages.mjs";
import { teamPhoto, publicUpload } from "../netlify/lib/live-team.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { freshPglite, useAdapter, q } from "../netlify/lib/db.mjs";
import { memoryStore, useStore, usePurger } from "../netlify/lib/published.mjs";
import { emptyStructure } from "../src/shared/structure.mjs";

const FIXTURE_FILE = process.env.CONNECT_TEAM_FIXTURE || path.resolve(ROOT, "../connect-team-fixture.json");
const REAL = fs.existsSync(FIXTURE_FILE) ? JSON.parse(fs.readFileSync(FIXTURE_FILE, "utf8")) : null;
const ID = "p" + "a".repeat(24), VERSION = "b".repeat(32);
const FALLBACK = { ok: true, schema: "bss.team/1", people: [{ id: ID, slug: "fictional-person", name: "Fictional Person", group: "staff", bio: [], published: true }] };
const BASE = REAL || FALLBACK;
const RULES = readFeedRules(ROOT);
const RESOURCES = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8")).resources;
const OUT = path.join(ROOT, "local/test-build-live-team");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=", "base64");
let reply = structuredClone(BASE), down = false, photoKind = "ok", calls = [], photoCalls = [];
const cfg = {
  url: "https://home.badgersupports.org", keyId: "fictional-team-key", secret: "fictional-public-team-secret-32-chars-long",
  fetch: async (href, init) => {
    const u = new URL(href);
    assert.equal(u.origin, cfg.url);
    if (u.pathname.startsWith("/p/")) {
      photoCalls.push({ href, init });
      assert.equal(init.redirect, "manual");
      if (photoKind === "redirect") return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } });
      if (photoKind === "svg") return new Response("<svg></svg>", { headers: { "content-type": "image/svg+xml" } });
      if (photoKind === "large") return new Response(PNG, { headers: { "content-type": "image/png", "content-length": String(9 * 1024 * 1024) } });
      if (photoKind === "false-raster") return new Response("<html>not an image</html>", { headers: { "content-type": "image/png" } });
      if (photoKind === "stream-large") return new Response(new Uint8Array(9 * 1024 * 1024), { headers: { "content-type": "image/png" } });
      const p = reply.people.find((p) => p.id === u.pathname.slice(3) && p.published && p.photo);
      if (!p) return new Response(null, { status: 404 });
      const expected = new URL(p.photo.url).searchParams.get("v");
      if (u.searchParams.has("v") && u.searchParams.get("v") !== expected) return new Response(null, { status: 404 });
      return new Response(PNG, { headers: { "content-type": "image/png" } });
    }
    assert.equal(u.pathname, "/api");
    assert.equal(init.method, "POST");
    const h = new Headers(init.headers);
    const base = `${h.get("x-public-timestamp")}\n${h.get("x-public-nonce")}\nPOST\n/api\n${crypto.createHash("sha256").update(init.body).digest("hex")}`;
    assert.equal(h.get("x-public-signature"), crypto.createHmac("sha256", cfg.secret).update(base).digest("base64url"));
    const { action } = JSON.parse(init.body); calls.push(action);
    if (down && action === "publicTeam") throw new Error("fictional upstream unavailable");
    const response = action === "publicTeam" ? reply : action === "publicEvents" ? { ok: true, schema: 1, events: [], weekly: [], today: "2026-11-03", tz: "America/Chicago" }
      : action === "publicResourceExport" ? { ok: true, schema: 1, resources: RESOURCES } : { ok: true, schema: "bss.wall/1", notes: [] };
    return new Response(JSON.stringify(response), { headers: { "content-type": "application/json" } });
  },
};
await build({ production: true, connectConfig: cfg, out: OUT, serverDir: path.join(OUT, "_server"), media: true, today: "2026-11-03" });
const SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server/server.json"), "utf8"));
const db = await freshPglite();
useAdapter(db);
after(async () => { useConnect(null); usePurger(null); await db.end(); });
function reset() {
  reply = structuredClone(BASE); down = false; photoKind = "ok"; calls = []; photoCalls = [];
  useConnect(cfg); useContent(SERVER); useDist(OUT); useStore(memoryStore());
}
const visit = (p) => handlePage(new Request(`http://site.test${p}`), { today: "2026-11-03" });

test("real Connect handler export passes through the signed public reader and renders complete and incomplete people", { skip: !REAL && "Set CONNECT_TEAM_FIXTURE to the real-handler fixture" }, async () => {
  reset();
  assert.ok(REAL.people.some((p) => !p.name && !p.title && !p.role), "real export includes an unfinished account");
  const feed = await readConnectFeed(cfg, RULES);
  assert.equal(feed.problem, undefined);
  assert.equal(feed.team.people.length, REAL.people.length);
  const response = await visit("/about/our-team/");
  assert.equal(response.status, 200);
  const body = await response.text();
  for (const p of REAL.people) assert.match(body, new RegExp(`/about/our-team/${p.slug}/`));
  assert.match(body, /Team Profile/);
  assert.doesNotMatch(body, /undefined|null|payrollSlot|workdayId|public_profile_settings/);
  assert.match(body, /src="\/api\/team-photo\/p[0-9a-f]{24}\?v=[0-9a-f]{32}"/);
  assert.doesNotMatch(body, /src="https:\/\/home\.badgersupports\.org/);
});

test("production artifacts contain no baked names, individual routes, aliases or profile media", () => {
  reset();
  for (const file of fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())) {
    const full = path.join(file.parentPath ?? file.path, file.name);
    const value = fs.readFileSync(full, "utf8");
    for (const p of BASE.people) {
      if (p.name) assert.ok(!value.includes(p.name), path.relative(OUT, full));
      assert.ok(!value.includes(p.slug), path.relative(OUT, full));
      assert.ok(!full.includes(p.slug), "no downloadable person file");
    }
  }
  assert.deepEqual(SERVER.render.team.people, []);
  assert.deepEqual(SERVER.render.data.team.people, []);
});

test("after-build edits, new profiles, missing details, opt-outs and removal change routes and links without a rebuild", async () => {
  reset();
  const p = reply.people.find((p) => p.name), url = `/about/our-team/${p.slug}/`;
  assert.match(await (await visit(url)).text(), new RegExp(p.name));
  p.name = "Changed Fictional Name"; delete p.title; delete p.role; p.bio = [];
  let body = await (await visit(url)).text();
  assert.match(body, /Changed Fictional Name/);
  assert.doesNotMatch(body, /class="person-title"|undefined| is  at/);
  reply.people.push({ id: ID, slug: "added-after-build", group: "staff", bio: [], published: true });
  body = await (await visit("/about/our-team/")).text();
  assert.match(body, /href="\/about\/our-team\/added-after-build\/"/);
  assert.equal((await visit("/about/our-team/added-after-build/")).status, 200);
  assert.match(await (await visit("/about/our-team/added-after-build/")).text(), /<h1[^>]*>Team Profile<\/h1>/);
  p.aliases = [["/about", "our-team", "directors", "old-fictional-address"].join("/")];
  const alias = await visit(p.aliases[0]);
  assert.equal(alias.status, 301);
  assert.equal(alias.headers.get("location"), url);
  assert.doesNotMatch(fs.readFileSync(path.join(OUT, "_redirects"), "utf8"), /\/about\/our-team\/directors\/\*/,
    "Netlify cannot intercept a live alias before the page function checks it");
  p.published = false;
  assert.equal((await visit(url)).status, 404);
  assert.doesNotMatch(await (await visit("/about/our-team/")).text(), /Changed Fictional Name/);
  reply.people = reply.people.filter((p) => p.slug !== "added-after-build");
  assert.equal((await visit("/about/our-team/added-after-build/")).status, 404);
  assert.ok(calls.filter((x) => x === "publicTeam").length >= 8, "each origin draw reads current eligibility; no warm team cache");
});

test("malformed individual data and unsafe optional fields do not break another eligible person", async () => {
  reset();
  reply.people.push({ id: "bad", slug: "../unsafe", group: "staff", bio: [], published: true });
  const p = reply.people[0]; p.phone = "PRIVATE-FIELD-NEVER-DISPLAY"; p.contact = ["private", "not-public.invalid"].join("@");
  p.photo = { url: "https://evil.invalid/tracker.png" };
  const response = await visit("/about/our-team/");
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, new RegExp(p.slug));
  assert.doesNotMatch(body, /unsafe|PRIVATE-FIELD|not-public|evil\.invalid/);
  p.photo = { url: "javascript:private" };
  assert.match(await (await visit("/about/our-team/")).text(), new RegExp(p.slug), "an unusable optional photo does not suppress an eligible person");
});

test("a canonical profile always wins over another person's alias, and duplicate aliases choose nobody", async () => {
  reset();
  reply.people = [
    { id: ID, slug: "alice", name: "Alice Fictional", group: "staff", bio: [], published: true },
    { id: "p" + "d".repeat(24), slug: "bob", name: "Bob Fictional", group: "staff", bio: [], published: true, aliases: ["/about/our-team/alice", "/about/our-team/shared-old"] },
    { id: "p" + "e".repeat(24), slug: "casey", name: "Casey Fictional", group: "staff", bio: [], published: true, aliases: ["/about/our-team/shared-old"] },
  ];
  const alice = await visit("/about/our-team/alice/");
  assert.equal(alice.status, 200);
  assert.equal(alice.headers.get("location"), null);
  assert.match(await alice.text(), /<h1[^>]*>Alice Fictional<\/h1>/);
  assert.equal((await visit("/about/our-team/shared-old/")).status, 404);
  assert.equal((await visit("/about/our-team/bob/")).status, 200);
});

test("Connect or revision failures show a truthful 503 and never restore old profiles from static files", async () => {
  reset();
  const p = reply.people.find((p) => p.name), url = `/about/our-team/${p.slug}/`;
  await visit(url);
  down = true;
  for (const asked of [url, "/about/our-team/"]) {
    const r = await visit(asked), body = await r.text();
    assert.equal(r.status, 503);
    assert.match(body, /Team profiles could not be loaded/);
    assert.doesNotMatch(body, new RegExp(p.name));
    assert.equal(r.headers.get("netlify-cdn-cache-control"), "public, s-maxage=60");
  }
  assert.equal((await visit("/about/faq/")).status, 200, "unrelated pages need no team connection");
  down = false;
  reply.people = [];
  assert.equal((await visit(url)).status, 404);
  useStore({ get: async () => { throw new Error("fictional revision outage"); } });
  assert.equal((await visit(url)).status, 503);
});

test("uploaded photos added or replaced after build use only the fixed same-origin bounded proxy", async () => {
  reset();
  const p = reply.people[0]; p.id = ID; p.photo = { url: `${cfg.url}/p/${ID}?v=${VERSION}` };
  let body = await (await visit(`/about/our-team/${p.slug}/`)).text();
  assert.ok(body.includes(`/api/team-photo/${ID}?v=${VERSION}`));
  const before = calls.length;
  let r = await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${VERSION}`), ID);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(calls.length, before, "a photo does not export the team again");
  assert.equal(r.headers.get("netlify-cdn-cache-control"), "public, s-maxage=300");
  assert.match(r.headers.get("netlify-cache-tag"), /page/);
  const newer = "c".repeat(32); p.photo.url = `${cfg.url}/p/${ID}?v=${newer}`;
  body = await (await visit(`/about/our-team/${p.slug}/`)).text();
  assert.ok(body.includes(`?v=${newer}`));
  assert.equal((await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${VERSION}`), ID)).status, 404);
  p.photo.url = `${cfg.url}/p/${ID}`;
  assert.equal((await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}`), ID)).status, 200, "older unversioned uploaded URLs remain bounded");
  for (const kind of ["redirect", "svg", "large", "false-raster", "stream-large"]) {
    photoKind = kind;
    assert.equal((await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}`), ID)).status, 502, kind);
  }
  photoKind = "ok"; p.published = false;
  r = await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}`), ID);
  assert.equal(r.status, 404); assert.equal(r.headers.get("cache-control"), "no-store");
  const fetches = photoCalls.length;
  assert.equal((await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?url=https://evil.invalid`), ID)).status, 400);
  assert.equal(photoCalls.length, fetches);
  for (const url of [`https://evil.invalid/p/${ID}`, `${cfg.url}/p/${ID}?v=bad`, `${cfg.url}/p/${ID}?v=${VERSION}&v=${VERSION}`]) assert.equal(publicUpload(url, cfg.url), null);
});

test("existing Refresh Now authorization clears current team pages and photos without another cache layer", async () => {
  reset();
  const cleared = []; usePurger(async (tags) => cleared.push(...tags));
  const ask = (token) => handle(new Request("http://site.test/api/staff/refresh", { method: "POST", headers: { origin: "http://site.test", "content-type": "application/json", accept: "application/json", ...(token ? { cookie: `bss_staff=${token}` } : {}) }, body: "{}" }), { ip: "203.0.113.77" });
  assert.equal((await ask()).status, 401);
  const reader = crypto.randomBytes(32).toString("base64url"), editor = crypto.randomBytes(32).toString("base64url");
  for (const [token, scopes] of [[reader, ["forms.read:*"]], [editor, ["site.edit"]]]) await q("INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at) VALUES ($1,$2,$3,$4::jsonb,now() + interval '1 hour')", [sha256Hex(token), "fictional", "Fictional Editor", JSON.stringify(scopes)]);
  assert.equal((await ask(reader)).status, 403);
  assert.deepEqual(cleared, []);
  const p = reply.people[0]; await visit(`/about/our-team/${p.slug}/`); p.name = "After Refresh Fictional";
  assert.equal((await ask(editor)).status, 200);
  assert.deepEqual(cleared, ["page", "events"]);
  assert.match(await (await visit(`/about/our-team/${p.slug}/`)).text(), /After Refresh Fictional/);
  const policy = PAGE_CACHE["netlify-cdn-cache-control"];
  assert.ok(Number(policy.match(/s-maxage=(\d+)/)[1]) + Number(policy.match(/stale-while-revalidate=(\d+)/)[1]) <= 1800);
});

test("staff previews use current team and person data while keeping draft edits, structure and private headers", async () => {
  reset();
  const p = reply.people.find((p) => p.name);
  const edits = { "page:pg-about-team:b-team/title": "Draft Team Heading" };
  const structure = emptyStructure(); structure.pages["pg-about-team"] = { title: "Preview Team Page Title" };
  let r = await previewResponse("pg-about-team", { edits, structure });
  assert.equal(r.status, 200);
  let body = await r.text();
  assert.match(body, /Draft Team Heading/);
  assert.match(body, /<title>Preview Team Page Title/);
  assert.ok(body.includes(p.name));
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'self'/);
  p.name = "Current Preview Fictional";
  r = await previewResponse(`pg-person-${p.slug}`, { edits: {}, structure: null });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<h1[^>]*>Current Preview Fictional<\/h1>/);
  reply.people.push({ id: ID, slug: "new-preview-person", group: "staff", bio: [], published: true });
  assert.equal((await previewResponse("pg-person-new-preview-person", { edits: {}, structure: null })).status, 200);
  p.published = false;
  assert.equal(await previewResponse(`pg-person-${p.slug}`, { edits: {}, structure: null }), null);
  const before = calls.length;
  assert.equal((await previewResponse("pg-about-faq", { edits: {}, structure: null })).status, 200);
  assert.equal(calls.length, before, "an unrelated/missing preview never reads team data");
  down = true;
  r = await previewResponse("pg-about-team", { edits, structure: null });
  assert.equal(r.status, 503);
  body = await r.text();
  assert.match(body, /Draft Team Heading|Team profiles could not be loaded/);
  assert.doesNotMatch(body, /Current Preview Fictional/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const prototype = structuredClone(SERVER);
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/team.json"), "utf8"));
  prototype.liveTeam = false; prototype.prototype = true;
  prototype.render.prototype = true; prototype.render.production = false;
  prototype.render.team = fixture; prototype.render.data.team = fixture;
  useContent(prototype);
  const called = calls.length;
  r = await previewResponse("pg-about-team", { edits: {}, structure: null });
  assert.equal(r.status, 200);
  assert.ok((await r.text()).includes(fixture.people.find((p) => p.published).name));
  assert.equal(calls.length, called, "prototype previews retain fixtures without contacting Connect");
});

test("phone and desktop render current team, profile navigation and outage without browser calls to Connect", async () => {
  reset();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const failures = [], external = []; page.on("pageerror", (e) => failures.push(e.message));
      page.on("request", (r) => { if (new URL(r.url()).hostname === "home.badgersupports.org") external.push(r.url()); });
      const origin = "http://site.test";
      await page.route("**/*", async (route) => {
        const incoming = route.request(), u = new URL(incoming.url());
        if (u.origin !== origin) return route.abort();
        const request = new Request(incoming.url(), { method: incoming.method(), headers: incoming.headers() });
        let response;
        if (u.pathname.startsWith("/api/")) response = await handle(request, { ip: "203.0.113.78" });
        else if (u.pathname.startsWith("/assets/") || u.pathname.startsWith("/media/")) {
          const file = path.join(OUT, u.pathname);
          const types = { ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".woff2": "font/woff2", ".avif": "image/avif", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml" };
          response = fs.existsSync(file) ? new Response(fs.readFileSync(file), { headers: { "content-type": types[path.extname(file)] || "application/octet-stream" } }) : new Response(null, { status: 404 });
        } else response = await handlePage(request);
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
      });
      const proof = path.join(ROOT, "local/team-live-proof"); fs.mkdirSync(proof, { recursive: true });
      await page.goto(`${origin}/about/our-team/`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px team`);
      await page.screenshot({ path: path.join(proof, `team-${width}.png`), fullPage: true });
      await page.locator(".person-link").first().click();
      await page.locator(".profile h1").waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px profile`);
      await page.screenshot({ path: path.join(proof, `profile-${width}.png`), fullPage: true });
      assert.deepEqual(failures, []); assert.deepEqual(external, []);
      down = true;
      const r = await page.goto(`${origin}/about/our-team/`);
      assert.equal(r.status(), 503); await page.getByText("Team profiles could not be loaded. Please try again.").waitFor();
      await page.screenshot({ path: path.join(proof, `unavailable-${width}.png`), fullPage: true });
      down = false;
      const token = crypto.randomBytes(32).toString("base64url");
      await q("INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at) VALUES ($1,$2,$3,$4::jsonb,now() + interval '1 hour')", [sha256Hex(token), "fictional-preview", "Fictional Preview Editor", JSON.stringify(["site.edit"])]);
      await page.context().addCookies([{ name: "bss_staff", value: token, url: origin }]);
      const preview = await page.goto(`${origin}/api/staff/preview/pg-about-team`);
      assert.equal(preview.status(), 200);
      assert.equal(preview.headers()["cache-control"], "no-store");
      assert.ok(await page.locator(".person-link").count());
      await page.screenshot({ path: path.join(proof, `preview-team-${width}.png`), fullPage: true });
      await page.close();
    }
  } finally { await browser.close(); }
});
