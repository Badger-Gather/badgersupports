/* The event status tags (src/render/event-status.mjs) stand in every event row, each shown
   only by the row's state class: .is-happening shows Happening Now, .is-past shows Ended, and
   an upcoming row shows neither. The gate is the pair of display:none rules on the tags
   themselves. On 7 December 2026 the Craft Nights cards showed both tags at once on events
   still to come: the blanket rule ".next-list span { display: inline }" outranked the gate
   (a class and an element beat a class alone), so in that list both tags always showed, at
   every moment the client marking computed. The status itself was never wrong - one shared
   eventState (src/shared/event-state.mjs) drives the render class and the client marking -
   only the gate was defeated, in one container.
 *
 * This check holds the gate: the two display:none rules and their state reveals must stand,
   and no blanket span rule (a bare span element at the end of a selector) that sets display
   may reach into a container that holds the tags unless it names the tags as exclusions. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAGS = ["ongoing-tag", "ended-tag", "cancelled-tag"];
/* The containers the tags stand in as bare spans (src/render/blocks: schedule rows, the
   program and directions next lists, event cards, the visit card, the day cards). */
const TAG_CONTAINERS = ["next-list", "ev-sign", "evcard-row", "visit-actions", "feature-actions", "ev-time"];

/* Every style rule in a stylesheet, as { sel, body }, walking into @media blocks. */
function rules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const walk = (text) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open === -1) break;
      const sel = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === "{") depth++; else if (text[j] === "}") depth--; j++; }
      const body = text.slice(open + 1, j - 1);
      if (body.includes("{")) walk(body);
      else if (sel && !sel.startsWith("@")) out.push({ sel, body });
      i = j;
    }
  };
  walk(clean);
  return out;
}

const sheets = [];
const collect = (dir) => {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) collect(p);
    else if (name.endsWith(".css")) sheets.push({ file: path.relative(ROOT, p), rules: rules(fs.readFileSync(p, "utf8")) });
  }
};
collect(path.join(ROOT, "src", "styles"));
const all = sheets.flatMap((s) => s.rules.map((r) => ({ ...r, file: s.file })));
const setsDisplay = (body) => /(?:^|;)\s*display\s*:/.test(body);
const selectorsOf = (sel) => sel.split(",").map((x) => x.trim()).filter(Boolean);

test("the status gate stands: both tags hidden until a state class shows one", () => {
  for (const tag of ["ongoing-tag", "ended-tag"]) {
    const gate = all.find((r) => selectorsOf(r.sel).includes(`.${tag}`) && /display\s*:\s*none/.test(r.body));
    assert.ok(gate, `.${tag} keeps its own display: none rule (${gate?.file || "missing"})`);
  }
  assert.ok(all.some((r) => selectorsOf(r.sel).some((s) => s.includes(".is-happening") && s.includes(".ongoing-tag")) && setsDisplay(r.body)),
    "a state rule shows Happening Now on a happening row");
  assert.ok(all.some((r) => selectorsOf(r.sel).some((s) => s.includes(".is-past") && s.includes(".ended-tag")) && setsDisplay(r.body)),
    "a state rule shows Ended on a past row");
  /* The cancelled tag has no CSS gate: it is revealed at render, standing only on a
     cancelled row (src/render/event-status.mjs), and carries its own style rule. */
  const statusSrc = fs.readFileSync(path.join(ROOT, "src", "render", "event-status.mjs"), "utf8");
  const condAt = statusSrc.indexOf('row?.cancelled || row?.status === "cancelled"');
  /* Q-1187: the tag's class attribute opens with cancelled-tag and continues with the
     pill interpolation (${pill ? " cl-pill" : ""}); the probe names that opening, so it
     still pins the class list's first entry and the render order behind the condition. */
  const tagAt = statusSrc.indexOf('class="cancelled-tag${');
  assert.ok(condAt > -1 && tagAt > condAt, "the cancelled tag renders only when the row is cancelled");
  assert.ok(all.some((r) => selectorsOf(r.sel).includes(".cancelled-tag")), "the stylesheet carries the cancelled tag's own rule");
});

test("no blanket span rule reaches the status tags in a container that holds them", () => {
  const problems = [];
  for (const r of all) {
    if (!setsDisplay(r.body)) continue;
    for (const sel of selectorsOf(r.sel)) {
      if (!/(?:^|\s|>)span(?::not\([^)]*\))*$/.test(sel)) continue; // a bare span element is a blanket rule, with or without :not(...) exclusions after it
      const containers = TAG_CONTAINERS.filter((c) => sel.includes(`.${c}`));
      if (!containers.length) continue;
      const missing = TAGS.filter((t) => !sel.includes(`:not(.${t})`));
      if (missing.length) problems.push(`${r.file}: "${sel}" sets display on every span in ${containers.join(", ")} without excluding ${missing.join(", ")}`);
    }
  }
  assert.deepEqual(problems, []);
});
