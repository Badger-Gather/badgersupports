/* Hashed assets and immutable caching (Q-1295): the build names every CSS, JS, vendor and
   media file by its content, so those addresses may be cached forever, and the built
   _headers says so. Brand and font files are the named exceptions: they keep stable,
   bookmarkable names (the share image, the favicon, the apple-touch-icon and the font
   files), so they are cached for a week only, never marked immutable. This suite builds
   the site the way test/build.test.mjs does, with media: false — no media files are
   written in that mode, so a media reference is checked by its hashed name here and by
   its file in a media build; every other referenced asset is checked on disk. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-hashed-assets");
let report;
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const pages = () => report.pages.map((p) => (p.path.endsWith(".html") ? p.path.slice(1) : path.join(p.path, "index.html")));

/* The named exceptions: asset addresses that stay stable on purpose and must never be
   treated as hashed. Everything under /assets/brand/ (share image, favicon,
   apple-touch-icon, wordmarks) and /assets/fonts/ (the font files) is in this class. */
const EXCEPTION_DIRS = ["/assets/brand/", "/assets/fonts/"];

const HASHED = [
  ["/assets/css/", /^\/assets\/css\/[a-z0-9-]+\.[0-9a-f]{10}\.css$/, "each stylesheet is named <name>.<10 hex hash>.css"],
  ["/assets/js/", /^\/assets\/js\/[a-z0-9-]+\.[0-9a-f]{10}\.(?:js|mjs)$/, "each script is named <name>.<10 hex hash>.<ext> by its own content"],
  ["/assets/vendor/", /^\/assets\/vendor\/[a-z0-9-]+\.[0-9a-f]{10}\.(?:js|css)$/, "a vendored file is named <name>.<10 hex hash>.<ext>"],
  ["/media/", /^\/media\/[A-Za-z0-9._-]+\.[0-9a-f]{8}-\d+\.(?:avif|webp|jpg|png)$/, "a photo variant is named <id>.<8 hex hash>-<width>.<ext>"],
];

test.before(async () => {
  report = await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

/* _headers as a map from path pattern to its Cache-Control line. */
function cacheControlByPath() {
  const map = new Map();
  for (const block of read("_headers").split(/\n\n+/)) {
    const lines = block.split("\n").filter(Boolean);
    if (!lines.length || lines[0].startsWith(" ")) continue;
    const cc = lines.find((l) => l.trim().startsWith("Cache-Control:"));
    if (cc) map.set(lines[0].trim(), cc.trim().replace(/^Cache-Control:\s*/, ""));
  }
  return map;
}

test("_headers caches hashed asset paths forever and the named exceptions for a week only", () => {
  const cc = cacheControlByPath();
  for (const prefix of ["/assets/css/*", "/assets/js/*", "/assets/vendor/*", "/media/*"]) {
    assert.equal(cc.get(prefix), "public, max-age=31536000, immutable", `${prefix}: hashed assets are served immutable`);
  }
  for (const prefix of ["/assets/fonts/*", "/assets/brand/*"]) {
    assert.equal(cc.get(prefix), "public, max-age=604800", `${prefix}: named exception — stable brand/font URLs (share image, favicon, apple-touch-icon, font files) are cached for a week`);
    assert.doesNotMatch(cc.get(prefix) || "", /immutable/, `${prefix}: a stable URL must never be marked immutable`);
  }
});

/* Every asset address a built page points at, with absolute addresses (the share
   image's og:image URL) folded back to their path. */
function assetRefs() {
  const refs = new Set();
  for (const p of pages()) {
    const html = read(p).replace(/https?:\/\/[^/"'\s]+\/(assets|media)\//g, "/$1/");
    for (const m of html.matchAll(/\/(?:assets|media)\/[^\s"'<>),;]+/g)) refs.add(m[0]);
  }
  return refs;
}

test("every CSS, JS, vendor and media reference is content-hashed, and only brand/font references are not", () => {
  const refs = assetRefs();
  const seen = new Map();
  for (const ref of refs) {
    const hashed = HASHED.find(([prefix]) => ref.startsWith(prefix));
    if (hashed) {
      assert.match(ref, hashed[1], `${ref}: ${hashed[2]}`);
      seen.set(hashed[0], (seen.get(hashed[0]) || 0) + 1);
      continue;
    }
    assert.ok(
      EXCEPTION_DIRS.some((d) => ref.startsWith(d)),
      `${ref}: an unhashed asset reference outside the named exceptions (/assets/brand/ and /assets/fonts/: share image, favicon, apple-touch-icon, font files)`,
    );
    seen.set("exception", (seen.get("exception") || 0) + 1);
  }
  for (const [prefix] of HASHED) assert.ok(seen.get(prefix) > 0, `the scan found at least one ${prefix} reference, so the hash assertions are not vacuous`);
  assert.ok(seen.get("exception") > 0, "the scan found the named brand/font exceptions, so the exception assertions are not vacuous");
});

test("the named exceptions are present under their stable names", () => {
  const refs = assetRefs();
  for (const stable of ["/assets/brand/bss-lockup-red.png", "/assets/brand/favicon-64.png", "/assets/brand/apple-touch-icon.png", "/assets/fonts/montserrat-400.woff2"]) {
    assert.ok(refs.has(stable), `${stable}: the stable exception address is referenced as named`);
  }
});

test("every referenced asset the build writes is on disk, so no page points at a missing file", () => {
  for (const ref of assetRefs()) {
    if (ref.startsWith("/media/")) continue; // this suite builds with media: false, which writes no media files; the hashed name is asserted above
    assert.ok(fs.existsSync(path.join(OUT, ref)), `${ref}: referenced by a built page and present in the build output`);
  }
  for (const [prefix] of HASHED.slice(0, 3)) {
    const dir = path.join(OUT, prefix);
    assert.ok(fs.existsSync(dir) && fs.readdirSync(dir).length > 0, `${prefix}: the build wrote hashed files`);
  }
});

/* PUB-09's guard: a hashed name must be the hash of the file's shipped bytes —
   for a script, the bytes after its imports were rewritten to hashed names.
   Hashing the pre-rewrite text would leave an importer's name unchanged while
   its shipped bytes changed, and a cached copy would reach for a file the new
   deploy no longer holds. */
/* Every relative specifier in every shipped JS file must resolve to a file in
   the shipped set. The name-hash guard below cannot see a specifier the build
   failed to rewrite (a bare side-effect import shipped as ./email.js while the
   file on disk is email.<hash>.js), so resolve each specifier directly. */
test("every relative import specifier in every shipped JS file resolves to a shipped file", () => {
  const dir = path.join(OUT, "assets/js");
  const shipped = new Set(fs.readdirSync(dir));
  let specifiers = 0;
  for (const f of shipped) {
    if (!/\.(?:js|mjs)$/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of text.matchAll(/["']\.\/([a-z0-9-]+\.[0-9a-f]{10}\.(?:js|mjs)|[a-z0-9-]+\.(?:js|mjs))["']/g)) {
      specifiers++;
      assert.ok(shipped.has(m[1]), `${f}: specifier ./${m[1]} does not resolve to a shipped file`);
    }
    for (const m of text.matchAll(/["']\.\/([a-z0-9-]+\.(?:js|mjs))["']/g)) {
      assert.ok(/[0-9a-f]{10}/.test(m[1]), `${f}: specifier ./${m[1]} was not rewritten to a hashed name`);
    }
  }
  assert.ok(specifiers > 0, "the scan found relative specifiers, so the resolution assertions are not vacuous");
});

test("every shipped CSS and JS file is named by the hash of its own shipped bytes", async () => {
  const { createHash } = await import("node:crypto");
  for (const dir of ["assets/css", "assets/js"]) {
    for (const f of fs.readdirSync(path.join(OUT, dir))) {
      const m = /\.([0-9a-f]{10})\.(?:css|js|mjs)$/.exec(f);
      assert.ok(m, `${dir}/${f} carries a hash segment`);
      const bytes = fs.readFileSync(path.join(OUT, dir, f));
      assert.equal(createHash("sha256").update(bytes).digest("hex").slice(0, 10), m[1], `${dir}/${f} is named by its shipped bytes`);
    }
  }
});
