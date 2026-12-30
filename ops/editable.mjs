import { isDirect } from "./direct.mjs";
/* Is every word editable? Lists any word the code prints that is not a text key.
 *
 *   node ops/editable.mjs
 *
 * Words a visitor reads live in one of: page content (content/pages), site settings
 * (content/site.json), form definitions (content/forms), the mood list (content/widgets), the
 * media list (alt text), or the text registry (content/text.json). Code holds none. This reads
 * every renderer, browser script and server module and fails on:
 *   - words in the markup of an html`…` template, or in an aria-label, alt, title or placeholder;
 *   - a word passed straight to link(), or offered as a fallback with ||;
 *   - a word put on the page by a browser script (textContent, append, setAttribute, innerHTML,
 *     markup parsed from a literal);
 *   - a t("key") that the registry lacks, or that a browser script uses without CLIENT_TEXT
 *     sending it to the page.
 * Keys nobody uses are listed as a warning, not a failure.
 *
 * An attribute is not a word (13 November 2026, proposal C-40, deciding the standing red the
 * audit recorded as P4). A nested template can be only an attribute — cards.mjs renders
 * html` tabindex="0"` for its row layout — and a bare fragment has no tag for the scanner to
 * strip, so the attribute's name reached the text test and failed every full check while
 * naming no word a visitor reads. The scan strips attribute assignments from a template's
 * text before judging it, as a category: any attribute, not this one string. What it does
 * not strip is an attribute whose value a person hears — aria-label, alt, title and
 * placeholder are still judged above, fragment or not. The calibration in test/text.test.mjs
 * proves both directions.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { CLIENT_TEXT } from "../src/shared/text.mjs";
import { finish } from "./finish.mjs";

/* The tree this tool belongs to, by the real path of the file itself: invoked through a link (a worktree
   alias, a linked folder), the address it was started by names the link, and the scan must still read the
   tree the file lives in, never the link's neighbourhood. */
const here = (() => { const p = url.fileURLToPath(import.meta.url); try { return fs.realpathSync(p); } catch { return p; } })();
const ROOT = path.resolve(path.dirname(here), "..");
const WORD = /[A-Za-z]{2,}/;
const A11Y_ATTRS = /\b(aria-label|aria-description|alt|title|placeholder)=(?:\"([^\"]*)\"|'([^']*)')/g;

function walk(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

/* The static parts of every html`…` template in a source file, with "\u0001" where each ${…} was.
   A small scanner: it skips comments and strings, and follows ${…} into nested templates. */
export function htmlTemplates(src) {
  const found = [];
  let i = 0;
  function skipString(q) { i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } i++; }
  function readTemplate(tagged) {
    i++; // past the opening backtick
    let text = "";
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") { text += src[i + 1]; i += 2; continue; }
      if (src[i] === "$" && src[i + 1] === "{") { i += 2; readCode(1); text += "\u0001"; continue; }
      text += src[i++];
    }
    i++;
    if (tagged) found.push(text);
  }
  function skipRegex() {
    i++; // past the opening slash
    let inClass = false;
    while (i < src.length) {
      const c = src[i];
      if (c === "\\") { i += 2; continue; }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) { i++; break; }
      else if (c === "\n") break;
      i++;
    }
    while (i < src.length && /[a-z]/i.test(src[i])) i++; // flags
  }
  /* Keywords after which a value — and so a regex literal — may start
     (Q-3120): a word like `return` is not an operand, so the slash after it
     opens a regex, where treating the word as an operand would take the
     slash as division, the regex's quote as a string opener, and swallow a
     later template into that string. */
  const EXPR_START = new Set(["return", "typeof", "case", "delete", "void", "in", "of", "instanceof", "new", "throw", "yield", "await", "else", "do"]);
  function readCode(depth) {
    // A slash opens a regex literal only where a value cannot stand before it;
    // after an operand (name, number, string, template, closing bracket) it divides.
    let operand = false;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") { const end = src.indexOf("*/", i + 2); i = end < 0 ? src.length : end + 2; continue; }
      if (c === "/" && !operand) { skipRegex(); operand = true; continue; }
      if (c === '"' || c === "'") { skipString(c); operand = true; continue; }
      if (c === "`") { readTemplate(/html\s*$/.test(src.slice(Math.max(0, i - 8), i))); operand = true; continue; }
      if (c === "{") { depth++; operand = false; i++; continue; }
      if (c === "}") { depth--; operand = true; i++; continue; }
      if (c === ")" || c === "]") { operand = true; i++; continue; }
      if (/[A-Za-z_$]/.test(c)) { let j = i + 1; while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++; operand = !EXPR_START.has(src.slice(i, j)); i = j; continue; }
      if (/[0-9]/.test(c)) { operand = true; i++; continue; }
      if (!/\s/.test(c)) operand = false;
      i++;
    }
  }
  readCode(Infinity);
  return found;
}

function templateProblems(file, src) {
  const out = [];
  for (const tpl of htmlTemplates(src)) {
    for (const m of tpl.matchAll(A11Y_ATTRS)) {
      const raw = m[2] ?? m[3] ?? "";
      const v = raw.replace(/\u0001/g, "");
      if (WORD.test(v)) out.push(`${file}: ${m[1]}="${raw.replace(/\u0001/g, "${…}")}"`);
    }
    const text = tpl.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "\u0002");
    for (const seg of text.split("\u0002")) {
      /* Attribute assignments are markup, not words (see the header): in a tag they are
         stripped with it; in a bare nested fragment they survive to here, so strip them as
         a category before judging what is left as text. */
      const words = seg.replace(/\u0001/g, " ")
        .replace(/\b[a-zA-Z][a-zA-Z0-9-]*="[^"]*"/g, " ")
        .replace(/\b[a-zA-Z][a-zA-Z0-9-]*='[^']*'/g, " ")
        .replace(/\b[a-zA-Z][a-zA-Z0-9-]*=[^\s"'=]+/g, " ")
        .replace(/&[a-z]+;|&#\d+;/g, " ").trim();
      if (WORD.test(words)) out.push(`${file}: text "${words.slice(0, 60)}"`);
    }
  }
  return out;
}

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

function literalProblems(file, src, { client }) {
  const out = [];
  const code = stripComments(src);
  const lit = String.raw`(["'\`])((?:(?!\1)[^\\]|\\.)*?)\1`;
  const rules = [
    [new RegExp(String.raw`\blink\(ctx,[^,]+,\s*` + lit, "g"), "link text"],
    [new RegExp(String.raw`\|\|\s*` + lit, "g"), "fallback", (v) => /[A-Z ]/.test(v)],
  ];
  if (client) {
    rules.push(
      [new RegExp(String.raw`textContent\s*[:=]\s*` + lit, "g"), "textContent"],
      [new RegExp(String.raw`\.(?:append|prepend|after|before|replaceChildren)\(\s*` + lit, "g"), "inserted text"],
      [new RegExp(String.raw`setAttribute\(\s*["'](?:aria-label|title|alt|placeholder)["']\s*,\s*` + lit, "g"), "attribute"],
      [new RegExp(String.raw`parseFromString\(\s*` + lit, "g"), "parsed markup"],
    );
    if (/\.innerHTML\s*=/.test(code)) out.push(`${file}: innerHTML (build elements and set textContent instead)`);
  }
  for (const [re, what, extra] of rules) {
    for (const m of code.matchAll(re)) {
      const v = m[2].replace(/\$\{[^}]*\}/g, "");
      if (WORD.test(v) && (!extra || extra(v))) out.push(`${file}: ${what} "${m[2].slice(0, 60)}"`);
    }
  }
  return out;
}

/* Hard-coded words in one source file. Exported so the tests can prove the scan catches one. */
export function sourceProblems(rel, src, { client = false } = {}) {
  return [...templateProblems(rel, src), ...literalProblems(rel, src, { client })];
}

/* Every key the code asks for: t("a.b"), ctx.t("a.b"), and t(`a.${x}`) as the prefix "a.". */
function keysUsed(src) {
  const exact = new Set();
  const prefixes = new Set();
  for (const m of src.matchAll(/\bt\(\s*"([a-zA-Z0-9.]+)"/g)) exact.add(m[1]);
  for (const m of src.matchAll(/\bt\(\s*`([a-zA-Z0-9.]+)\$\{/g)) prefixes.add(m[1]);
  for (const m of src.matchAll(/\bt\(\s*[^)"`]*\?\s*"([a-zA-Z0-9.]+)"\s*:\s*"([a-zA-Z0-9.]+)"/g)) { exact.add(m[1]); exact.add(m[2]); }
  return { exact, prefixes };
}

/* Is a dynamically referenced key family (a prefix such as "form.status.")
 * delivered to a browser page? Only a CLIENT_TEXT wildcard entry whose own
 * prefix is an ancestor of — or equal to — the family delivers the whole
 * family: an exact key sends one key, and a narrower wildcard sends only its
 * own sub-family, so neither can stand for the family the code may build. */
export function prefixSent(prefix, allowed) {
  return (allowed || []).some((a) => a.endsWith(".*") && prefix.startsWith(a.slice(0, -1)));
}

export function editableReport() {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));
  const keys = new Set(Object.keys(registry.text));
  const problems = [];
  const used = new Set();
  const usedPrefixes = new Set();
  const files = [
    ...walk(path.join(ROOT, "src/render"), [".mjs"]).map((f) => ({ f, client: false })),
    ...walk(path.join(ROOT, "src/client"), [".js"]).map((f) => ({ f, client: true })),
    ...walk(path.join(ROOT, "netlify"), [".mjs"]).map((f) => ({ f, client: false })),
    { f: path.join(ROOT, "src/shared/forms.mjs"), client: false },
  ];
  for (const { f, client } of files) {
    const rel = path.relative(ROOT, f);
    const src = fs.readFileSync(f, "utf8");
    problems.push(...sourceProblems(rel, src, { client }));
    const k = keysUsed(src);
    for (const key of k.exact) {
      used.add(key);
      if (!keys.has(key)) problems.push(`${rel}: t("${key}") is not in content/text.json`);
    }
    for (const p of k.prefixes) {
      usedPrefixes.add(p);
      if (![...keys].some((key) => key.startsWith(p))) problems.push(`${rel}: no text key starts with "${p}"`);
    }
    if (client) {
      const allowed = CLIENT_TEXT[path.basename(f)] || [];
      const sent = (key) => allowed.some((a) => (a.endsWith(".*") ? key.startsWith(a.slice(0, -1)) : a === key));
      for (const key of k.exact) if (!sent(key)) problems.push(`${rel}: uses "${key}" but CLIENT_TEXT does not send it to the page`);
      for (const p of k.prefixes) if (!prefixSent(p, allowed)) problems.push(`${rel}: uses keys under "${p}" but CLIENT_TEXT does not send that family to the page`);
    }
  }
  // errorText() takes its keys from a switch over codes, through t: count those as used.
  for (const key of keys) if (key.startsWith("form.error.")) used.add(key);
  for (const list of Object.values(CLIENT_TEXT)) for (const k of list) if (!k.endsWith(".*") && !keys.has(k)) problems.push(`src/shared/text.mjs: CLIENT_TEXT names "${k}", which is not a text key`);
  const unused = [...keys].filter((k) => !used.has(k) && ![...usedPrefixes].some((p) => k.startsWith(p)));
  return { problems, unused, keys: keys.size, files: files.length };
}

if (isDirect(import.meta.url)) {
  const r = editableReport();
  for (const p of r.problems) console.log(`  not editable: ${p}`);
  for (const k of r.unused) console.log(`  unused key:   ${k}`);
  console.log(`${r.files} files, ${r.keys} text keys: ${r.problems.length} words not editable, ${r.unused.length} keys unused`);
  finish(r.problems.length ? 1 : 0);
}
