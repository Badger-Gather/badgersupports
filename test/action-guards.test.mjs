/* Q-2113 — the two action guards and their ratchets.
 *
 * The helpers live in src/client/fetch-timeout.js beside the Q-1427–Q-1431
 * deadline: runAction (an action reports success only when its call
 * succeeded) and createLatestWins (a slow earlier load never overwrites a
 * newer one). The unit tests pin the helpers' behaviour; the two ratchet
 * tests below scan src/client and src/shared in the manner of
 * test/fetch-deadlines.test.mjs (Q-1431) and fail on any NEW instance of
 * either fault pattern outside the recorded baselines. A baseline file
 * leaves its list in the same change that migrates it to the helper, so
 * the baselines only ever shrink. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { runAction, createLatestWins } from "../src/client/fetch-timeout.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

test("Q-2113 runAction: success path runs only when the call succeeded", async () => {
  const seen = [];
  const ok = await runAction(async () => ({ ok: true, n: 1 }), {
    onSuccess: (v) => seen.push(["success", v.n]),
    onFailure: () => seen.push(["failure"]),
  });
  assert.deepEqual(ok, { ok: true, value: { ok: true, n: 1 } });
  assert.deepEqual(seen, [["success", 1]]);

  const rejected = await runAction(async () => { throw new Error("down"); }, {
    onSuccess: () => seen.push(["success"]),
    onFailure: (e) => seen.push(["failure", e.message]),
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.message, "down");

  const refused = await runAction(async () => ({ ok: false, error: "no" }), {
    onSuccess: () => seen.push(["success"]),
    onFailure: (v) => seen.push(["failure", v.error]),
  });
  assert.equal(refused.ok, false);
  assert.deepEqual(seen, [["success", 1], ["failure", "down"], ["failure", "no"]],
    "the success path never ran for the rejected or refused calls");
});

test("Q-2113 createLatestWins: a slow earlier answer never overwrites a newer one", async () => {
  const seq = createLatestWins();
  const painted = [];
  let release;
  const slow = new Promise((r) => { release = r; });
  const first = seq.run(() => slow, (v) => painted.push(v));
  const second = seq.run(async () => "newer", (v) => painted.push(v));
  release("older");
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(r1.applied, false);
  assert.equal(r2.applied, true);
  assert.deepEqual(painted, ["newer"]);

  const token = seq.begin();
  assert.equal(seq.isCurrent(token), true);
  seq.begin();
  assert.equal(seq.isCurrent(token), false);
});

/* Pattern 1 — success-on-failure: a file that sends a mutating request and
 * carries success wording, but never routes the outcome through runAction,
 * can show its success words for a failed call. Baseline at the build
 * commit: form.js (the multi-step form submit; its migration is recorded
 * as an exception in the Q-2113 handoff) and staff.js (the staff page's
 * actions, on the sign-in-adjacent surface; exception in the handoff).
 * mood.js left this list when it migrated to runAction in this change. */
const BASELINE_SUCCESS = ["src/client/form.js", "src/client/staff.js"];

/* Pattern 2 — stale-request overwrite: a file that awaits a fetch with no
 * sequencing or abort marker in its code can paint a slow earlier answer
 * over a newer one. Baseline at the build commit: edit.js (the in-page
 * editor's own document load; its saves carry the server's version check
 * and one stale-write retry, and the load itself is recorded as an
 * exception in the Q-2113 handoff) and staff.js (the staff page's loads,
 * on the sign-in-adjacent surface; exception in the handoff).
 * bus-routes.js left this list when its ad-hoc submit counter migrated
 * to createLatestWins in this change. */
const BASELINE_SEQUENCE = ["src/client/edit.js", "src/client/staff.js"];

const SEQUENCE_MARKER = /createLatestWins|AbortController|\bsignal\b|Seq\b|\bepoch\b|\bgeneration\b/;

function scan() {
  const success = [];
  const sequence = [];
  for (const dir of ["src/client", "src/shared"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (!/\.(js|mjs)$/.test(f)) continue;
      const text = fs.readFileSync(path.join(ROOT, dir, f), "utf8");
      const rel = `${dir}/${f}`;
      if (/method:\s*"(POST|PUT|PATCH|DELETE)"/.test(text) && /success/i.test(text) && !text.includes("runAction")) success.push(rel);
      if (/await\s+fetch\s*\(/.test(text) && !SEQUENCE_MARKER.test(text)) sequence.push(rel);
    }
  }
  return { success: success.sort(), sequence: sequence.sort() };
}

test("Q-2113 ratchet: no new success report bypassing runAction", () => {
  assert.deepEqual(scan().success, [...BASELINE_SUCCESS].sort(),
    "a mutating call with success wording outside the baseline must route its outcome through runAction; a baseline file that migrates leaves the baseline in the same change");
});

test("Q-2113 ratchet: no new unsequenced load", () => {
  assert.deepEqual(scan().sequence, [...BASELINE_SEQUENCE].sort(),
    "an awaited fetch with no sequencing/abort marker outside the baseline fails this test; a baseline file that gains a guard leaves the baseline in the same change");
});
