import test from "node:test";
import assert from "node:assert/strict";
import { workshopProblems } from "../src/render/blocks/workshops.mjs";
const net = (id, area) => ({ id, title: "T", tab: "T", activity: { kind: "network", areas: [{ id: area, label: "A", text: "x" }, { id: "a-two", label: "B", text: "y" }] } });
test("Q-3339: nested generated element ids are checked for collisions", () => {
  // w-one's network panel id is w-one-a-x; a second workshop with that article id collides
  const probs = workshopProblems({ id: "b", items: [net("w-one", "a-x"), net("w-one-a-x", "a-y")] });
  assert.ok(probs.some((x) => /generated id w-one-a-x collides/.test(x)), JSON.stringify(probs));
  assert.deepEqual(workshopProblems({ id: "b", items: [net("w-one", "a-x"), net("w-two", "a-x")] }), []);
});
