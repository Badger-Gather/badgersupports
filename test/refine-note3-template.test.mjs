/* REFINE-3: a sentence the page fills in (a break's return date) is editable as
   its template. The rendered words carry data-text-template naming the text
   entry; the editor binds that entry; a save that drops a {{placeholder}} is
   refused for template-bound entries only; and the stored words stay the
   template — the page computes the date, so a new date needs no new edit.
   Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { TEXT_TEMPLATE_ATTR, textTemplateTarget } from "../src/shared/edits.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const registry = JSON.parse(read("content/text.json"));
const text = resolveText(registry, {});

const context = (today = "2026-12-26") => makeContext({
  site: { name: "Badger Supports", origin: "https://public.badgersupports.org", liveOrigin: "https://public.badgersupports.org" },
  media: { items: [] }, data: {}, text, today, builtPaths: [],
});

const guideInBreak = (resume) => String(renderBlock({
  id: "b-guide", type: "guide", title: "Guide", intro: ["Intro."],
  sections: [{ anchor: "now", title: "What's coming up", insert: "schedule" }],
  now: { peer: { mode: "break", resume }, events: { mode: "feed" }, training: { mode: "feed" } },
}, context()));

test("the stored words for both filled-in sentences are templates carrying {{date}}", () => {
  const flat = JSON.stringify(registry);
  assert.ok(flat.includes("They start again on {{date}}."), "schedule.breakBack keeps its placeholder");
  assert.ok(flat.includes("Groups resume {{date}}."), "guide.break.resume keeps its placeholder");
  assert.ok(flat.includes('"edit.templateGuard"'), "the guard's own words are an editor text entry");
});

test("the guide's break sentence renders bound to its template, with the date filled in", () => {
  const out = guideInBreak("2027-02-01");
  assert.ok(out.includes(`<span ${TEXT_TEMPLATE_ATTR}="guide.break.resume">Peer support groups are on break. Groups resume Monday, February 1, 2027.</span>`), "the rendered sentence stands inside the binding");
  assert.equal(textTemplateTarget("guide.break.resume"), "text:guide.break.resume", "the binding names the template's own entry");
});

test("a new date fills the same template: no new edit, the binding unchanged", () => {
  const a = guideInBreak("2027-02-01");
  const b = guideInBreak("2027-03-05");
  assert.ok(b.includes("Groups resume Friday, March 5, 2027."), "the later date renders from the same stored words");
  assert.ok(!b.includes("February 1"), "no trace of the earlier date");
  assert.equal((b.match(/data-text-template/g) || []).length, (a.match(/data-text-template/g) || []).length, "the binding count is the same at either date");
});

test("the timetable's return sentence carries the same binding", () => {
  const src = read("src/render/blocks/schedule.mjs");
  assert.ok(src.includes('data-text-template="schedule.breakBack"'), "the break span names schedule.breakBack");
  assert.ok(src.includes('ctx.t("schedule.breakBack", { date: back })'), "the date is filled at render, never stored");
});

test("the editor binds template spans to their entries and guards their saves", () => {
  const src = read("src/client/edit.js");
  assert.ok(src.includes('document.querySelectorAll("[data-text-template]")'), "the binding pass finds the spans");
  assert.ok(src.includes("const target = `text:${n.getAttribute(\"data-text-template\")}`;"), "a span binds to its template's entry");
  assert.ok(src.includes("templateBound.add(target)"), "the bound target is remembered as template-bound");
  const guard = src.slice(src.indexOf("templateBound.has"), src.indexOf("templateBound.has") + 700);
  assert.ok(guard.includes('t("edit.templateGuard"'), "a save missing a placeholder is refused with the guard's words");
  assert.ok(!src.slice(0, src.indexOf("templateBound.has")).includes("edit.templateGuard"), "the guard stands only on the template-bound path");
});
