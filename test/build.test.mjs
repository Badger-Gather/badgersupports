/* The built site: what the browser receives. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { build, ROOT, loadContent, cutoverProblems, redirectsFile } from "../ops/build.mjs";
import { INLINE_JS } from "../src/render/layout.mjs";
import { resolveLink } from "../src/render/context.mjs";

const OUT = path.join(ROOT, "local", "test-build");
let report;
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const pages = () => report.pages.map((p) => (p.path.endsWith(".html") ? p.path.slice(1) : path.join(p.path, "index.html")));

test.before(async () => {
  report = await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

test("the one inline script is the one the policy allows, and nothing styles inline", () => {
  const hash = crypto.createHash("sha256").update(INLINE_JS).digest("base64");
  assert.match(read("_headers"), new RegExp(`script-src 'self' 'sha256-${hash.replace(/[+/]/g, "\\$&")}'`));
  assert.match(read("_headers"), /style-src 'self';/);
  const delivered = read("index.html").match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(delivered, "the home page delivers an inline script");
  assert.equal(crypto.createHash("sha256").update(delivered[1]).digest("base64"), hash, "the script the policy allows is the script the page actually delivers");
  for (const p of pages()) {
    const html = read(p);
    assert.doesNotMatch(html, /\sstyle="/, `${p} has a style attribute`);
    assert.equal([...html.matchAll(/<script>/g)].length, 1, `${p}: one inline script`);
  }
});

test("every page has one h1, a title, no placeholder links, and the prototype is not for search engines", () => {
  for (const p of pages()) {
    const html = read(p);
    assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1, `${p}: one h1`);
    assert.match(html, /<title>[^<]+<\/title>/, `${p}: title`);
    assert.doesNotMatch(html, /href="#"/, `${p}: href="#"`);
    assert.match(html, /<meta name="robots" content="noindex">/, `${p}: noindex`);
  }
  assert.match(read("robots.txt"), /Disallow: \//);
});

test("the timetable shows the week from the build date, with today marked", () => {
  const html = read("index.html");
  assert.match(html, /data-date="2026-10-20"/);
  assert.match(html, /class="today-tag">Today</);
  assert.doesNotMatch(html, /data-date="2026-10-19"/, "yesterday is not listed");
});

test("the mood check-in is excluded from analytics and works without JavaScript", () => {
  const html = read("index.html");
  assert.match(html, /<section class="mood[ "][^>]*data-analytics="off"/);
  assert.match(html, /<form method="post" action="\/api\/mood"/);
});

test("the mood check-in shows each feeling's emoji over its word, and names its colour", () => {
  const html = read("index.html");
  assert.match(html, /<button type="submit" name="mood" value="burnt_out" class="mood-btn mood-burnt_out" data-color="#a40000" aria-pressed="false"><span class="e" aria-hidden="true">😓<\/span><span class="mood-label">Burnt out<\/span><\/button>/);
  assert.equal([...html.matchAll(/class="mood-btn /g)].length, 5, "the build's five feelings");
  assert.doesNotMatch(html, /class="mood-btn[^>]*\sstyle=/, "no inline style on a feeling: the client lays its colour on");
});

test("an open application carries no Closed tag on the home page (its state comes from the same switch the API reads)", () => {
  assert.doesNotMatch(read("index.html"), /Applications Closed/);
});

test("the Wall shows the notes from its sheet, and none are labelled samples", () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /Sample notes/, "the sample label went with the prototype's sample notes");
  const wall = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/wall-notes.json"), "utf8"));
  assert.equal(wall.fixture, false, "the notes are a pull from the sheet (ops/wall-notes.mjs), not samples typed for review");
  const island = html.match(/<script type="application\/json" id="b-home-wall-notes">([\s\S]*?)<\/script>/);
  assert.ok(island, "the wall carries the full list behind its Show other notes button");
  assert.deepEqual(JSON.parse(island[1]), wall.notes, "every note the sheet shows is on the page, wording unchanged");
});

test("links to pages not built yet go to the live site, never to a dead local path", () => {
  const html = read("index.html");
  // The build also delivers calendar files: the dated ones in report.calendar and, since
  // WF89-31, one recurring file per weekly event from the weekly-files loop in ops/build.mjs.
  // report.calendar keeps its dated-only meaning, so the built weekly files are read from
  // the output folder itself: a link to a calendar file the build wrote is not a dead path.
  const calendarDir = path.join(OUT, "calendar");
  const builtCalendar = new Set(fs.existsSync(calendarDir) ? fs.readdirSync(calendarDir).map((f) => `/calendar/${f}`) : []);
  for (const m of html.matchAll(/href="(\/[^"]*)"/g)) {
    const p = new URL(m[1].replaceAll("&amp;", "&"), "https://example.org").pathname;
    if (p.startsWith("/assets/") || p.startsWith("/media/") || p === "/") continue;
    assert.ok(report.pages.some((x) => x.path === p) || builtCalendar.has(p), `local link to unbuilt ${p}`);
  }
  const card = read("initiatives/referral-cards/index.html");
  assert.match(card, /href="\/initiatives\/student-activity-center\/"/, "a page once left on the live site is linked here once it is built");
  const ctx = { site: { connectOrigin: "https://connect.example.org", liveOrigin: "https://www.badgersupports.org" }, builtPaths: new Set(["/"]), pendingLinks: new Set(), liveFor: new Map([["/initiatives/little-hearts/", "/initiatives/little-hearts"]]) };
  assert.deepEqual(resolveLink(ctx, "/initiatives/little-hearts/"), { href: "https://www.badgersupports.org/initiatives/little-hearts", pending: true }, "an unbuilt page is reached by its live address");
  assert.deepEqual([...ctx.pendingLinks], ["/initiatives/little-hearts/"]);
});

test("old addresses move only once their page exists", () => {
  const file = read("_redirects");
  assert.match(file, /^\/home {2}\/ {2}301$/m);
  assert.match(file, /^\/initiatives\/ribbons-%E0%B1%A8%E0%A7%8E {2}\/initiatives\/ribbons\/ {2}301$/m, "a renamed live page moves to its plain address");
  assert.match(file, /^\/resources\/health {2}\/resources\/\?topic=health {2}301$/m, "an old resource page opens its topic");
  assert.match(file, /^\/classes {2}\/explore\/classes\/ {2}301$/m, "the short classes address moves to the classes page under Explore");
  const routes = [{ live: "/resources/health", path: "/resources/", disposition: "replace" }];
  const before = redirectsFile(routes, [], new Set());
  assert.equal(before.text.trim(), "");
  assert.deepEqual(before.waiting, ["/resources/health -> /resources/?topic=health"]);
  const after = redirectsFile(routes, [], new Set(["/resources/"]));
  assert.deepEqual(after.waiting, []);
});

test("a production build refuses hand-typed fixtures", () => {
  assert.throws(() => loadContent({ production: true }), /fixture/);
});

test("a production build refuses anything still left on the live site", () => {
  const content = loadContent();
  const builtPaths = content.pages.filter((p) => !p.file).map((p) => p.path);
  const left = cutoverProblems({ routes: content.routes, pages: content.pages, builtPaths, pendingLinks: report.pendingLinks.map((l) => l.path) });
  assert.deepEqual(left, [], "every live address is answered");
  assert.match(cutoverProblems({ routes: [{ live: "/x", path: null, disposition: "investigate" }], pages: [], builtPaths: [], pendingLinks: [] })[0], / \/x \(investigate\) has no page/, "an address with no destination yet");
  const retired = redirectsFile(content.routes, [], new Set(builtPaths)).text;
  assert.match(retired, /^\/initiatives\/little-hearts  \/directions\/sac-mhh\/  301$/m, "a retired page 301s to the page the owner named");
  assert.match(retired, /^\/join\/leadership  \/join\/get-involved\/  301$/m);
  assert.ok(!left.some((p) => p.includes("student-activity-center")), "a hidden page the owner kept is answered");
  assert.match(cutoverProblems({ routes: [], pages: [], builtPaths: [], pendingLinks: ["/x/"] })[0], / \/x\/, which/, "a link to a page not built");
  assert.ok(!left.some((p) => p.includes(" /resources/health ")), "an old resource page whose topic is built is answered");
  assert.ok(!left.some((p) => p.includes(" /about/mh-hub ")), "an old address whose page is built is answered");
  assert.ok(!left.some((p) => p.includes(" /home ")), "a redirect to a built page is answered");
  const one = [{ live: "/a", path: "/a/", disposition: "keep" }];
  assert.deepEqual(cutoverProblems({ routes: one, pages: [], builtPaths: ["/a/"], pendingLinks: [] }), []);
  assert.equal(cutoverProblems({ routes: one, pages: [], builtPaths: [], pendingLinks: [] }).length, 1);
  const moved = [{ live: "/b", path: "/c/", disposition: "replace" }];
  assert.match(cutoverProblems({ routes: moved, pages: [], builtPaths: [], pendingLinks: [] })[0], / \/b \(replace\) has no page/, "a redirect still waiting for its page");
});

/* What browsers are sent (X2): parsed clean, on the list, and every leak kind caught when planted. */
test("delivered files: no notes and no maps, only what is on the list; a planted note, map or stray file is caught", async () => {
  const { deliveredProblems } = await import("../ops/build.mjs");
  assert.deepEqual(await deliveredProblems(OUT, { serverDir: path.join(OUT, "_server") }), [], "the build as written is clean");
  /* PUB-09: scripts ship flat, each named by its own content — find them by stem. */
  const jsFiles = fs.readdirSync(path.join(OUT, "assets/js"));
  const jsFile = (stem, ext) => jsFiles.find((f) => new RegExp(`^${stem}\\.[0-9a-f]{10}\\.${ext}$`).test(f));
  const forms = fs.readFileSync(path.join(OUT, "assets/js", jsFile("forms", "mjs")), "utf8");
  assert.match(forms, /export /, "a module keeps its exports");
  assert.ok(!/hc-\[0-9a-f\]|\(\[0-9a-f\]\{64\}\)/.test(forms), "the shipped form rules carry neither internal identifier format (F-2)");
  assert.ok(jsFile("staff-signin", "js"), "the staff page ships its sign-in shell");
  for (const gated of ["staff", "edit"]) assert.ok(!jsFile(gated, "js"), `${gated}.js is not published (F-1)`);
  assert.match(fs.readFileSync(path.join(OUT, "_server", "staff-client", "staff.js"), "utf8"), /from"\.\/text\.js"|from "\.\/text\.js"/, "the held-back console keeps its relative imports");
  const staffPage = read(path.join("staff", "index.html"));
  const island = JSON.parse(staffPage.match(/<script type="application\/json" id="bss-text">(.+?)<\/script>/s)[1]);
  const SHELL_WORDS = new Set(["staff.checking", "staff.tryAgain", "staff.ended", "staff.notConfigured", "staff.loadError"]);
  assert.ok(Object.keys(island).some((k) => SHELL_WORDS.has(k)), "the staff page carries the shell's words");
  assert.deepEqual(Object.keys(island).filter((k) => k.startsWith("staff.") && !SHELL_WORDS.has(k)), [], "and none of the console's (F-1)");
  assert.ok(!fs.readFileSync(path.join(ROOT, "src/shared/forms.mjs"), "utf8").startsWith(forms.slice(0, 40)), "(the source still has its notes)");

  const seed = async (name, plant) => {
    const dir = path.join(ROOT, "local", `test-leak-${name}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(OUT, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}_server`) });
    plant(dir);
    return deliveredProblems(dir);
  };
  const css = fs.readdirSync(path.join(OUT, "assets/css"))[0];
  const planted = {
    "css comment": await seed("css", (d) => fs.appendFileSync(path.join(d, "assets/css", css), "/* internal: remove before launch */")),
    "note in a module": await seed("mjs", (d) => fs.appendFileSync(path.join(d, "assets/js", jsFile("forms", "mjs")), "\n// TODO ask Nicholas about this\n")),
    "source map": await seed("map", (d) => { fs.writeFileSync(path.join(d, "assets/js", `${jsFile("site", "js")}.map`), "{}"); fs.appendFileSync(path.join(d, "assets/js", jsFile("site", "js")), `\n//# sourceMappingURL=${jsFile("site", "js")}.map\n`); }),
    "stray file": await seed("stray", (d) => fs.writeFileSync(path.join(d, "NOTES.md"), "internal")),
    "html comment": await seed("html", (d) => fs.appendFileSync(path.join(d, "index.html"), "<!-- built by hand -->")),
  };
  for (const [kind, problems] of Object.entries(planted)) assert.ok(problems.length > 0, `${kind} is caught`);
  assert.ok(planted["source map"].some((p) => p.includes(`${jsFile("site", "js")}.map: not on the list`)) && planted["source map"].some((p) => /names a source map/.test(p)));
  // a string that only looks like a comment is not one
  assert.deepEqual(await seed("string", (d) => fs.appendFileSync(path.join(d, "assets/js", jsFile("text", "js")), '\nexport const a = "/* not a comment */ // nor this";\n')), []);
});
