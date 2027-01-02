/* INF-08 coverage regressions (adversarial review): the byte budgets must cover
   the files this programme created — search-index-slim.json and the Resources
   group chunks — plus vendor, and must scope media out explicitly rather than
   silently. Fixture trees are planted breaches against the real register:
   each new ceiling is shown to fire, and media is shown not to fire. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { payloadBudgetProblems } from "../ops/payload-budgets.mjs";

const pad = (n) => Buffer.alloc(n, 120);

/* A minimal tree that satisfies every register entry. */
function fixture() {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "payload-budgets-"));
  const put = (rel, bytes = 64) => {
    const p = path.join(dist, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, pad(bytes));
  };
  put("index.html"); put("404.html"); put("search/index.html"); put("resources/index.html");
  put("join/x/index.html"); put("forms/x/index.html"); put("about/index.html");
  put("initiatives/ribbons/index.html"); put("explore/bus-routes/index.html"); put("initiatives/dogs-on-call/index.html");
  put("assets/css/core.css"); put("assets/js/site.js"); put("assets/vendor/lib.js");
  put("search-index.json"); put("search-index-slim.json");
  put("resources/resources-data.json"); put("resources/resources-data/health-data.json");
  return dist;
}

test("a tree within every ceiling passes, slim index and chunks included", () => {
  assert.deepEqual(payloadBudgetProblems(fixture()), []);
});

test("planted breach: an over-ceiling slim search index is a finding", () => {
  const dist = fixture();
  fs.writeFileSync(path.join(dist, "search-index-slim.json"), pad(40001));
  const problems = payloadBudgetProblems(dist);
  assert.ok(problems.some((p) => p.includes("data-search-index-slim")), `the slim index breach is named (got: ${problems.join("; ")})`);
});

test("planted breach: growth inside a resources chunk is a finding against the group", () => {
  const dist = fixture();
  fs.writeFileSync(path.join(dist, "resources/resources-data/health-data.json"), pad(543001));
  const problems = payloadBudgetProblems(dist);
  assert.ok(problems.some((p) => p.includes("data-resources-total")), `the chunk breach is named against the group (got: ${problems.join("; ")})`);
});

test("planted breach: vendor growth is a finding", () => {
  const dist = fixture();
  fs.writeFileSync(path.join(dist, "assets/vendor/lib.js"), pad(190001));
  const problems = payloadBudgetProblems(dist);
  assert.ok(problems.some((p) => p.includes("vendor-total")), `the vendor breach is named (got: ${problems.join("; ")})`);
});

test("media is scoped out explicitly: a large media tree is not a finding", () => {
  const dist = fixture();
  const p = path.join(dist, "media/photo.avif");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, pad(5000000));
  assert.deepEqual(payloadBudgetProblems(dist), [], "media bytes are the register's stated scope-out, not a silent gap");
});
