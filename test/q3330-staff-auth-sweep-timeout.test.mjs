/* Q-3330: the staff auth sweep's fetch carried no deadline and awaited res.json() to
   body completion unbounded, so one hanging route stalled the whole sweep forever.
   Each request is now bounded through body completion. Proof: a local server that
   answers headers and then never ends its body; the sweep must finish, bounded,
   reporting the routes as not-refused rather than hanging. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Q-3330: a never-ending body does not stall the sweep", async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.write('{"ok":false,');
    // The body is never ended.
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(ROOT, "ops/staff-auth-sweep.mjs"), base], {
      env: { ...process.env, STAFF_SWEEP_TIMEOUT_MS: "300" },
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const code = await new Promise((resolve, reject) => {
      const killer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("the sweep did not finish within 60s — the bound does not fire")); }, 60_000);
      child.on("close", (c) => { clearTimeout(killer); resolve(c); });
    });
    const elapsed = Date.now() - started;
    assert.equal(code, 1, "routes whose bodies never complete are reported as not refused, and the sweep exits");
    assert.ok(elapsed < 60_000, `the sweep finished in ${elapsed}ms`);
    assert.match(out, /did not refuse/, "the failure is reported, not hidden");
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});
