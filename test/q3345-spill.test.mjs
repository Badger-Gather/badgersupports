import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
const read = (name) => JSON.parse(fs.readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const text = resolveText(read("text"));
const ctx = () => makeContext({ site: {}, text, data: {}, today: "2026-12-07", now: Date.parse("2026-12-07T17:00:00Z"), builtPaths: [] });
test("Q-3345: a note with no noteLabel still renders a label", () => {
  const out = String(BLOCKS.spill.render({ id: "b-x", type: "spill", title: "Badger SPILL", body: ["Words."], note: "Call 988.", primary: { href: "https://badgerspill.org/", label: "Submit a SPILL" } }, ctx()));
  assert.match(out, /<span class="spill-note-label">Crisis help<\/span>/);
});
test("Q-3345: a set noteLabel renders unchanged", () => {
  const out = String(BLOCKS.spill.render({ id: "b-x", type: "spill", title: "Badger SPILL", body: ["Words."], note: "Call 988.", noteLabel: "More help", primary: { href: "https://badgerspill.org/", label: "Submit a SPILL" } }, ctx()));
  assert.match(out, /<span class="spill-note-label">More help<\/span>/);
});
