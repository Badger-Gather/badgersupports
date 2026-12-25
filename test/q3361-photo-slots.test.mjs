/* Q-3361: photoSlots collects a room's arrivePhoto with its other images. */
import test from "node:test";
import assert from "node:assert/strict";
import { photoSlots } from "../src/render/media.mjs";
test("arrivePhoto is collected alongside photo, media and photos", () => {
  const slots = photoSlots({ place: { photo: "m-a", arrivePhoto: "m-b", photos: ["m-c"], media: "m-d" } });
  assert.deepEqual(slots.map((s) => s.at), ["place.photo", "place.arrivePhoto", "place.photos[0]", "place.media"]);
  assert.deepEqual(slots.map((s) => s.ref), ["m-a", "m-b", "m-c", "m-d"]);
});
test("existing keys are collected exactly as before", () => {
  const slots = photoSlots({ photos: ["m-a"], steps: [{ photo: "m-b" }, { photo: null }] });
  assert.deepEqual(slots.map((s) => s.at), ["photos[0]", "steps[0].photo"]);
});
