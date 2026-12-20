/* Q-1431 — the fetch-deadline ratchet: no NEW fetch() without a deadline in
   client code. The December 2026 cross-site review (pattern family F2) found
   fetches with no deadline across the estate; Public's were fixed card by
   card. This test scans src/client and src/shared for a file that calls
   fetch( while carrying no deadline usage anywhere in the file
   (AbortController, AbortSignal, deadline, timeout, signal) and fails on any
   such file that is not in the baseline below — and on a baseline file that
   stops faulting, so the baseline only ever shrinks as the fixes land. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const MARKER = /AbortController|AbortSignal|\bdeadline\b|\btimeout\b|\bsignal\b/i;

/* The files carrying the fault at 9bd7762, when this ratchet was set. Each
   leaves the list in the same change that gives its fetch a deadline:
   rights.js (Q-1395), resources.js (Q-1401), schedule.js (Q-1399),
   edit.js (Q-1411/Q-1412). The first three landed in the Public assembly of
   19 December 2026 and left the list there, that assembly being the first
   change where the ratchet and the fixes exist together; edit.js still
   carries the fault and stays listed. */
const BASELINE = ["src/client/edit.js"];

test("Q-1431: no new fetch() without a deadline in client code", () => {
  const faults = [];
  for (const dir of ["src/client", "src/shared"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (!/\.(js|mjs)$/.test(f)) continue;
      const text = fs.readFileSync(path.join(ROOT, dir, f), "utf8");
      if (/\bfetch\s*\(/.test(text) && !MARKER.test(text)) faults.push(`${dir}/${f}`);
    }
  }
  assert.deepEqual(faults.sort(), [...BASELINE].sort(),
    "an un-deadlined fetch outside the baseline fails this test; a baseline file that gains a deadline (or loses its fetch) must leave the baseline in the same change");
});
