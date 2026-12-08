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
   follow-on, owner, 7 Dec 2026). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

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
  assert.ok(summary.includes("Version 1.0.0"), "the summary carries the version");
  assert.ok(!summary.includes("commit"), "the summary does not carry the commit");
  assert.match(block[0], /<p class="footer-commit">commit (?:[0-9a-f]{7}|unknown)/, "the commit stands inside the disclosure");
  assert.ok(!footer.replace(block[0], "").includes("commit"), "no commit stands outside the disclosure");
  const close = footer.indexOf("footer-close");
  assert.ok(close >= 0 && close < footer.indexOf("footer-version") && footer.indexOf("footer-version") < footer.indexOf("footer-copy"), "version and copyright stand together in the closing block");
});

test("the closing block stands in the legal group under its list, not in a row of its own", () => {
  const footer = footerOf(read("index.html"));
  const legalHeading = footer.indexOf("Legal and staff");
  const legalList = footer.indexOf("legal-list");
  const close = footer.indexOf("footer-close");
  assert.ok(legalHeading >= 0 && legalList > legalHeading && close > legalList, "the closing block stands in the legal group, under its list");
  assert.ok(footer.indexOf("footer-copy") > close, "the copyright stands in the closing block");
  const sheet = css();
  assert.ok(!/\.footer-close\{[^}]*grid-column/.test(sheet), "the closing block spans no grid row of its own");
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

test("the legal group's rows stand tight and the closing block's set-off is the band's --s2 step", () => {
  const sheet = css();
  assert.match(sheet, /\.legal-list\{[^}]*gap:0 var\(--s4\)/, "the legal rows stand directly on each other, the column gap kept");
  assert.ok(!/\.legal-list\{[^}]*gap:var\(--s1\)/.test(sheet), "no --s1 row gap stands in the legal list");
  assert.match(sheet, /\.footer-close\{[^}]*margin-top:var\(--s2\)/, "the closing block's set-off is --s2");
  assert.ok(!/\.footer-close\{[^}]*margin-top:var\(--s3\)/.test(sheet), "the closing block's set-off is no longer --s3");
});
