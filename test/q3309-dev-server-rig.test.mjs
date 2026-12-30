/* Q-3309: two local-rig defects in ops/dev-server.mjs.
   (1) useLocalConnect must install the fixture's demo keys outright: a credential
       inherited from the caller's environment belongs to another service and must
       never be used against the local rig.
   (2) collectApiBody must refuse an over-ceiling streamed body without destroying
       the request stream, so the caller's 413 can be written on a live socket:
       the stream is drained to its end and the error is thrown after the iteration,
       never from inside it. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useLocalConnect, collectApiBody } from "../ops/dev-server.mjs";

const KEYS = ["PUBLIC_SITE_SERVICE_KEY_ID", "PUBLIC_SITE_SERVICE_SECRET", "PUBLIC_SSO_SECRET"];

test("Q-3309 (1): useLocalConnect replaces inherited credentials with the fixture's demo keys", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "q3309-fixture-"));
  const fixture = path.join(dir, "demo-account.json");
  const demo = { PUBLIC_SITE_SERVICE_KEY_ID: "demo-key-id", PUBLIC_SITE_SERVICE_SECRET: "demo-secret", PUBLIC_SSO_SECRET: "demo-sso" };
  fs.writeFileSync(fixture, JSON.stringify(demo));
  const saved = {};
  for (const k of [...KEYS, "CONNECT_URL", "CONNECT_FIXTURE"]) saved[k] = process.env[k];
  try {
    for (const k of KEYS) process.env[k] = "inherited-from-another-service";
    process.env.CONNECT_URL = "https://inherited.example.invalid";
    process.env.CONNECT_FIXTURE = fixture;
    useLocalConnect("http://127.0.0.1:8903");
    assert.equal(process.env.CONNECT_URL, "http://127.0.0.1:8903", "CONNECT_URL names the local rig");
    for (const k of KEYS) assert.equal(process.env[k], demo[k], `${k} is the fixture's demo value, not the inherited one`);
    assert.throws(() => useLocalConnect("https://external.example.invalid"), /local rig only/, "a non-local origin is still refused");
  } finally {
    for (const k of [...KEYS, "CONNECT_URL", "CONNECT_FIXTURE"]) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* A request stand-in whose iterator reports whether it was closed early, the way
   destroying an http.IncomingMessage mid-iteration closes it. */
const trackedReq = (chunks) => {
  const state = { pulled: 0, closedEarly: false };
  const req = {
    headers: {},
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next: async () => (i < chunks.length ? (state.pulled++, { value: chunks[i++], done: false }) : { value: undefined, done: true }),
        return: async () => { if (i < chunks.length) state.closedEarly = true; return { value: undefined, done: true }; },
      };
    },
  };
  return { req, state };
};

test("Q-3309 (2): an over-ceiling streamed body is refused after a full drain, the stream never closed early", async () => {
  const chunks = [Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3)];
  const { req, state } = trackedReq(chunks);
  await assert.rejects(() => collectApiBody(req, 4), (e) => e.status === 413, "the refusal still carries status 413");
  assert.equal(state.closedEarly, false, "the request stream was not destroyed from inside the iteration");
  assert.equal(state.pulled, chunks.length, "the stream was drained to its end, so the socket stays live for the 413");
});

test("Q-3309 (2): a body at the ceiling still buffers whole", async () => {
  const { req, state } = trackedReq([Buffer.from("ab"), Buffer.from("cd")]);
  assert.equal((await collectApiBody(req, 4)).toString(), "abcd");
  assert.equal(state.closedEarly, false);
});
