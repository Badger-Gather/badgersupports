/* Q-1492 (CodeRabbit PR #15 T15-2, T15-13–T15-16 + PR #16 T16-3): the docs stale-status
   and records batch. The faults were stale written records, so the permanent check is
   textual: the named stale claims must not come back, and a docs link that names a file
   living in docs/archive/ must carry the archive/ prefix (the T15-16 broken-link class). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("docs-records: ARCHITECTURE.md does not claim nothing runs deployed (T15-2)", () => {
  assert.ok(!read("docs/ARCHITECTURE.md").includes("Nothing here runs deployed"));
});

test("docs-records: ARCHITECTURE.md gives the settings route's wording the switch permission the route checks (P19-35)", () => {
  const arch = read("docs/ARCHITECTURE.md");
  assert.ok(!arch.includes("wording needs `site.edit`"), "the settings route checks forms.switch:<key> for wording, not site.edit");
  assert.ok(arch.includes("the Google\nForm link and wording need `forms.switch:<key>`"));
});

test("docs-records: COMMUNICATIONS.md requires publicNotify before the sender is enabled (P19-36)", () => {
  const comms = read("docs/COMMUNICATIONS.md");
  assert.ok(comms.includes("Connect ships `publicReceipt` and\n  `publicNotify`; set"), "the switch-on order names publicNotify before RECEIPT_SENDER is set");
  assert.ok(comms.includes("Connect ships `publicReceipt` and `publicNotify`;"), "the remaining-work list names both send actions");
  assert.ok(comms.includes("so Connect's `publicNotify` must exist before the sender\n  is set"), "the sender rule states the requirement, not only the order");
});

test("docs-records: the Explore feeds verification describes partial feed failures separately (P19-37)", () => {
  const doc = read("docs/research/EXPLORE-FEEDS-VERIFICATION-2026-11-11.md");
  assert.ok(doc.includes("**One feed fails (a partial failure).**"), "a single feed's failure has its own description");
  assert.ok(doc.includes("**Both feeds fail.**"), "the both-feeds failure the last good list answers is described separately");
  assert.ok(!doc.includes("a failed read answers with the last good list"), "the old wording that folded every failure into the last-good answer is gone");
});

test("docs-records: ROUTES.md does not claim staff sign-in does not exist (T15-13)", () => {
  assert.ok(!read("docs/research/ROUTES.md").includes("Refuses everyone until Connect sign-in exists"));
});

test("docs-records: SWITCH.md states the published build's analytics decision (P19-38)", () => {
  const doc = read("docs/SWITCH.md");
  assert.ok(!doc.includes("Google Analytics stops counting www"), "the stale claim that analytics stops at the switch is gone");
  assert.ok(doc.includes("the production build carries the owner's verified property id and measures"), "the switch record states the production build measures");
  assert.ok(doc.includes("prototype and preview builds are given no id and send nothing"), "the switch record keeps the prototype/preview distinction");
});

test("docs-records: SWITCH.md privacy step does not point at the superseded draft as its source (T15-14)", () => {
  assert.ok(!read("docs/SWITCH.md").includes("A draft of what the site does now is"));
});

test("docs-records: SWITCH.md undo does not claim the production forms are closed (T15-15)", () => {
  assert.ok(!read("docs/SWITCH.md").includes("the production forms are closed"));
});

test("docs-records: README.md does not send operators to WORK.md as the queue of record (T16-3)", () => {
  const readme = read("README.md");
  assert.ok(!/\| `WORK\.md` \| Where the work stands/.test(readme));
  assert.ok(!/open items in\s+\[WORK\.md\]/.test(readme));
  assert.ok(!/\[WORK\.md\]\(WORK\.md\) — where the work stands/.test(readme));
});

test("docs-records: ACTIVE-RULES.md migration numbers match the migrations directory (Q-3253)", () => {
  const rules = read("docs/ACTIVE-RULES.md");
  const m = rules.match(/the highest in this repo is (\d+) \(`(\d+_[^`]+)`\); the next migration takes (\d+)/);
  assert.ok(m, "the publish-safety row names the highest and next migration numbers");
  const dirs = fs.readdirSync(path.join(ROOT, "netlify", "database", "migrations")).sort();
  const highest = dirs[dirs.length - 1];
  assert.equal(m[1], highest.slice(0, 3), "the row's highest number matches the migrations directory");
  assert.equal(m[2], highest, "the row's highest migration name matches the migrations directory");
  assert.equal(Number(m[3]), Number(highest.slice(0, 3)) + 1, "the row's next number is highest plus one");
});

test("docs-records: docs links naming a file that lives in docs/archive/ carry the archive/ prefix (T15-16)", () => {
  const archive = new Set(fs.readdirSync(path.join(ROOT, "docs", "archive")));
  const problems = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) {
        const text = fs.readFileSync(p, "utf8");
        for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
          const tgt = m[1].split("#")[0];
          if (!tgt || tgt.includes("/") || tgt.startsWith("http")) continue;
          if (!fs.existsSync(path.join(path.dirname(p), tgt)) && archive.has(tgt))
            problems.push(`${path.relative(ROOT, p)}: (${tgt}) names a file in docs/archive/ without the archive/ prefix`);
        }
      }
    }
  };
  walk(path.join(ROOT, "docs"));
  assert.deepEqual(problems, []);
});
