/* The Accessibility settings panel (owner, 30 Nov 2026): a dialog on every page, opened by
   the footer's Accessibility link and by the floating button at the bottom left; choices
   apply at once and are kept on the device under a versioned localStorage key, laid on by
   the head script before first paint. The statement's words live on their own branch. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";

const OUT = path.join(ROOT, "local", "test-build-a11y-panel");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const asset = (kind, name) => {
  const dir = path.join(OUT, "assets", kind);
  const found = fs.readdirSync(dir, { recursive: true }).map(String).find((f) => f.endsWith(name));
  return fs.readFileSync(path.join(dir, found), "utf8");
};
/* PUB-01: the styles ship split (core + per-block + tail), so a rule may stand in
   any of them; the whole set, read together, is what "the styles" means now. */
const allCss = () => fs.readdirSync(path.join(OUT, "assets", "css")).sort()
  .map((f) => fs.readFileSync(path.join(OUT, "assets", "css", f), "utf8")).join("\n");

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-30" });
});

const PAGES = ["index.html", "404.html", path.join("operations", "accessibility", "index.html")];

test("every page carries the panel as a named dialog and the floating button at the bottom left", () => {
  for (const p of PAGES) {
    const page = read(p);
    assert.match(page, /<dialog class="a11y-panel" data-a11y-panel data-analytics="off" aria-labelledby="a11y-panel-h">/, p);
    assert.match(page, /<h2 id="a11y-panel-h">Accessibility settings<\/h2>/, p);
    assert.match(page, /<button type="button" class="a11y-close" data-a11y-close aria-label="Close">/, p);
    assert.match(page, /<button type="button" class="a11y-fab" data-a11y-open aria-label="Accessibility settings">/, p);
    /* the panel and the Safety Exit never share a corner: the button's rule stands at the left */
    assert.ok(page.indexOf('class="a11y-fab"') > page.indexOf('class="a11y-panel"'), `${p}: the button follows the panel in the page`);
  }
  const styles = allCss();
  assert.match(styles, /\.a11y-fab\{[^}]*position:fixed;[^}]*left:1rem;[^}]*bottom:1rem/, "the button is fixed at the bottom left");
  assert.match(styles, /\.safety-exit\{[^}]*right:1rem;[^}]*bottom:1rem/, "the Safety Exit keeps the bottom right");
  assert.match(styles, /\.a11y-panel\{[^}]*border:1px solid var\(--line\)/, "the panel is a plain panel with a real edge");
});

test("the footer's Accessibility link opens the panel, and the statement stays reachable inside it", () => {
  for (const p of PAGES) {
    const page = read(p);
    const footer = page.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
    assert.match(footer, /<a href="\/operations\/accessibility\/"[^>]*data-a11y-open="">Accessibility<\/a>/, `${p}: the footer link carries the panel opener`);
    const panel = page.match(/<dialog class="a11y-panel"[\s\S]*?<\/dialog>/)[0];
    assert.match(panel, /href="\/operations\/accessibility\/"[^>]*>Accessibility statement<\/a>/, `${p}: the statement is linked inside the panel`);
    assert.match(panel, /href="mailto:accessibility@badgersupports\.org"[^>]*>Report an accessibility problem<\/a>/, `${p}: the feedback address is linked inside the panel`);
    assert.match(panel, /Your choices are saved on this device\./, `${p}: the panel says where choices are kept`);
  }
});

test("the panel offers the approved set and no more", () => {
  const panel = read("index.html").match(/<dialog class="a11y-panel"[\s\S]*?<\/dialog>/)[0];
  for (const needle of [
    "Text size", "Standard (100%)", "Large (125%)", "Extra large (150%)",
    "Colour theme", "System", "Light", "Dark",
    "Motion", "Follow system", "Reduce motion",
    "Higher contrast", "Comfortable spacing", "Underline all links", "Stronger focus outline",
    "Reset to defaults",
  ]) assert.ok(panel.includes(needle), `the panel offers ${needle}`);
  for (const banned of ["font", "Font", "cursor", "Cursor", "reading guide", "Reading guide"]) {
    assert.ok(!panel.includes(banned), `the panel does not offer ${banned}`);
  }
  /* native controls, so the state is exposed correctly: radios for the three-way choices,
     switches for the on/off ones */
  assert.equal((panel.match(/type="radio"/g) || []).length, 8, "eight radio choices");
  assert.equal((panel.match(/type="checkbox" role="switch"/g) || []).length, 4, "four switches");
});

test("choices are laid on before first paint and kept under a versioned key, validated", () => {
  const page = read("index.html");
  const head = page.slice(0, page.indexOf("</head>"));
  assert.ok(head.includes("bss-a11y-v1"), "the head script reads the versioned key");
  assert.ok(head.includes("a11y-dark") && (head.includes("data-a11y-text") || head.includes("a11yText")), "the head script lays the choices on the root element, the theme marker included");
  /* PUB-09: scripts are named by their own content — find the panel's by stem. */
  const jsDir = path.join(OUT, "assets", "js");
  const jsName = fs.readdirSync(jsDir).find((f) => /^accessibility\.[0-9a-f]{10}\.js$/.test(f));
  const js = fs.readFileSync(path.join(jsDir, jsName), "utf8");
  assert.ok(js.includes("bss-a11y-v1"), "the panel script keeps the same key");
  assert.ok(js.includes("showModal"), "the panel opens as a modal dialog");
  assert.ok(js.includes("a11y.statusSaved") && js.includes("a11y.statusReset"), "the panel reports saving and resetting in the site's words");
  const styles = allCss();
  for (const rule of ["html.a11y-underline", "html.a11y-focus", "html.a11y-spacing", "html.a11y-motion", "html.a11y-dark", "html.a11y-contrast"]) {
    assert.ok(styles.includes(rule), `the stylesheet carries ${rule}`);
  }
  assert.match(styles, /html\.a11y-focus :focus-visible\{[^}]*outline-width:5px/, "the stronger outline amplifies the focus ring");
});

test("the panel's statement link lands on the accessibility page", () => {
  /* The statement's own words are carried by the reconciled-statement branch
     (owner, 30 Nov 2026); this branch only owes the link, and the page it lands on. */
  const page = read(path.join("operations", "accessibility", "index.html"));
  assert.match(page, /<h1[^>]*>Accessibility<\/h1>/, "the statement page stands at the linked path");
});
