/* Q-3362: the gallery list item in program.mjs rendered timeNotice(ctx, r) AND
   eventTags(ctx, r), and eventTags itself ends with the notice — an unconfirmed-time
   event showed the .time-unconfirmed span twice in one item. The notice must render
   once per event, through eventTags alone. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";
import { eventTags } from "../src/render/event-status.mjs";

const ctx = { t: (k) => k };
const unconfirmed = { startsAt: "not-a-date", end: null };

test("eventTags renders the unconfirmed-time notice exactly once (Q-3362)", () => {
  const out = String(eventTags(ctx, unconfirmed));
  assert.equal((out.match(/time-unconfirmed/g) || []).length, 1);
});

test("the program gallery item does not add a second notice beside eventTags (Q-3362)", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/render/blocks/program.mjs"), "utf8");
  assert.ok(!/timeNotice\(ctx, r\)\}\$\{eventTags/.test(src), "program.mjs must not pair timeNotice with eventTags");
  assert.ok(!src.includes("timeNotice"), "the now-unused timeNotice import/call is gone from program.mjs");
  assert.ok(src.includes("eventTags(ctx, r)"), "eventTags (the notice's one home) is still rendered");
});
