/* Q-3301: the bus-routes client's four stale-state behaviours. The client runs
 * only in a page, so — as with the Q-1396/Q-2538 cases in transit-live.test.mjs —
 * each behaviour is pinned on the source that carries it. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../src/client/bus-routes.js", import.meta.url), "utf8");
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));

test("Q-3301 (1): markStale restores the scheduled time, not only the live flag", () => {
  const fn = slice("function markStale", "function retryButton");
  assert.match(fn, /if \(d\.scheduled\) d\.time = d\.scheduled;/, "the stale predicted time is replaced by the departure's scheduled time");
  assert.match(fn, /d\.delaySec = null;/, "the delay that belonged to the prediction leaves with it");
});

test("Q-3301 (2): a failed address refresh marks the held answer stale before re-rendering", () => {
  const fn = slice("async function loadAddressDeps", "form.addEventListener");
  assert.match(fn, /markStale\(addrState\.body\); renderAddressResults\(\);/, "the address rows go back to Scheduled like the panels and the route view");
});

test("Q-3301 (3): a held scheduled departure whose time has passed expires from the groups", () => {
  const fn = slice("function groupsFor", "/* Every departures read");
  assert.match(fn, /if \(!d\.live && !d\.cancelled && Date\.parse\(d\.time\) < Date\.now\(\) - 60_000\) continue;/, "a non-live, non-cancelled departure a minute past its time is dropped from the held answer");
});

test("Q-3301 (4): a new submission invalidates the held address state before any wait", () => {
  const submit = slice('form.addEventListener("submit"', "/* — start, and keep the times honest — */");
  const cleared = submit.indexOf("addrState = null;");
  assert.ok(cleared >= 0, "the submission clears addrState");
  assert.ok(cleared < submit.indexOf("await geocode"), "the clear happens before the first lookup, not when the new answer lands");
  assert.ok(cleared < submit.indexOf("addrState = { outcomes, near, body };"), "and before the new state is stored");
});
