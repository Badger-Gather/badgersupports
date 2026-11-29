/* The footer's Director Sign-In, the social icons and the site icon:
   the sign-in is the word Staff beside a circled person icon drawn with
   the same circle the social icons use, at the end of the footer's legal
   group (owner, 28 Nov 2026; it replaces the quiet text link picked on
   12 Nov 2026) — and never under the staff page's own .staff-signin
   rules; the TikTok glyph stays inside the same frame the other social
   icons draw; every page carries the hexagon icon.
   The footer's lower band and brand mark (owner, 28 Nov 2026, footer
   Option 1): the band is three headed groups — Contact, Badger Supports
   elsewhere, Legal and staff — the SPILL chip stands in the Contact
   group under the feedback line, and the brand column carries the cream
   lockup whose heart is the brand red. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-footer-icons");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const css = () => {
  const dir = path.join(OUT, "assets", "css");
  return fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".css"))), "utf8");
};

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

/* The SPILL chip stands in the band's Contact group, under the feedback line (owner,
   28 Nov 2026), in the source where it renders — reading and focus order match the page as
   seen. It stood at the foot of the brand column before this, placed there by the grid; that
   placement, and the space the brand reserved for it, are gone from the built CSS. */
test("the footer's SPILL chip stands in the band's Contact group, under the feedback line", () => {
  for (const p of ["index.html", "404.html"]) {
    const page = read(p);
    const footer = page.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
    const at = (needle) => footer.indexOf(needle);
    const bottom = footer.slice(at('class="footer-bottom"'));
    const bat = (needle) => bottom.indexOf(needle);
    assert.ok(bat("<h2>Contact</h2>") >= 0 && bat("<h2>Contact</h2>") < bat("Feedback, questions or accessibility issues:"), `${p}: the feedback line stands under Contact`);
    assert.ok(bat("Feedback, questions or accessibility issues:") < bat('class="footer-spill"'), `${p}: the chip follows the feedback line`);
    assert.ok(bat('class="footer-spill"') < bat("<h2>Badger Supports elsewhere</h2>"), `${p}: the chip stays inside the Contact group`);
    const brand = footer.slice(at('class="footer-brand"'), at("<h2>Organization</h2>"));
    assert.doesNotMatch(brand, /footer-spill/, `${p}: the chip is not in the brand column's markup`);
    const top = footer.slice(at('class="footer-top"'), at('class="footer-bottom"'));
    assert.doesNotMatch(top, /footer-spill/, `${p}: the chip is out of the top band`);
    assert.match(footer, /class="footer-spill"[\s\S]*?class="spill-logo footer-spill-logo"[\s\S]*?<span>Ready to SPILL\?<\/span>/, p);
  }
  const styles = css();
  assert.match(styles, /\.footer-bottom \.footer-spill\{[^}]*background:var\(--spill-panel\)/, "the chip keeps its cream card in the band");
  assert.doesNotMatch(styles, /\.footer-top \.footer-spill/, "no top-band chip placement remains");
  assert.doesNotMatch(styles, /padding-bottom:calc\(var\(--s3\) \+ 4\.8rem\)/, "the brand no longer reserves the chip's space");
});

test("Director Sign-In stands in the footer's legal group as a circled icon beside the word Staff, on every page", () => {
  for (const p of ["index.html", "404.html"]) {
    const page = read(p);
    assert.match(page, /<a href="\/staff\/" class="staff-in" data-signin-open="">/, p);
    assert.match(page, /class="staff-in"[\s\S]{0,400}class="staff-circle"[\s\S]{0,200}<span>Staff<\/span>/, p);
    assert.doesNotMatch(page, /class="staff-signin"/, p);
  }
  const styles = css();
  assert.match(styles, /\.footer-bottom \.staff-in/, "the footer styles its own sign-in class");
  assert.match(styles, /\.footer-bottom \.staff-circle\{[^}]*border:1\.5px solid var\(--cream\)/, "the icon's circle carries the social circles' outline");
  assert.match(styles, /\.footer-bottom \.staff-circle\{[^}]*border-radius:50%/, "the icon's frame is a circle, like the social icons'");
  assert.doesNotMatch(styles, /\.footer-bottom \.staff-signin/, "the staff page's class earns no footer circle");
});

test("the footer's lower band is three headed groups in the picked order, and the brand column carries the cream lockup with the red heart", () => {
  for (const p of ["index.html", "404.html"]) {
    const page = read(p);
    const footer = page.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
    const at = (needle) => footer.indexOf(needle);
    const bottom = footer.slice(at('class="footer-bottom"'));
    const bat = (needle) => bottom.indexOf(needle);
    assert.ok(bat("<h2>Contact</h2>") >= 0 && bat("<h2>Contact</h2>") < bat("<h2>Badger Supports elsewhere</h2>"), `${p}: Contact heads the band's first group`);
    assert.ok(bat("<h2>Badger Supports elsewhere</h2>") < bat("<h2>Legal and staff</h2>"), `${p}: the groups stand in the picked order`);
    assert.ok(bat("Feedback, questions or accessibility issues:") > bat("<h2>Contact</h2>") && bat("Feedback, questions or accessibility issues:") < bat("<h2>Badger Supports elsewhere</h2>"), `${p}: the feedback line stands under Contact`);
    assert.ok(bat('class="social"') > bat("<h2>Badger Supports elsewhere</h2>") && bat('class="social"') < bat("<h2>Legal and staff</h2>"), `${p}: the social icons stand under their heading`);
    assert.ok(bat("Privacy Policy and Terms") > bat("<h2>Legal and staff</h2>"), `${p}: the legal links stand under their heading`);
    const brand = footer.slice(at('class="footer-brand"'), at("<h2>Organization</h2>"));
    assert.match(brand, /<img class="footer-lockup" src="\/assets\/brand\/bss-lockup-white-redheart\.png"/, `${p}: the cream lockup with the red heart stands in the brand column`);
  }
  const styles = css();
  assert.match(styles, /\.footer-bottom\{[^}]*display:grid/, "the band lays its groups out as columns");
});

test("the TikTok glyph is drawn inside the frame it shares with the other social icons", () => {
  const page = read("index.html");
  const svg = page.match(/<svg class="ic social-ic" data-i="tiktok"[\s\S]*?<\/svg>/)?.[0];
  assert.ok(svg, "the TikTok icon is in the footer");
  assert.match(svg, /<circle cx="10\.63" cy="14\.15" r="1\.85"\/>/, "the note's head is a circle inside the frame");
  /* the glyph's line is thinned (owner, 12 Nov 2026): at the shared weight of
     2 the note read heavy for its size, so the head and stem ride in a group
     at stroke-width 1.5. The frame keeps the shared weight, like its
     neighbours. The geometry is untouched, so the gaps below still hold. */
  assert.match(svg, /<g stroke-width="1\.5"><circle/, "the TikTok glyph is drawn at the thinner weight");
  /* the glyph sits centred in the frame with real air around it: the space
     above it equals the space below it, and every edge keeps at least 4 grid
     units of clearance (owner, 12 Nov 2026 — first the head's bottom nearly
     touched the frame's lower line while the stem floated high, so the glyph
     was centred; then, centred at 2.45 units of air, it still crowded the
     frame, so it was scaled to about two-thirds, about its own centre, until
     its top/bottom gaps matched the Instagram lens and the WIN mark at 4.5
     units each; then the glyph's line was thinned, geometry untouched).
     The frame spans 3.5..20.5; the glyph runs from the stem's
     top to the head's bottom edge, and sideways from the head's left edge to
     the stem curve's end. */
  const cx = Number(svg.match(/<circle cx="([\d.]+)"/)[1]);
  const cy = Number(svg.match(/<circle cx="[\d.]+" cy="([\d.]+)"/)[1]);
  const r = Number(svg.match(/<circle cx="[\d.]+" cy="[\d.]+" r="([\d.]+)"/)[1]);
  const stemX = Number(svg.match(/<path d="M([\d.]+)/)[1]);
  const stemTop = Number(svg.match(/V([\d.]+)c/)[1]);
  const curveDx = Number(svg.match(/ ([\d.]+) [\d.]+"\/>/)[1]);
  const above = stemTop - 3.5, below = 20.5 - (cy + r);
  const left = cx - r - 3.5, right = 20.5 - (stemX + curveDx);
  assert.ok(Math.abs(above - below) < 0.01, `the TikTok glyph is centred in its frame (above ${above}, below ${below})`);
  for (const [side, gap] of [["above", above], ["below", below], ["left", left], ["right", right]]) {
    assert.ok(gap >= 4, `the TikTok glyph keeps at least 4 units of air ${side} it (got ${gap})`);
  }
  assert.doesNotMatch(svg, /a2\.9 2\.9/, "the old arc bulged below the frame (measured 22.46 of 24)");
  for (const name of ["instagram", "linkedin", "win"]) {
    assert.match(page, new RegExp(`data-i="${name}"[^>]*><rect x="3.5" y="3.5" width="17" height="17"`), name);
  }
});

test("every page carries the hexagon site icon, and the icon files ship", () => {
  for (const p of ["index.html", "404.html"]) {
    const page = read(p);
    assert.match(page, /<link rel="icon" href="\/assets\/brand\/bss-hex\.svg" type="image\/svg\+xml">/, p);
    assert.match(page, /<link rel="icon" href="\/assets\/brand\/favicon-64\.png" type="image\/png" sizes="64x64">/, p);
    assert.match(page, /<link rel="apple-touch-icon" href="\/assets\/brand\/apple-touch-icon\.png">/, p);
    assert.doesNotMatch(page, /<link rel="icon" href="\/assets\/brand\/bss-hand-red\.png"/, p);
  }
  const hex = read("assets/brand/bss-hex.svg");
  assert.match(hex, /<polygon[^>]*fill="#B60000"/, "the hexagon is the brand red");
  assert.match(hex, /<image href="data:image\/png;base64,/, "the cream hand is embedded, so the SVG icon stands alone");
  for (const f of ["favicon-64.png", "apple-touch-icon.png"]) {
    assert.ok(fs.statSync(path.join(OUT, "assets", "brand", f)).size > 500, f);
  }
});
