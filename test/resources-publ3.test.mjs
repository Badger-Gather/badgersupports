/* PUB-L3 regression (loading-experience audit, 2 Jan 2027): on a repeat
   filter/topic press where the index and every needed group are already
   held, load() must not flash the loading line or arm the skeleton — the
   swap is instant. The cached determination must use the same
   neededGroups() the load itself fetches by, with the generation-aware
   held(), and the swap must still run (no early return). The determination
   is only sound with PUB-04's search fix in place: neededGroups() settles
   a search over every group, so "every needed group held" is never an
   under-fetched state presented as complete. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const client = fs.readFileSync(path.join(ROOT, "src/client/resources.js"), "utf8");
const loadAt = client.indexOf("const load = async () => {");
const loadSeg = client.slice(loadAt, loadAt + 14000);

test("the cached determination uses neededGroups() and the generation-aware held() (PUB-L3)", () => {
  assert.ok(loadAt >= 0, "load exists");
  assert.match(loadSeg, /const cached = !!index && neededGroups\(\)\.every\(\(g\) => held\(g\)\);/, "cached means: index held and every needed group held under the current generation");
});

test("the loading line and the skeleton are armed only on the uncached path (PUB-L3)", () => {
  assert.match(loadSeg, /if \(!cached\) count\.textContent = t\("resources\.loading"\);/, "the loading line is skipped when the state is already held");
  assert.match(loadSeg, /const skelTimer = cached \? null : setTimeout\(/, "no skeleton timer is armed when the state is already held");
  assert.ok(loadSeg.indexOf("const cached") < loadSeg.indexOf('t("resources.loading")'), "the determination is evaluated before the loading line could be set");
});

test("the swap still runs on the cached path — no early return (PUB-L3)", () => {
  const between = loadSeg.slice(loadSeg.indexOf("const cached"), loadSeg.indexOf("await present();"));
  assert.ok(!/\n\s*return;/.test(between), "nothing returns between the determination and the presentation");
  assert.match(loadSeg, /await present\(\);/, "the fetched groups are presented as on any load");
});
