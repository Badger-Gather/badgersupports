/* DS-11 / Q-1501: a verification server must not carry live service write access.
   The "live" Connect in this file is a local stub that records every action it receives;
   every key is fictional. The stub stands in for the live service exactly as an inherited
   environment would present it to ops/dev-server.mjs on a machine that carries the real key. */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";

const WRITE_ACTIONS = ["publicFormDefinitions", "publicFormIngest", "publicFormFilePiece", "publicSaveFormWording", "publicReceipt", "publicNotify", "publicRightsMail"];

function startStub() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let action = "?";
      try { action = JSON.parse(Buffer.concat(chunks).toString("utf8")).action || "?"; } catch {}
      seen.push(action);
      const body = action === "publicFormDefinitions" ? { ok: true, forms: [{ id: "wall-note" }] }
        : action === "publicFormWording" ? { ok: true, schema: "bss.form-wording/1", forms: {} }
        : { ok: true, ref: "x", stored: "new" };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, seen, origin: `http://127.0.0.1:${server.address().port}` })));
}

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("a verification server reads Connect but never writes to it; production shape and a named local rig still write", async () => {
  const stub = await startStub();
  process.env.CONNECT_URL = stub.origin;
  process.env.PUBLIC_SITE_SERVICE_KEY_ID = "q1501-test-key";
  process.env.PUBLIC_SITE_SERVICE_SECRET = "s".repeat(40);
  process.env.PUBLIC_SSO_SECRET = "t".repeat(40);
  process.env.LOCAL_DB = "pglite";
  try {
    const { startServer } = await import("../ops/dev-server.mjs");
    const { call, serviceConfigNow, useConnect, useReadOnlyConnect, connectReadOnly } = await import("../netlify/lib/connect.mjs");
    const { useContent } = await import("../netlify/lib/content.mjs");
    const { loadContent } = await import("../ops/build.mjs");
    const { wordedForm, forgetFormWording } = await import("../netlify/lib/form-wording.mjs");
    useConnect(null);
    useReadOnlyConnect(false);

    /* The production shape (no verification server, guard off): a delivery call is sent.
       This is the control — without it the guarded assertions below could pass vacuously. */
    assert.equal(connectReadOnly(), false);
    await call(serviceConfigNow(), { action: "publicFormIngest", ref: "q1501-control" });
    assert.deepEqual(stub.seen, ["publicFormIngest"], "control: the unguarded transport writes");

    /* The verification server: starting one turns Connect read-only in this process. */
    const server = await startServer({ port: await freePort(), media: false });
    try {
      assert.equal(connectReadOnly(), true);
      const c = loadContent({});
      useContent({ schema: "bss.server/1", prototype: true, site: c.site, routes: c.routes, builtPaths: c.pages.map((p) => p.path), forms: c.forms, mood: c.mood, media: c.media, text: c.text, editable: c.editable, assets: { css: "/assets/css/test.css", js: {} }, formPages: {} });
      forgetFormWording();
      const before = stub.seen.length;
      const worded = await wordedForm(c.forms["wall-note"]);
      assert.ok(worded, "a form still draws while Connect is read-only");
      await assert.rejects(call(serviceConfigNow(), { action: "publicFormIngest", ref: "q1501-guarded" }), (e) => e.code === "connect.read-only");
      await assert.rejects(call(serviceConfigNow(), { action: "publicSomethingNew" }), (e) => e.code === "connect.read-only", "an action not named as a read is refused too");
      const during = stub.seen.slice(before);
      assert.ok(during.includes("publicFormWording"), "reads still reach Connect, so production-data verification keeps working");
      assert.deepEqual(during.filter((a) => WRITE_ACTIONS.includes(a)), [], `no write reached Connect (saw: ${during.join(", ")})`);
    } finally {
      server.close();
      useReadOnlyConnect(false);
      useConnect(null);
    }

    /* A local Connect rig named on purpose is the one full-access case. */
    const rig = await startServer({ port: await freePort(), media: false, localConnect: true });
    try {
      assert.equal(connectReadOnly(), false);
      const before = stub.seen.length;
      await call(serviceConfigNow(), { action: "publicFormIngest", ref: "q1501-local-rig" });
      assert.deepEqual(stub.seen.slice(before), ["publicFormIngest"], "the local rig still receives deliveries");
    } finally {
      rig.close();
      useConnect(null);
    }
  } finally {
    stub.server.close();
    delete process.env.CONNECT_URL;
    delete process.env.PUBLIC_SITE_SERVICE_KEY_ID;
    delete process.env.PUBLIC_SITE_SERVICE_SECRET;
    delete process.env.PUBLIC_SSO_SECRET;
  }
});
