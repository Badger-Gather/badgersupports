/* Q-1468: the local servers (ops/dev-server.mjs and the production-notice listener in
   ops/a11y.mjs) must not fall over or leak on hostile local input: a malformed Host
   header, a path that escapes dist/ into a prefix-sharing sibling, an unbounded /api/
   body, an inherited external CONNECT_URL with no --connect, a malformed percent
   escape in the audit listener, and the gated staff client under _server/. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { ROOT } from "../ops/build.mjs";
import { insideDir, collectApiBody, MAX_API_BODY } from "../ops/dev-server.mjs";

test("insideDir accepts the directory and its children, refuses prefix-sharing siblings and escapes", () => {
  const dist = path.join(ROOT, "dist");
  assert.equal(insideDir(dist, dist), true);
  assert.equal(insideDir(dist, path.join(dist, "page.txt")), true);
  assert.equal(insideDir(dist, path.join(dist, "..", "dist-evil", "secret.txt")), false);
  assert.equal(insideDir(dist, path.join(dist, "..", "package.json")), false);
});

const fakeReq = (chunks, headers = {}) => ({ headers, [Symbol.asyncIterator]: async function* () { for (const c of chunks) yield c; } });

test("collectApiBody buffers a body under the ceiling and refuses over it, declared or streamed", async () => {
  assert.equal((await collectApiBody(fakeReq([Buffer.from("ab"), Buffer.from("cd")]), 4)).toString(), "abcd");
  await assert.rejects(() => collectApiBody(fakeReq([], { "content-length": String(MAX_API_BODY + 1) })), (e) => e.status === 413);
  await assert.rejects(() => collectApiBody(fakeReq([Buffer.alloc(3), Buffer.alloc(3)]), 4), (e) => e.status === 413);
});

const raw = (port, req) => new Promise((ok) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(req));
  let b = "";
  s.on("data", (d) => { b += d; });
  s.on("error", () => ok(b));
  s.on("close", () => ok(b));
  setTimeout(() => { s.destroy(); ok(b); }, 5000);
});

test("the dev server survives a malformed Host, refuses a prefix-sibling path and an oversized /api/ body, and ignores an inherited CONNECT_URL", { timeout: 90000 }, async () => {
  const port = 8947;
  const sibling = path.join(ROOT, "dist-q1468-test");
  fs.mkdirSync(sibling, { recursive: true });
  fs.writeFileSync(path.join(sibling, "secret.txt"), "SIBLING-SECRET");
  const child = spawn(process.execPath, ["ops/dev-server.mjs", "--no-build"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), CONNECT_URL: "https://external.example.invalid" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  try {
    for (let i = 0; i < 120 && !out.includes("http://localhost:"); i++) await new Promise((r) => setTimeout(r, 500));
    assert.match(out, /no Connect/, "with no --connect the startup line reports no Connect, not the inherited external URL");
    const traversal = await raw(port, "GET /..%2fdist-q1468-test%2fsecret.txt HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    assert.ok(!traversal.includes("SIBLING-SECRET"), "a prefix-sharing sibling file is not served");
    const big = await raw(port, "POST /api/probe HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: " + (MAX_API_BODY + 1) + "\r\nConnection: close\r\n\r\n");
    assert.match(big, /^HTTP\/1\.1 413/, "a declared /api/ body over the ceiling is refused before buffering");
    await raw(port, "GET / HTTP/1.1\r\nHost: [\r\nConnection: close\r\n\r\n");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(child.exitCode, null, "a malformed Host header does not kill the server");
    const after = await raw(port, "GET /page.txt HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    assert.match(after, /^HTTP\/1\.1 /, "the server still answers after the malformed Host");
  } finally {
    child.kill();
    fs.rmSync(sibling, { recursive: true, force: true });
  }
});

test("the a11y production-notice listener guards decoding and never serves _server/", () => {
  const src = fs.readFileSync(path.join(ROOT, "ops", "a11y.mjs"), "utf8");
  const at = src.indexOf("http.createServer((req, res)");
  assert.ok(at >= 0, "the production-notice listener exists");
  const block = src.slice(at, at + 1600);
  assert.match(block, /try \{ p = decodeURIComponent/, "malformed percent escapes are caught, not fatal to the audit");
  const refuse = block.indexOf("startsWith(\"/_server/\")");
  assert.ok(refuse >= 0, "paths under _server/ are refused");
  assert.ok(refuse < block.indexOf("createReadStream"), "the _server/ refusal comes before any file is served");
});
