/* Q-2541 (P18-4) — a program block's `variant` edit that the block cannot
   render (its renderer reads the variant's fields unguarded) is refused by
   applyEdits, with the block left unchanged; a variant the block can render
   still applies. */

import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits } from "../src/shared/edits.mjs";

const pageWith = (block) => [{ id: "pg-x", path: "/x/", blocks: [block] }];
const target = "page:pg-x:b-prog/variant";

test("Q-2541: topics -> gallery on a photo-less block is refused and changes nothing", () => {
  const block = { id: "b-prog", type: "program", variant: "topics", program: "peer", title: "Workshops", topics: [{ term: "Stress" }] };
  const pages = pageWith(block);
  const out = applyEdits({ [target]: "gallery" }, { site: {}, pages, text: {} });
  assert.deepEqual(out.applied, []);
  assert.ok(out.problems.some((p) => p.startsWith(target) && /needs photos/.test(p)), JSON.stringify(out.problems));
  assert.equal(block.variant, "topics", "the block keeps its floor variant");
});

test("Q-2541: topics -> gallery on a block with photos applies", () => {
  const block = { id: "b-prog", type: "program", variant: "topics", program: "peer", title: "Workshops", topics: [{ term: "Stress" }], photos: ["m-abc"] };
  const pages = pageWith(block);
  const out = applyEdits({ [target]: "gallery" }, { site: {}, pages, text: {} });
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.applied, [target]);
  assert.equal(block.variant, "gallery");
});
