/* The development pop-up is gone (owner ruling, 30 November 2026; accessibility audit
   finding PUB-03): it opened on every published page about 700 ms after load and moved the
   keyboard to its Close button. This test builds the site the way it is published —
   production, through a fake Connect — and holds that no page, script or stylesheet the
   build ships carries it. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, build } from "../ops/build.mjs";

const resources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"), "utf8")).resources;
const cfg = { url: "https://connect.test", keyId: "fixture", secret: "x".repeat(40), fetch: async (url, init) => ({ json: async () => ({ publicEvents: { ok: true, schema: 1, events: [], weekly: [] }, publicResourceExport: { ok: true, schema: 1, resources }, publicTeam: { ok: true, schema: "bss.team/1", people: [] }, publicWallNotes: { ok: true, schema: "bss.wall/1", notes: [] }, publicAlumniHistory: { ok: true, schema: "bss.alumni-history/1", groups: [] } }[JSON.parse(init.body).action]) }) };

const filesUnder = (dir, exts) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? filesUnder(p, exts) : (exts.includes(path.extname(e.name)) ? [p] : []);
});

test("no built page, script or stylesheet carries the development pop-up", async () => {
  const out = path.join(ROOT, "local/test-dev-dialog-removal");
  await build({ production: true, connectConfig: cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-11-03" });
  const shipped = filesUnder(out, [".html", ".js", ".css"]);
  assert.ok(shipped.length > 50, `expected the whole site, got ${shipped.length} files`);
  for (const f of shipped) {
    const s = fs.readFileSync(f, "utf8");
    assert.ok(!s.includes("dev-notice") && !s.includes("devNotice") && !s.includes("This Site Is Still in Development"), `${path.relative(out, f)} still carries the development pop-up`);
  }
});
