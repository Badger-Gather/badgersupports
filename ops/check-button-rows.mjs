#!/usr/bin/env node
/* The split action-row scan (the owner's ruling of 3 December 2026: action buttons that
 * belong to one row sit on ONE line — "I should not have to keep asking, stop doing this").
 *
 * What it catches, from the source, in two shapes:
 *
 * 1. Two action rows (.staff-actions in the staff console, .edit-actions in the edit
 *    box) standing as consecutive siblings in one container — with nothing between
 *    them but the rows' own aria-live status regions, which render nothing until a
 *    save speaks — where every control in both rows is a button. Those buttons are
 *    one action row written as two, so they render on two lines.
 *
 * 2. An action row standing in a container beside a control that draws its own
 *    action row — a function that fills its box by replaceChildren with an action
 *    row, as the form card's switch does for its confirmation. That is the shape
 *    Nicholas photographed on the staff form cards (3 December 2026): Work in
 *    Connect stood in the card's row and the switch's Open This Form / Close This
 *    Form in its own row beneath it, one stacked pair. The switch now renders its
 *    button straight into the card's one row; this shape keeps it there.
 *
 * A row that carries a field, a line of text or any other control is a working
 * row, not an action row, and is left alone; so is a row whose neighbour is real
 * content.
 *
 * The machinery follows SPILL's ops/check-button-rows.mjs, kept in step with it,
 * retargeted at this site's element builder (el(tag, props, ...children)) and its
 * copy store (content/text.json).
 *
 * Report only, like steps 5d and 5e of ops/check.mjs: findings are printed and
 * never fail the check (owner ruling, 28 November 2026 — checks report, they
 * never block). What this layer cannot see — rows assembled by appendChild,
 * rows whose buttons wrap onto two lines inside one row at the standard width,
 * and the public pages' template-built action containers (one per block by
 * construction) — is what the rendered probe measures on the built site; the
 * audit of 3 December 2026 ran it over every public page and every staff view
 * and its findings are the record in
 * PUBLIC-FORM-CARD-COMBINE-HANDOFF-2026-12-03.md.
 *
 * Named exceptions (a recorded decision, not a silence) live in EXCEPTIONS below:
 * a pair of stacked action rows a design genuinely keeps apart, each with its
 * reason. */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

/* Pairs of stacked action rows that are a design, not a fault. Matched on the file and
 * the two rows' first button labels, so an exception cannot silently cover a new pair. */
const EXCEPTIONS = [
  /* { file: "src/client/example.js", first: "…", second: "…", reason: "…" } */
];

/* The classes that make an action row on this site. */
const ROW_CLASSES = ["staff-actions", "edit-actions"];

/* ---------- the copy defaults, so a finding can name its buttons ---------- */

function copyDefaults(root) {
  const map = new Map();
  const file = path.join(root, "content", "text.json");
  if (!fs.existsSync(file)) return map;
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(data.text || {})) {
      if (value && typeof value.text === "string") map.set(key, value.text);
    }
  } catch { /* an unreadable copy store leaves labels to the keys themselves */ }
  return map;
}

/* ---------- masking: strings, templates, comments and regexes out of the way ----------
 * (The same machinery as SPILL's ops/check-button-rows.mjs, kept in step with it.) */

function maskSource(src) {
  const strings = [];
  let out = "";
  let i = 0;
  /* The placeholder carries the literal's own newlines, so lineOf() counting "\n"
     in the masked source reports the original line for everything after it. */
  const push = (value) => { strings.push(value); return `\u0001${strings.length - 1}\u0002${"\n".repeat((value.match(/\n/g) || []).length)}`; };
  while (i < src.length) {
    const c = src[i], next = src[i + 1];
    if (c === "/" && next === "/") { const end = src.indexOf("\n", i); const stop = end < 0 ? src.length : end; out += " ".repeat(stop - i); i = stop; continue; }
    if (c === "/" && next === "*") { const end = src.indexOf("*/", i + 2); const stop = end < 0 ? src.length : end + 2; out += src.slice(i, stop).replace(/[^\n]/g, " "); i = stop; continue; }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1, value = "";
      while (j < src.length) {
        if (src[j] === "\\") { value += src[j + 1] ?? ""; j += 2; continue; }
        if (c === "`" && src[j] === "$" && src[j + 1] === "{") {
          let depth = 1; j += 2;
          while (j < src.length && depth) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++; }
          value += " \u0003 ";
          continue;
        }
        if (src[j] === c) break;
        value += src[j]; j++;
      }
      out += push(value);
      i = Math.min(j + 1, src.length);
      continue;
    }
    if (c === "/") {
      const prev = out.replace(/\s+$/, "").slice(-1);
      const prevWord = (out.replace(/\s+$/, "").match(/([A-Za-z_$][\w$]*)$/) || [])[1] || "";
      if ("(,=:[!&|?{};".includes(prev) || ["return", "typeof", "case", "in", "of"].includes(prevWord)) {
        let j = i + 1, inClass = false;
        while (j < src.length) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "[") inClass = true; else if (src[j] === "]") inClass = false;
          else if (src[j] === "/" && !inClass) break;
          else if (src[j] === "\n") break;
          j++;
        }
        if (src[j] === "/") { out += " ".repeat(j - i + 1); i = j + 1; while (i < src.length && /[a-z]/i.test(src[i])) { out += " "; i++; } continue; }
      }
    }
    out += c; i++;
  }
  return { masked: out, strings };
}

/* ---------- the element tree, read from masked source ---------- */

/* Helpers in the client scripts whose return shape is fixed: the note box is a note,
 * the field wrapper is a working row's frame, the icon button is a button. */
const HELPER_SHAPES = {
  noteBox: { tag: "div", classes: ["staff-note"] },
  field: { tag: "div", classes: ["field"] },
  iconButton: { tag: "button", classes: ["btn"] },
};

function splitArgs(text, from, to) {
  const args = [];
  let depth = 0, start = from;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) { args.push([start, i]); start = i + 1; }
  }
  args.push([start, to]);
  return args.filter(([a, b]) => text.slice(a, b).trim() !== "");
}

function matchParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") { depth--; if (!depth) return i; }
  }
  return text.length - 1;
}

function parseFile(root, file) {
  const src = fs.readFileSync(file, "utf8");
  const { masked, strings } = maskSource(src);
  const lineOf = (pos) => masked.slice(0, pos).split("\n").length;
  const strVal = (token) => {
    const m = token.trim().match(/^\u0001(\d+)\u0002$/);
    return m ? strings[Number(m[1])] : null;
  };

  const calls = [];
  for (const m of masked.matchAll(/(?<![\w$.])el\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchParen(masked, open);
    calls.push({ callee: "el", start: m.index, open, close, args: splitArgs(masked, open + 1, close) });
  }

  /* One prop's value span inside a props object: from just after `name:` to the next
   * top-level comma or the object's end. */
  const propSpan = (props, name) => {
    const m = props.match(new RegExp(`\\b${name}\\s*:`));
    if (!m) return null;
    const from = m.index + m[0].length;
    let depth = 0;
    for (let i = from; i < props.length; i++) {
      const c = props[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (depth === 0) return [from, i]; depth--; }
      else if (c === "," && depth === 0) return [from, i];
    }
    return [from, props.length];
  };

  const nodeOf = (call) => {
    if (call.node) return call.node;
    let tag = null, classes = new Set(), ariaLive = false, hasStyle = false, textKey = null, textLiteral = null;
    if (call.args.length) tag = strVal(masked.slice(call.args[0][0], call.args[0][1]));
    if (call.args.length > 1) {
      const props = masked.slice(call.args[1][0], call.args[1][1]);
      const cs = propSpan(props, "className");
      if (cs) {
        for (const m of masked.slice(call.args[1][0] + cs[0], call.args[1][0] + cs[1]).matchAll(/\u0001(\d+)\u0002/g)) {
          for (const c of strings[Number(m[1])].split(/[\s\u0003]+/)) if (c) classes.add(c);
        }
      }
      /* A quoted prop name is a masked string placeholder, so "aria-live": and
       * "ariaLive": reach here as a placeholder token before the colon: resolve
       * the placeholder's value as well as the unquoted identifier form. */
      ariaLive = /\baria-live\b/.test(props) || /["']?ariaLive["']?\s*:/.test(props)
        || [...props.matchAll(/\u0001(\d+)\u0002\s*:/g)].some((m) => strings[Number(m[1])] === "aria-live" || strings[Number(m[1])] === "ariaLive");
      hasStyle = /\bstyle\s*:/.test(props);
      const ts = propSpan(props, "textContent");
      if (ts) {
        const value = masked.slice(call.args[1][0] + ts[0], call.args[1][0] + ts[1]);
        const lit = value.match(/\u0001(\d+)\u0002/);
        const key = value.match(/\bt\s*\(\s*\u0001(\d+)\u0002/);
        if (key) textKey = strings[Number(key[1])];
        else if (lit) textLiteral = strings[Number(lit[1])];
      }
    }
    call.node = { tag, classes, ariaLive, hasStyle, textKey, textLiteral, line: lineOf(call.start), call, file };
    return call.node;
  };

  const bindings = new Map();
  for (const m of masked.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g)) {
    const pos = m.index + m[0].length;
    let depth = 0, end = pos;
    for (; end < masked.length; end++) {
      const c = masked[end];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (depth === 0) break; depth--; }
      else if ((c === ";" || c === ",") && depth === 0) break;
    }
    const expr = masked.slice(pos, end).trim();
    const entry = { pos, end, kind: "unknown", expr };
    const callMatch = expr.match(/^([A-Za-z_$][\w$]*)\s*\(/);
    const innerCall = calls.find((c) => c.start === pos);
    if (innerCall) { entry.kind = "node"; entry.node = nodeOf(innerCall); }
    else if (/^[A-Za-z_$][\w$]*$/.test(expr)) { entry.kind = "alias"; entry.name = expr; }
    else if (callMatch && HELPER_SHAPES[callMatch[1]]) { entry.kind = "shape"; entry.shape = HELPER_SHAPES[callMatch[1]]; }
    if (!bindings.has(m[1])) bindings.set(m[1], []);
    bindings.get(m[1]).push(entry);
  }
  let self = null;
  const resolve = (name, atPos, seen = new Set()) => {
    if (seen.has(name)) return null;
    seen.add(name);
    const list = (bindings.get(name) || []).filter((b) => b.pos < atPos);
    if (!list.length) return null;
    const b = list[list.length - 1];
    if (b.kind === "node") return { el: b.node };
    if (b.kind === "shape") return { el: { tag: b.shape.tag, classes: new Set(b.shape.classes), ariaLive: false, hasStyle: false, line: 0, file } };
    if (b.kind === "alias") return resolve(b.name, b.pos, seen);
    /* Any other expression — a ternary whose branch builds the element, a call
     * whose result is the element: read its first element, as classifyArg does. */
    if (self) {
      const found = classifyArg(self, [b.pos, b.end]).find((it) => it.el);
      if (found) return found;
    }
    return null;
  };

  /* Controls that draw their own action row: a function whose body fills a box by
   * replaceChildren with an action row inside it — the switch controls, whose
   * confirmation state is a row of its own. */
  const renderers = new Set();
  {
    const replaceSpans = [];
    for (const m of masked.matchAll(/\breplaceChildren\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      replaceSpans.push([m.index, matchParen(masked, open)]);
    }
    const drawsRow = (from, to) => calls.some((c) => c.start >= from && c.start <= to
      && replaceSpans.some(([a, b]) => c.start >= a && c.start <= b)
      && ROW_CLASSES.some((rc) => nodeOf(c).classes.has(rc)));
    for (const m of masked.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const brace = masked.indexOf("{", matchParen(masked, open));
      if (brace < 0) continue;
      let depth = 0, end = brace;
      for (; end < masked.length; end++) {
        if (masked[end] === "{") depth++;
        else if (masked[end] === "}") { depth--; if (!depth) break; }
      }
      if (drawsRow(brace, end)) renderers.add(m[1]);
    }
  }

  self = { masked, strings, strVal, calls, nodeOf, resolve, lineOf, file, bindings, renderers };
  return self;
}

/* Does this source span call a control that draws its own action row — directly, or
 * through names bound to such a call (the card's datesRow held the switch through
 * two names)? Returns the control's name, or null. */
function spanCallsRenderer(ctx, text, atPos, depth = 0) {
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) if (ctx.renderers.has(m[1])) return m[1];
  if (depth >= 2) return null;
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?![\w$])/g)) {
    const list = (ctx.bindings.get(m[1]) || []).filter((b) => b.pos < atPos);
    if (!list.length) continue;
    const found = spanCallsRenderer(ctx, list[list.length - 1].expr || "", atPos, depth + 1);
    if (found) return found;
  }
  return null;
}

function classifyArg(ctx, span, depth = 0) {
  const raw = ctx.masked.slice(span[0], span[1]);
  const text = raw.trim();
  if (!text) return [];
  const base = span[0] + (raw.length - raw.trimStart().length);
  const end = base + text.length;
  if (/^(null|false|undefined)$/.test(text)) return [];
  const bareString = text.match(/^\u0001(\d+)\u0002$/);
  if (bareString) {
    /* A bare string renders as text, no box of its own — but a non-empty one is
     * still a text child: it must stay in the sequence, or a row carrying words
     * beside its buttons reads as a pure action row. Only an empty string
     * renders as nothing. */
    const value = ctx.strings[Number(bareString[1])] || "";
    return value.trim() === "" ? [] : [{ text: value }];
  }
  if (text.startsWith("...")) return classifyArg(ctx, [base + 3, end], depth + 1);
  if (text.startsWith("[") && text.endsWith("]")) {
    return splitArgs(ctx.masked, base + 1, end - 1).flatMap((s) => classifyArg(ctx, s, depth + 1));
  }
  const callMatch = text.match(/^([A-Za-z_$][\w$]*)\s*\(/);
  if (callMatch) {
    const call = ctx.calls.find((c) => c.start === base);
    if (call) return [{ el: ctx.nodeOf(call) }];
    if (HELPER_SHAPES[callMatch[1]]) { const s = HELPER_SHAPES[callMatch[1]]; return [{ el: { tag: s.tag, classes: new Set(s.classes), ariaLive: false, hasStyle: false, line: ctx.lineOf(base), file: ctx.file } }]; }
    return [{ unknown: true }];
  }
  if (/^[A-Za-z_$][\w$]*$/.test(text)) {
    const r = ctx.resolve(text, base);
    return r ? [r] : [{ unknown: true }];
  }
  let d = 0, qAt = -1, ampAt = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ("([{".includes(c)) d++;
    else if (")]}".includes(c)) d--;
    else if (d === 0 && c === "?" && text[i + 1] !== "." && text[i - 1] !== "?") { qAt = i; break; }
    else if (d === 0 && ((c === "&" && text[i + 1] === "&") || (c === "|" && text[i + 1] === "|")) && ampAt < 0) ampAt = i;
  }
  if (qAt >= 0) {
    d = 0;
    for (let i = qAt + 1; i < text.length; i++) {
      const c = text[i];
      if ("([{".includes(c)) d++;
      else if (")]}".includes(c)) d--;
      else if (d === 0 && c === ":") {
        return [
          ...classifyArg(ctx, [base + qAt + 1, base + i], depth + 1),
          ...classifyArg(ctx, [base + i + 1, end], depth + 1),
        ];
      }
    }
  }
  if (ampAt >= 0) return classifyArg(ctx, [base + ampAt + 2, end], depth + 1);
  return [{ unknown: true }];
}

/* Flatten a children list: plain wrapper divs (no class, no style, not a live region) are
 * transparent, so their children take their place in the sequence. */
function flatten(ctx, call, depth = 0) {
  const items = [];
  for (const span of call.args.slice(2)) {
    for (const item of classifyArg(ctx, span, 0)) {
      if (item.el && item.el.call && item.el.tag === "div" && item.el.classes.size === 0 && !item.el.ariaLive && !item.el.hasStyle && depth < 6) {
        items.push(...flatten(ctx, item.el.call, depth + 1));
      } else items.push(item);
    }
  }
  return items;
}

/* ---------- the scan ---------- */

/* A button's name: its textContent — a t() key read through the copy defaults, or a
 * literal label. Null when the words cannot be read from the source. */
function buttonLabel(ctx, node, defaults) {
  if (node.textLiteral) return node.textLiteral;
  if (node.textKey) return defaults.get(node.textKey) || node.textKey;
  if (!node.call) return null;
  for (const [a, b] of node.call.args.slice(2)) {
    const text = ctx.masked.slice(a, b);
    const m = text.match(/\u0001(\d+)\u0002/);
    if (!m) continue;
    const value = ctx.strings[Number(m[1])];
    if (value == null) continue;
    return defaults.get(value) || value;
  }
  return null;
}

/* The row's buttons, when the row holds buttons and nothing else: an array of labels.
 * Null when the row carries anything else — a field, a line of text, a live region, a
 * shape this scan cannot read — because then it is a working row, not an action row. */
function rowButtons(ctx, node, defaults) {
  if (!node.call) return null;
  const items = flatten(ctx, node.call);
  if (!items.length) return null;
  const labels = [];
  for (const item of items) {
    if (!item.el) return null;
    const el = item.el;
    const isButton = el.tag === "button" || (el.tag === "a" && el.classes.has("btn"));
    if (!isButton) return null;
    labels.push(buttonLabel(ctx, el, defaults) || "(an unlabelled button)");
  }
  return labels;
}

const isRow = (node) => ROW_CLASSES.some((c) => node.classes.has(c));

export function buttonRowFindings(root = ROOT) {
  const defaults = copyDefaults(root);
  const findings = [];
  const jsDir = path.join(root, "src", "client");
  const files = [];
  if (fs.existsSync(jsDir)) {
    for (const name of fs.readdirSync(jsDir)) if (name.endsWith(".js")) files.push(path.join(jsDir, name));
  }

  const seen = new Set();
  for (const file of files.sort()) {
    const ctx = parseFile(root, file);
    const rel = path.relative(root, file);
    for (const call of ctx.calls) {
      const items = flatten(ctx, call);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item.el || !isRow(item.el)) continue;
        const first = rowButtons(ctx, item.el, defaults);
        if (!first) continue;
        // The rows' own status regions render nothing until a save speaks; step over them.
        let j = i + 1;
        while (j < items.length && items[j].el && items[j].el.ariaLive) j++;
        if (j >= items.length) continue;
        const next = items[j];
        if (!next.el || !isRow(next.el)) continue;
        const second = rowButtons(ctx, next.el, defaults);
        if (!second) continue;
        const key = `${rel}:${item.el.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const excepted = EXCEPTIONS.some((x) => rel === x.file && first[0] === x.first && second[0] === x.second);
        if (excepted) continue;
        findings.push(`${rel}:${item.el.line} — two action rows are stacked: "${first.join(", ")}" and "${second.join(", ")}" belong on one line`);
      }

      /* Shape 2: a pure action row among this container's children, with a control
       * that draws its own action row standing in another child of the same
       * container — the pair apart, as the form card's switch stood. */
      const childArgs = call.args.slice(2);
      for (let k = 0; k < childArgs.length; k++) {
        const rowNode = classifyArg(ctx, childArgs[k]).map((it) => it.el).find((n) => n && isRow(n));
        if (!rowNode) continue;
        const labels = rowButtons(ctx, rowNode, defaults);
        if (!labels) continue;
        for (let j = 0; j < childArgs.length; j++) {
          if (j === k) continue;
          const name = spanCallsRenderer(ctx, ctx.masked.slice(childArgs[j][0], childArgs[j][1]), call.start);
          if (!name) continue;
          const key = `${rel}:${rowNode.line}:${name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push(`${rel}:${rowNode.line} — an action row ("${labels.join(", ")}") stands apart from the ${name} control, which draws its own action row: they belong on one line`);
        }
      }
    }
  }
  return findings;
}

if (process.argv[1] && url.pathToFileURL(process.argv[1]).href === import.meta.url) {
  const found = buttonRowFindings();
  for (const f of found) console.log(`report: ${f}`);
  console.log(`button-rows: action rows scanned, ${found.length} finding(s)`);
}
