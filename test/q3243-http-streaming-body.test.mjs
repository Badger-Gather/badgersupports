import { test } from "node:test";
import assert from "node:assert/strict";
import { readBody, HttpError, MAX_BODY } from "../netlify/lib/http.mjs";

test("Q-3243: an over-limit body with no Content-Length is refused while reading, without a full read", async () => {
  const chunk = new Uint8Array(16 * 1024).fill(97);
  const totalChunks = 20;
  let pulled = 0, cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { if (pulled < totalChunks) { pulled++; controller.enqueue(chunk); } else controller.close(); },
    cancel() { cancelled = true; },
  });
  const req = new Request("https://site.test/api/forms/x", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" });
  assert.equal(req.headers.get("content-length"), null);
  await assert.rejects(readBody(req), e => e instanceof HttpError && e.status === 413 && e.code === "body.too-large");
  assert.ok(cancelled, "the reader is cancelled on overflow, as readBytes does");
  assert.ok(pulled * chunk.byteLength <= MAX_BODY + chunk.byteLength, `reading stopped at the limit (pulled ${pulled} chunks), not the full ${totalChunks}`);
  assert.ok(pulled < totalChunks, "the body was not read in full");
});

test("Q-3243: an under-limit streamed body parses exactly as before", async () => {
  const body = JSON.stringify({ a: 1 });
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(body)); controller.close(); } });
  const req = new Request("https://site.test/api/forms/x", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" });
  assert.deepEqual(await readBody(req), { a: 1 });
});
