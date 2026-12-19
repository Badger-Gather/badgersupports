/* Q-1496 (PR #16, T16-4 + T16-5): the Leaflet licence must sit beside the vendor
   files it covers, and the seven compliance rules ADR 0006 names must be listed
   somewhere in this repository — before this card, assets/vendor/ held only
   leaflet.js and leaflet.css with no licence text, and the rules lived only in
   an audit file outside the repo. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("the Leaflet licence sits beside the vendor files, complete", () => {
  const licence = read("assets/vendor/LICENSE");
  assert.match(licence, /BSD 2-Clause License/);
  assert.match(licence, /Copyright \(c\) 2010-2023, Volodymyr Agafonkin/);
  assert.match(licence, /Copyright \(c\) 2010-2011, CloudMade/);
  assert.match(licence, /1\. Redistributions of source code must retain the above copyright notice, this\s+list of conditions and the following disclaimer\./);
  assert.match(licence, /2\. Redistributions in binary form must reproduce the above copyright notice,\s+this list of conditions and the following disclaimer in the documentation\s+and\/or other materials provided with the distribution\./);
  assert.match(licence, /THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"/);
  assert.match(licence, /IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE/);
  /* The licence covers the vendored Leaflet build actually shipped here. */
  assert.match(read("assets/vendor/leaflet.js").slice(0, 200), /Leaflet 1\.9\.4/);
});

test("the seven compliance rules ADR 0006 names are listed in the repository", () => {
  const adr6 = read("doc/adr/0006-build-records-name-rules-touched.md");
  assert.match(adr6, /seven\s+compliance rules/);
  const list = read("doc/adr/0007-compliance-rules-listed-in-repo.md");
  assert.match(list, /0006/);
  const rules = [
    /third-party CDNs; self-host/,
    /session replay or keystroke capture; mask inputs; explicit consent for\s+analytics/,
    /Validate and sanitise every form input on the server/,
    /Sign-up collects date of birth; block under-13s server-side/,
    /Marketing email carries a postal address and a one-click unsubscribe, and\s+sends a List-Unsubscribe header/,
    /Checkout shows the auto-renewal terms beside the pay button and records\s+consent/,
    /Upload forms carry a rights confirmation, a report-infringement link, and\s+a takedown workflow/,
  ];
  rules.forEach((re, i) => {
    assert.match(list, new RegExp(`^${i + 1}\\. `, "m"), `rule ${i + 1} is numbered in the list`);
    assert.match(list, re, `rule ${i + 1} is stated in full`);
  });
});
