/* The Programming Feedback craft_activity generation (ops/craft-options.mjs), pinned with a
 * fixture events list in the shape ops/connect-feed.mjs maps Connect's list into:
 * choices come from the craft program only, newest first, one per activity, the series
 * prefix off the label, and an empty craft list keeps the definition's committed options
 * (the last good list). "Other" is the question's allowOther, added at render, so it is
 * never a generated choice and always sits last. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { craftActivityOptions, craftLabel, withCraftActivityOptions } from "../ops/craft-options.mjs";

const FIXTURE_EVENTS = {
  dated: [
    { id: "connect-1", program: "craft", title: "Craft night: bracelet making", date: "2026-09-02" },
    { id: "connect-2", program: "craft", title: "Craft night: pumpkin painting", date: "2026-10-20" },
    { id: "connect-3", program: "craft", title: "Craft night: bracelet making", date: "2026-11-04" },
    { id: "connect-4", program: "workshops", title: "Stress management and self-care", date: "2026-11-10" },
    { id: "connect-5", program: "craft", title: "Craft night: learn to crochet", date: "2026-08-25", endDate: "2026-08-26" },
    { id: "connect-6", program: "peer", title: "Peer support group", date: "2026-11-12" },
  ],
};
const FALLBACK = [
  { id: "crochet", label: "Learn to crochet" },
  { id: "bracelets_f26", label: "Bracelet making, fall 2026" },
];

test("choices are the craft nights, newest first, one per activity", () => {
  assert.deepEqual(craftActivityOptions(FIXTURE_EVENTS, FALLBACK), [
    { id: "bracelet_making", label: "Bracelet making" },
    { id: "pumpkin_painting", label: "Pumpkin painting" },
    { id: "learn_to_crochet", label: "Learn to crochet" },
  ]);
});

test("no craft nights keeps the last good list, untouched", () => {
  assert.equal(craftActivityOptions({ dated: [] }, FALLBACK), FALLBACK);
  assert.equal(craftActivityOptions({ dated: [{ program: "peer", title: "Group", date: "2026-11-01" }] }, FALLBACK), FALLBACK);
  assert.equal(craftActivityOptions(null, FALLBACK), FALLBACK);
});

test("labels drop the series prefix and keep the activity's own words", () => {
  assert.equal(craftLabel("Craft night: make a bracelet"), "Make a bracelet");
  assert.equal(craftLabel("Vision boards"), "Vision boards");
});

test("the definition gains the generated choices; Other stays the render's last addition", () => {
  const def = JSON.parse(fs.readFileSync(new URL("../content/forms/programming-feedback.json", import.meta.url), "utf8"));
  const out = withCraftActivityOptions(def, FIXTURE_EVENTS);
  const q = out.sections.find((s) => s.id === "craft").questions.find((x) => x.id === "craft_activity");
  assert.deepEqual(q.options.map((o) => o.id), ["bracelet_making", "pumpkin_painting", "learn_to_crochet"]);
  assert.equal(q.allowOther, true, "allowOther is kept, so Other renders last");
  assert.ok(!q.options.some((o) => o.id === "other"), "Other is never a generated choice");
  const untouched = withCraftActivityOptions(def, { dated: [] });
  assert.equal(untouched, def, "an empty list leaves the definition itself alone");
});
