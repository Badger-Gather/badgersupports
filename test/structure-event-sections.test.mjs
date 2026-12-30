/* Q-2570 (P18-10, P18-11) — cleanHubEvent must not produce a record the
   published validator (hubEventProblems) would refuse: the cleaner's
   section-photo limits match the renderer's (2 highlights, 1 programme), and
   the supported programme.body field survives cleaning. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cleanHubEvent } from "../src/shared/structure.mjs";
import { hubEventProblems } from "../src/render/hubevents.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "content/hub-events.json"), "utf8")).events;
const openHouse = seed.find((e) => e.id === "open-house");
const ctx = {}; // no media set: photo ids are shape-checked only, as in layHubEvents' default

test("Q-2570: the cleaner refuses section photos past the validator's limits", () => {
  const photo = openHouse.photos[0];
  const hi = structuredClone(openHouse);
  hi.highlights = { ...hi.highlights, photos: [photo, photo, photo] };
  assert.throws(() => cleanHubEvent(hi, ctx), /event\.photo/, "3 highlights photos are refused, as the validator refuses them");
  const pr = structuredClone(openHouse);
  pr.programme = { ...pr.programme, photos: [photo, photo] };
  assert.throws(() => cleanHubEvent(pr, ctx), /event\.photo/, "2 programme photos are refused, as the validator refuses them");
});

test("Q-2570: programme.body is preserved and the cleaned record passes the validator", () => {
  const raw = structuredClone(openHouse);
  raw.programme = { ...raw.programme, body: ["Words the programme section renders."] };
  const cleaned = cleanHubEvent(raw, ctx);
  assert.deepEqual(cleaned.programme.body, ["Words the programme section renders."]);
  assert.deepEqual(hubEventProblems(cleaned, { places: { "sac-mhh": { published: true } } }), []);
});
