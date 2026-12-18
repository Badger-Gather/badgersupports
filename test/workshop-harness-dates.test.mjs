import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Q-1463: the workshop harness must never again carry fixed option dates.
   fillWorkshop once hard-coded 2026-11-02/03/04, which the workshop form's
   14-day-ahead rule (minAheadDays, judged in Chicago time at submit time)
   refused for ever after November 2026. The dates are now computed at run
   time by workshopOptionDate; this source scan keeps any fixed datetime
   literal for option_1/2/3 from coming back. */
const harness = fs.readFileSync(new URL("../ops/interact-harness.mjs", import.meta.url), "utf8");
const start = harness.indexOf("export async function fillWorkshop");
assert.notEqual(start, -1, "fillWorkshop not found in ops/interact-harness.mjs");
const fillWorkshop = harness.slice(start, harness.indexOf("\n}\n", start));

test("Q-1463: fillWorkshop carries no fixed datetime literal for the workshop options", () => {
  assert.equal(/20\d\d-\d\d-\d\dT\d\d:\d\d/.test(fillWorkshop), false,
    "fillWorkshop must compute its option dates at run time, not hard-code them");
});

test("Q-1463: the three workshop options are computed 21/22/23 days ahead at run time", () => {
  for (const [id, days] of [["option_1", 21], ["option_2", 22], ["option_3", 23]]) {
    assert.ok(fillWorkshop.includes(`["${id}", workshopOptionDate(${days})]`),
      `${id} must be filled with workshopOptionDate(${days})`);
  }
  assert.ok(/const workshopOptionDate = \(days\) => `\$\{addDays\(chicagoDate\(\), days\)\}T18:00`;/.test(harness),
    "workshopOptionDate must derive from chicagoDate() + addDays, at 18:00");
});
