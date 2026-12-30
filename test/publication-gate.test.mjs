/* Publication gate (permanent directive, 28 Dec 2026): synthetic negative
 * tests. A clean assembled tree passes; each deliberately planted prohibited
 * item — all synthetic, no real credentials or records — must be caught by
 * its own named control and block. A clean build alone is not evidence. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publicationGateProblems, deploymentConfigProblems } from "../ops/publication-gate.mjs";

const HASH = "0123456789";
function makeTree(t, files, toml = '[build]\n  publish = "dist"\n  functions = "netlify/functions"\n') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pubgate-"));
  const dist = path.join(root, "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(root, "netlify.toml"), toml);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dist, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, dist };
}
const CLEAN = {
  "index.html": "<!doctype html><html><head><title>Synthetic</title></head><body><p>Hello.</p></body></html>",
  "robots.txt": "User-agent: *\nAllow: /\n",
  [`assets/js/${HASH}/app.js`]: "export const x = 1;\nconsole.log(x);\n",
  [`assets/css/site.${HASH}.css`]: "body { margin: 0; }\n",
};
const has = (problems, prefix, part) => problems.some((p) => p.startsWith(prefix) && (!part || p.includes(part)));

test("a clean assembled tree passes the publication gate", async (t) => {
  const { root, dist } = makeTree(t, CLEAN);
  assert.deepEqual(await publicationGateProblems(dist, { root }), []);
});

test("a missing artifact blocks — the gate fails closed", async (t) => {
  const { root } = makeTree(t, CLEAN);
  const problems = await publicationGateProblems(path.join(root, "no-such-dir"), { root });
  assert.ok(has(problems, "allowlist:"), JSON.stringify(problems));
});

test("an unexpected file is caught by the allowlist", async (t) => {
  const { root, dist } = makeTree(t, { ...CLEAN, "surprise.bin": "x" });
  assert.ok(has(await publicationGateProblems(dist, { root }), "allowlist:", "surprise.bin"));
});

test("internal artifacts are caught: repository documents, env files, test files", async (t) => {
  for (const [rel, part] of [["AGENTS.md", "AGENTS.md"], [".env.local", ".env.local"], ["notes.test.mjs", "notes.test.mjs"], ["docs/guide.txt", "docs/guide.txt"]]) {
    const { root, dist } = makeTree(t, { ...CLEAN, [rel]: "synthetic" });
    const problems = await publicationGateProblems(dist, { root });
    assert.ok(has(problems, "internal:", part), `${rel}: ${JSON.stringify(problems)}`);
  }
});

test("suspected credentials are caught and block pending verification", async (t) => {
  /* The credential-shaped strings are assembled at runtime: the repository's
   * own personal-data scan reads this file, and a scanner fixture must not
   * itself read as a credential in the source. The gate sees the joined
   * strings in the planted artifact, exactly as it would a real one. */
  const key = ["-----BEGIN " + "PRIVATE KEY-----", "synthetic-not-a-real-key", "-----END " + "PRIVATE KEY-----"].join("\n");
  const { root, dist } = makeTree(t, { ...CLEAN, "index.html": CLEAN["index.html"] + key });
  assert.ok(has(await publicationGateProblems(dist, { root }), "credentials:", "private key"));
  const url = makeTree(t, { ...CLEAN, "robots.txt": "postgres" + "://synthetic:synthetic-password" + "@example.com/db\n" });
  assert.ok(has(await publicationGateProblems(url.dist, { root: url.root }), "credentials:", "database URL"));
});

test("customer documents are caught", async (t) => {
  const { root, dist } = makeTree(t, { ...CLEAN, "media/roster.csv": "name,email\nSynthetic Person,synthetic@example.com\n" });
  assert.ok(has(await publicationGateProblems(dist, { root }), "customer-documents:", "roster.csv"));
});

test("development material is caught: fixture paths and local endpoints", async (t) => {
  const a = makeTree(t, { ...CLEAN, "fixtures/thing.json": "{}" });
  assert.ok(has(await publicationGateProblems(a.dist, { root: a.root }), "development:", "fixtures/thing.json"));
  const b = makeTree(t, { ...CLEAN, [`assets/js/${HASH}/app.js`]: "fetch('http://localhost:9999/api');\n" });
  assert.ok(has(await publicationGateProblems(b.dist, { root: b.root }), "development:", "local endpoint"));
});

test("source maps are caught, as files and as references", async (t) => {
  const a = makeTree(t, { ...CLEAN, [`assets/js/${HASH}/app.js.map`]: "{}" });
  assert.ok(has(await publicationGateProblems(a.dist, { root: a.root }), "source:", "app.js.map"));
  const b = makeTree(t, { ...CLEAN, [`assets/js/${HASH}/app.js`]: "console.log(1);\n//# sourceMappingURL=app.js.map\n" });
  assert.ok(has(await publicationGateProblems(b.dist, { root: b.root }), "source:", "source map"));
});

test("deployment configuration is enforced: publish directory and exposed paths", async (t) => {
  const bad = makeTree(t, CLEAN, '[build]\n  publish = "."\n  functions = "netlify/functions"\n');
  assert.ok(has(await publicationGateProblems(bad.dist, { root: bad.root }), "deployment:", "publish directory"));
  const redir = makeTree(t, { ...CLEAN, "_redirects": "/secret /.env 200\n" });
  assert.ok(has(await publicationGateProblems(redir.dist, { root: redir.root }), "deployment:", "_redirects"));
  assert.deepEqual(deploymentConfigProblems(bad.root, [], () => null).length > 0, true);
});

test("precision: public assets whose names merely mention records or work are not flagged", async (t) => {
  const { root, dist } = makeTree(t, {
    ...CLEAN,
    "media/m-involved-tabling-signup.abc123-640.webp": "synthetic-image-bytes",
    [`assets/js/${HASH}/workshops.js`]: "console.log(2);\n",
  });
  const problems = await publicationGateProblems(dist, { root });
  assert.deepEqual(problems.filter((p) => p.startsWith("customer-documents:") || p.startsWith("internal:")), [], JSON.stringify(problems));
});

test("an empty artifact blocks, and a records-shaped data file is caught by its own pattern", async (t) => {
  const empty = makeTree(t, {});
  assert.ok(has(await publicationGateProblems(empty.dist, { root: empty.root }), "allowlist:", "empty"));
  const data = makeTree(t, { ...CLEAN, "roster.json": "[]" });
  assert.ok(has(await publicationGateProblems(data.dist, { root: data.root }), "customer-documents:", "roster.json"));
});

test("an unreadable deployment configuration blocks", async (t) => {
  const { root, dist } = makeTree(t, CLEAN);
  fs.rmSync(path.join(root, "netlify.toml"));
  assert.ok(has(await publicationGateProblems(dist, { root }), "deployment:", "cannot be read"));
});
