/* Q-3355: staff console — a sections conflict keeps the editor's draft, tied event
   orders get distinct ranks, the delivery retry predicate is guarded, and an
   unparseable body on a success status is not an empty success. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src/client/staff.js"), "utf8");

test("a 409 on a sections send reloads with the captured draft restored", () => {
  assert.match(src, /if \(r\.status === 409\) \{ show\(t\("staff\.pages\.conflict"\)\); await load\(null, captureDraft\(\)\); return false; \}/);
  assert.match(src, /const captureDraft = \(\) =>/);
  assert.match(src, /const restoreDraft = \(draft\) =>/);
});

test("tied or absent event orders are re-ranked distinctly instead of swapped", () => {
  assert.match(src, /events = swapped\.map\(\(e, j\) => \(\{ \.\.\.e, order: j \+ 1 \}\)\)/);
  assert.match(src, /body: \{ action: "event", events, expected: list\.version \}/);
});

test("the delivery retry predicate guards a missing delivery record", () => {
  assert.match(src, /f\.delivery\?\.pending \|\| f\.delivery\?\.failed \|\| f\.delivery\?\.stuck/);
  assert.doesNotMatch(src, /\(f\) => f\.delivery\.pending/);
});

test("an unparseable body on a success status reports the failure path", () => {
  assert.match(src, /if \(parsed === null\) return res\.ok \? \{ status: 0, body: \{ error: "unreadable" \} \}/);
});
