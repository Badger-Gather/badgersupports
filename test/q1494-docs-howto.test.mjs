/* Q-1494 — the how-to docs must describe the code as it stands (PR #15,
   T15-3, T15-7–T15-12). Each test pins one corrected statement and the
   stale wording it replaced, so a later edit that drifts back fails. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const flat = (s) => s.replace(/\s+/g, " ");

test("T15-3: delivered application PDFs stay on this site until a rights deletion", () => {
  const doc = flat(read("docs/COMMUNICATIONS.md"));
  assert.ok(!doc.includes("until Connect takes it"), "delivery must not be described as removing the PDF");
  assert.ok(doc.includes("delivered_at"), "the doc must name the delivery stamp");
  assert.ok(doc.includes("rights deletion"), "the doc must name rights deletion as the removal route");
});

test("T15-7: the release recipe fetches linked media", () => {
  const doc = read("docs/DESIGN.md");
  const recipe = doc.split("\n").find((l) => l.includes("ops/build.mjs --production"));
  assert.ok(recipe, "the release recipe's build line exists");
  assert.ok(recipe.includes("--fetch-media"), "the release build line must carry --fetch-media, as netlify.toml's production build does");
});

test("T15-8: icon moves follow the narrowed triggers of 12 November 2026", () => {
  const doc = flat(read("docs/DESIGN.md"));
  assert.ok(!doc.includes("when its link is pointed at or pressed"), "the stale link trigger must be gone");
  assert.ok(doc.includes("over the icon itself"), "the doc must state the pointer-over-icon trigger");
  assert.ok(doc.includes("keyboard focus"), "the doc must state the keyboard-focus trigger");
});

test("T15-9: opening a form includes the database form switch", () => {
  const doc = flat(read("docs/EXTENDING.md"));
  const start = doc.indexOf("To open one:");
  assert.ok(start >= 0, "the opening procedure exists");
  const section = doc.slice(start, start + 900);
  assert.ok(section.includes("form_state"), "the procedure must name the database form_state switch");
  assert.ok(section.includes("wins over"), "the procedure must state the database switch wins over the shipped state");
});

test("T15-10: the program-requesting switch row states its effects", () => {
  const doc = read("docs/FEATURE-SWITCHES.md");
  const row = doc.split("\n").find((l) => l.startsWith("| Program requesting on/off"));
  assert.ok(row, "the program-requesting row exists");
  assert.ok(/hides/i.test(row), "the row must state that switching off hides the program's pages");
  assert.ok(/restores/i.test(row), "the row must state that switching back restores them");
});

test("T15-11: CONNECT_SESSION_STATUS is registered, owned and in date", async () => {
  const doc = read("docs/FEATURE-SWITCHES.md");
  const row = doc.split("\n").find((l) => l.includes("CONNECT_SESSION_STATUS"));
  assert.ok(row, "the register must carry a row for CONNECT_SESSION_STATUS");
  const { switchRegisterProblems } = await import("../ops/switch-register.mjs");
  assert.deepEqual(switchRegisterProblems(ROOT), [], "the register gate must report no problems");
});

test("T15-12: the UW feed load estimate counts pagination and the refresh interval", () => {
  const doc = flat(read("docs/research/EXPLORE-FEEDS-VERIFICATION-2026-11-11.md"));
  assert.ok(!doc.includes("a few requests per half hour"), "the stale load estimate must be gone");
  assert.ok(doc.includes("6 pages"), "the estimate must count the paginated read");
  assert.ok(doc.includes("36"), "the estimate must state the per-half-hour bound it derives");
});
