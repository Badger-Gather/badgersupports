/* Header button rows (owner, 12 Nov 2026): in a page opening's row the primary keeps the full
   treatment and every other pill goes quieter in the header's own colour — never grey, never the
   old white — and on a desktop the pagehead row never wraps. The event hero's two rows are the
   exception (owner, 13 Nov 2026): in the hero's narrower column the strip cut the last button,
   so they wrap on a desktop too. Amended 23 Nov 2026: the pagehead row wraps on a desktop too —
   its scrolling strip cut the workshops hero's last pill in half at the edge, the same fault.
   These tests pin the rules in blocks.css and re-measure the shipped colour pairs from
   tokens.css. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const css = fs.readFileSync(path.join(ROOT, "src/styles/blocks.css"), "utf8");
const tokens = fs.readFileSync(path.join(ROOT, "src/styles/tokens.css"), "utf8");

const rule = (selector) => {
  const i = css.indexOf(selector);
  assert.ok(i >= 0, `rule for ${selector}`);
  return css.slice(i, css.indexOf("}", i));
};

test("pagehead and feature-card pills wear the header's own tint, deep words, no white", () => {
  const r = rule(".pagehead-actions .go, .feature-actions .go");
  assert.match(r, /background: var\(--accent-tint\)/);
  assert.match(r, /color: var\(--accent-deep\)/);
  assert.doesNotMatch(r, /--field|#fff|white/i);
  const badge = rule(".pagehead-actions .go .go-ic, .feature-actions .go .go-ic");
  assert.match(badge, /color-mix\(in srgb, var\(--accent\) 16%, transparent\)/);
  assert.match(badge, /color: var\(--accent-deep\)/);
});

test("event-hero pills are a cream wash over the hero's own colour, cream words", () => {
  const r = rule(".eventhero .more-links .go");
  assert.match(r, /background: color-mix\(in srgb, var\(--cream\) 7%, transparent\)/);
  assert.match(r, /color: var\(--cream\)/);
  assert.doesNotMatch(r, /--field|#fff/i);
});

test("on a desktop the pagehead row wraps too, so no pill is cut at the edge", () => {
  /* The strip's turn (23 Nov 2026): as a sideways-scrolling strip the Request a Workshop
     hero's six buttons ran wider than the band and the last pill sat cut in half at the edge
     with no cue the strip scrolled — the same fault the event hero's rows were unwrapped for
     on 13 Nov 2026. The base rule wraps; this pins that the desktop block no longer overrides
     that with a strip. (This test replaces the one that pinned the strip, which the owner's
     fix ruling of 23 Nov 2026 superseded.) */
  assert.equal(css.indexOf(".pagehead-actions { flex-wrap: nowrap"), -1);
  assert.equal(css.indexOf(".pagehead-actions::-webkit-scrollbar"), -1);
  assert.match(rule(".pagehead-actions"), /flex-wrap: wrap/);
});

test("the event hero's rows wrap on a desktop too, so every button stays in the frame", () => {
  /* The hero's rows sit in its narrower main column beside the photos; as a scroll strip the
     last button was cut at the column's edge at every desktop width (measured 861-1600,
     PUBLIC-CRAFT-SUGGEST-CLIP-HANDOFF-2026-11-13). Their base rules wrap; this pins that the
     desktop block no longer overrides that for either row. */
  assert.equal(css.indexOf(".feature-actions { flex-wrap: nowrap"), -1);
  assert.equal(css.indexOf(".eventhero .more-links { flex-wrap: nowrap"), -1);
  assert.match(rule(".feature-actions"), /flex-wrap: wrap/);
  const base = fs.readFileSync(path.join(ROOT, "src/styles/base.css"), "utf8");
  const i = base.indexOf(".more-links {");
  assert.ok(i >= 0, "base .more-links rule");
  assert.match(base.slice(i, base.indexOf("}", i)), /flex-wrap: wrap/);
});

/* --- the shipped pairs, re-measured from tokens.css --- */
const tok = (name) => tokens.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))[1];
const lum = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const mix = (fg, bg, t) => "#" + [0, 2, 4].map((i) => {
  const f = parseInt(fg.slice(1 + i, 3 + i), 16), b = parseInt(bg.slice(1 + i, 3 + i), 16);
  return Math.round(t * f + (1 - t) * b).toString(16).padStart(2, "0");
}).join("");

const SETS = {
  red: ["red", "red-deep", "red-tint"],
  peer: ["peer", "peer-deep", "peer-tint"],
  craft: ["craft", "craft-deep", "craft-tint"],
  workshops: ["workshops", "workshops-deep", "workshops-tint"],
};

test("every header colour's quiet pairs pass WCAG AA for text", () => {
  const cream = tok("cream");
  for (const [name, [a, d, t]] of Object.entries(SETS)) {
    const accent = tok(a), deep = tok(d), tint = tok(t);
    assert.ok(ratio(deep, tint) >= 4.5, `${name}: deep on tint ${ratio(deep, tint).toFixed(2)}`);
    assert.ok(ratio(deep, mix(accent, tint, 0.18)) >= 4.5, `${name}: deep on tint hover ${ratio(deep, mix(accent, tint, 0.18)).toFixed(2)}`);
    assert.ok(ratio(cream, mix(cream, accent, 0.07)) >= 4.5, `${name}: cream on washed accent ${ratio(cream, mix(cream, accent, 0.07)).toFixed(2)}`);
    assert.ok(ratio(cream, mix(deep, accent, 0.30)) >= 4.5, `${name}: cream on hero hover ${ratio(cream, mix(deep, accent, 0.30)).toFixed(2)}`);
  }
});

test("the workshops opening carries its one primary and no rival topic links", () => {
  const page = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pages/request-a-workshop.json"), "utf8"));
  const head = page.blocks.find((b) => b.type === "pagehead");
  assert.ok(head.primary, "primary present");
  assert.equal(head.primary.href, "/forms/workshop-request/", "the primary goes to the request form");
  assert.ok(!(head.links || []).length, "no topic pills compete beside the primary; the topics stand in their sections below");
  const sections = page.blocks.filter((b) => b.type === "expect").length;
  assert.ok(sections >= 5, "the five topic sections remain on the page");
});
