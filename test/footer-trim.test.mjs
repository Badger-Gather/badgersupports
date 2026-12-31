/* The footer's trim (owner, 7 Dec 2026): the brand column keeps the lockup, the address
   and the funding line; the affiliation paragraph no longer stands there — the same
   statement stands on About › What We Do, checked below. The top band's link columns
   stand tighter: a 32px target with the list's own gap (a 40px row pitch) against the
   shared 44px target the band's other lists keep. The strip's closing block: the version
   stands as a <details> disclosure in the site's native pattern, the commit it was built
   from folded under it until the version is opened, and the copyright line stands with
   it in the same block — in the Legal and Staff group, under its list, not in a row of
   its own under the groups (the relocation, owner, 7 Dec 2026). The version and
   the copyright stand on one line, side by side, the version first (the one-line
   follow-on, owner, 7 Dec 2026). The legal group's rows stand tight — no gap
   between them, their 44px targets directly on each other — and the closing
   block's set-off from the list is the band's --s2 step (the legal-spacing
   follow-on, owner, 7 Dec 2026). Scheme A (owner, 7 Dec 2026): the lower band is
   gone — four quiet columns stand in the top band (the Contact column merged:
   the accessibility line and the SPILL chip stand in it, under its links; the
   social circles stand under the brand lockup, their heading dropped) and one
   slim bar beneath carries the legal list, the Staff sign-in and the closing
   block in its one-line form. Removes nothing, folds nothing. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { siteVersion } from "../ops/build-info.mjs";

const OUT = path.join(ROOT, "local", "test-build-footer-trim");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const footerOf = (page) => page.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
const css = () => {
  const dir = path.join(OUT, "assets", "css");
  return fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".css"))), "utf8");
};

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-10-20" });
});

test("the brand column keeps the address and the funding line; the affiliation paragraph is gone from the footer and stands on What We Do", () => {
  for (const p of ["index.html", "404.html"]) {
    const footer = footerOf(read(p));
    assert.ok(footer.includes("footer-address"), `${p}: the address stands`);
    assert.ok(footer.includes("funded in part by the"), `${p}: the funding line stands`);
    assert.ok(!footer.includes("dual-registered"), `${p}: no affiliation paragraph in the footer`);
  }
  const about = read("about/what-we-do/index.html");
  assert.ok(about.includes("independent, dual-registered student organization"), "the statement stands on What We Do");
});

test("the version is a closed disclosure; the commit shows only inside it, and the copyright stands with it in the closing block", () => {
  const footer = footerOf(read("index.html"));
  const block = footer.match(/<details class="footer-version">[\s\S]*?<\/details>/);
  assert.ok(block, "the version is a details disclosure");
  assert.ok(!block[0].startsWith("<details class=\"footer-version\" open"), "the disclosure starts closed");
  const summary = block[0].match(/<summary>([\s\S]*?)<\/summary>/)[1];
  assert.ok(summary.includes(`Version ${siteVersion()}`), "the summary carries the version");
  assert.ok(!summary.includes("commit"), "the summary does not carry the commit");
  assert.match(block[0], /<p class="footer-commit">commit (?:[0-9a-f]{7}|unknown)/, "the commit stands inside the disclosure");
  assert.ok(!footer.replace(block[0], "").includes("commit"), "no commit stands outside the disclosure");
  const close = footer.indexOf("footer-close");
  assert.ok(close >= 0 && close < footer.indexOf("footer-version") && footer.indexOf("footer-version") < footer.indexOf("footer-copy"), "version and copyright stand together in the closing block");
});

test("the closing block stands in the slim bar, after the legal list, on the bar's own row", () => {
  const footer = footerOf(read("index.html"));
  const bar = footer.indexOf("footer-bar");
  const legalList = footer.indexOf("legal-list");
  const close = footer.indexOf("footer-close");
  assert.ok(bar >= 0 && legalList > bar && close > legalList, "the closing block stands in the slim bar, after the legal list");
  assert.ok(footer.indexOf("footer-copy") > close, "the copyright stands in the closing block");
  assert.ok(!footer.includes("Legal and staff"), "the Legal and Staff heading is gone — the bar carries no heading");
  assert.ok(!footer.includes("footer-bottom"), "the lower band is gone");
  const sheet = css();
  assert.ok(!/\.footer-close\{[^}]*grid-column/.test(sheet), "the closing block spans no grid row of its own");
  assert.match(sheet, /\.footer-bar\{[^}]*display:flex/, "the bar lays its contents out as one row");
  assert.match(sheet, /\.footer-bar\{[^}]*flex-wrap:wrap/, "the bar wraps as a whole at narrow widths");
});

test("the closing block stands on one line: the version and the copyright side by side", () => {
  const sheet = css();
  assert.match(sheet, /\.footer-close\{[^}]*flex-direction:row/, "the closing block is a row, not a stack");
  assert.match(sheet, /\.footer-close\{[^}]*align-items:center/, "the version and the copyright centre on each other");
  assert.ok(!/\.footer-close\{[^}]*flex-direction:column/.test(sheet), "the closing block does not stack its two lines");
  const footer = footerOf(read("index.html"));
  assert.ok(footer.indexOf("footer-version") < footer.indexOf("footer-copy"), "the version stands first, the copyright beside it");
});

test("the link columns take a 32px target; the band's shared list rule keeps 44px", () => {
  const sheet = css();
  assert.match(sheet, /\.site-footer ul a\{[^}]*min-height:44px/, "the shared footer list rule keeps the 44px target");
  assert.match(sheet, /\.footer-top ul a\{[^}]*min-height:32px/, "the top band's columns take the tighter target");
});

test("the bar's legal rows stand tight and the closing block carries no set-off of its own", () => {
  const sheet = css();
  assert.match(sheet, /\.legal-list\{[^}]*gap:0 var\(--s4\)/, "the legal rows stand directly on each other, the column gap kept");
  assert.ok(!/\.legal-list\{[^}]*gap:var\(--s1\)/.test(sheet), "no --s1 row gap stands in the legal list");
  assert.ok(!/\.footer-close\{[^}]*margin-top/.test(sheet), "the closing block stands on the bar's row — no top margin sets it off");
});

test("Scheme A: four quiet columns — the Contact column is merged and the social circles stand under the lockup", () => {
  const footer = footerOf(read("index.html"));
  const at = (n) => footer.indexOf(n);
  assert.ok(at('<p class="footer-col-title">Organization</p>') >= 0 && at('<p class="footer-col-title">Organization</p>') < at('<p class="footer-col-title">Community</p>') && at('<p class="footer-col-title">Community</p>') < at('<p class="footer-col-title">Contact</p>'), "the columns stand in order: Organization, Community, Contact");
  assert.equal(footer.split('<p class="footer-col-title">Contact</p>').length - 1, 1, "Contact is headed once");
  assert.ok(at('<p class="footer-col-title">Contact</p>') < at('href="/join/email-list/#b-form-email-list"') && at('href="/join/email-list/#b-form-email-list"') < at("Feedback, questions or accessibility issues:"), "the accessibility line stands in the Contact column, under its links");
  assert.ok(at("Feedback, questions or accessibility issues:") < at('class="footer-spill"') && at('class="footer-spill"') < at('class="footer-bar"'), "the SPILL chip stands in the Contact column, under the accessibility line");
  assert.ok(!footer.includes("Badger Supports elsewhere"), "the Elsewhere heading is dropped");
  const brand = footer.slice(at('class="footer-brand"'), at('<p class="footer-col-title">Organization</p>'));
  assert.ok(brand.indexOf('class="social"') > brand.indexOf("footer-lockup"), "the social circles stand under the lockup");
  for (const name of ["Instagram", "TikTok", "LinkedIn", "WIN"]) assert.ok(brand.includes(name), `the ${name} circle stands in the brand column with its name`);
  const sheet = css();
  assert.match(sheet, /\.site-footer \.footer-col-title\{[^}]*text-transform:uppercase/, "the headings are quieted to small capitals");
  assert.match(sheet, /\.site-footer \.footer-col-title\{[^}]*opacity:\.85/, "the headings stand at reduced opacity");
  assert.match(sheet, /\.footer-funding\{[^}]*font-size:\.875rem/, "the funding line stands smaller");
  assert.match(sheet, /\.footer-funding\{[^}]*opacity:\.85/, "the funding line stands quieter");
});
