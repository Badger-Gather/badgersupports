/* The application switches' service door (netlify/lib/application-switch.mjs): Connect's
   Website Forms panel reads and sets the two application forms' switches through it.
   Signed the way Connect signs, refused every other way; the write is the staff switch's
   own write. End to end through the router against a fresh PGlite database. Nobody in
   this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q, one } from "../netlify/lib/db.mjs";
import { useConnect, hmacB64u, signatureBase } from "../netlify/lib/connect.mjs";
import { usePurger } from "../netlify/lib/published.mjs";
import { setSwitch } from "../netlify/lib/intake.mjs";

const READ = "/api/application-switches";
const SET = "/api/application-switch";
const STAFF = "staff-application";
const VOL = "volunteer-application";
const ACTOR = "casey@example.org";

/* Connect, as the door sees it: the service key this site holds, and a fetch that answers
   the two wording calls currentForm makes (no changes, and a base send that lands). */
const cfg = { url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40), ssoSecret: "y".repeat(40), fetch: async (url, init) => {
  const body = JSON.parse(init.body);
  if (body.action === "publicFormWording") return { json: async () => ({ ok: true, schema: "bss.form-wording/1", forms: {} }) };
  if (body.action === "publicFormDefinitions") return { json: async () => ({ ok: true, forms: [{ id: body.forms[0].id }] }) };
  return { json: async () => ({ ok: false }) };
} };

let nonceN = 0;
const signed = (path, body, { keyId = cfg.keyId, secret = cfg.secret, ts = String(Math.floor(Date.now() / 1000)) } = {}) => {
  const raw = JSON.stringify(body);
  const nonce = `door-nonce-${++nonceN}-abcdefgh`;
  const sig = hmacB64u(secret, signatureBase(ts, nonce, "POST", path, raw));
  return new Request(ORIGIN + path, { method: "POST",
    headers: { "content-type": "application/json", accept: "application/json",
      "x-public-key-id": keyId, "x-public-timestamp": ts, "x-public-nonce": nonce, "x-public-signature": sig },
    body: raw });
};
const call = (req) => handle(req, { ip: "192.0.2.1" });

const setState = (key, state, by = "test") => q("INSERT INTO form_state (form_key, state, changed_by) VALUES ($1, $2, $3) ON CONFLICT (form_key) DO UPDATE SET state = EXCLUDED.state, changed_by = EXCLUDED.changed_by", [key, state, by]);
const setSettings = (key, settings) => q("INSERT INTO form_settings (form_key, version, settings, changed_by) VALUES ($1, 1, $2::jsonb, 'test') ON CONFLICT (form_key) DO UPDATE SET version = 1, settings = EXCLUDED.settings", [key, JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "", ...settings })]);
const row = (key) => one("SELECT state, changed_by FROM form_state WHERE form_key = $1", [key]);

let cleared;
test.beforeEach(async () => {
  await freshServer();
  useConnect(cfg);
  cleared = [];
  usePurger(async (tags) => { cleared.push(...tags); });
});
test.afterEach(() => useConnect(null));

test("the door refuses unsigned, wrongly signed and stale calls the same way", async () => {
  const unsigned = await call(new Request(ORIGIN + READ, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  assert.equal(unsigned.status, 403);
  assert.deepEqual(await unsigned.json(), { ok: false, error: "switch.refused" });
  for (const bad of [
    signed(READ, {}, { keyId: "another-key" }),
    signed(READ, {}, { secret: "z".repeat(40) }),
    signed(READ, {}, { ts: String(Math.floor(Date.now() / 1000) - 3600) }),
    signed(SET, { form: STAFF, state: "closed", actor: ACTOR }, { secret: "z".repeat(40) }),
  ]) {
    const res = await call(bad);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { ok: false, error: "switch.refused" });
  }
  assert.equal(await row(STAFF), null, "a refused call wrote nothing");
});

test("the read answers switch, window, elsewhere and the effective state for both applications", async () => {
  await setSettings(STAFF, {});
  await setState(STAFF, "open");
  await setSettings(VOL, { googleFormUrl: "https://forms.example.org/volunteer" });
  await setState(VOL, "open");
  const res = await call(signed(READ, {}));
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.deepEqual(out.forms.map((f) => f.form), [STAFF, VOL]);
  const staff = out.forms[0], vol = out.forms[1];
  assert.equal(staff.switchState, "open");
  assert.equal(staff.effectiveState, "open");
  assert.equal(staff.stateReason, null);
  assert.equal(staff.elsewhere, false);
  assert.equal(vol.switchState, "open");
  assert.equal(vol.elsewhere, true);
  assert.equal(vol.effectiveState, "closed");
  assert.equal(vol.stateReason, "elsewhere");
});

test("the read reports a switch held closed by hand and a window that has not opened yet", async () => {
  await setSettings(STAFF, {});
  await setState(STAFF, "closed");
  await setSettings(VOL, { opensAt: "2099-01-05T09:00", closesAt: "2099-02-05T17:00" });
  await setState(VOL, "open");
  const out = await (await call(signed(READ, {}))).json();
  const staff = out.forms.find((f) => f.form === STAFF), vol = out.forms.find((f) => f.form === VOL);
  assert.equal(staff.effectiveState, "closed");
  assert.equal(staff.stateReason, "manual");
  assert.equal(vol.effectiveState, "closed");
  assert.equal(vol.stateReason, "scheduled");
  assert.equal(vol.opensAt, "2099-01-05T09:00");
  assert.equal(vol.closesAt, "2099-02-05T17:00");
});

test("the door refuses every form key but the two applications", async () => {
  for (const form of ["recommendation-letter", "workshop-request", "email-list", ""]) {
    const res = await call(signed(SET, { form, state: "closed", actor: ACTOR }));
    assert.equal(res.status, 400, form);
    assert.deepEqual(await res.json(), { ok: false, error: "switch.form" });
  }
});

test("opening through the door needs the form's key sent back as confirm, like the staff switch", async () => {
  await setSettings(STAFF, {});
  await setState(STAFF, "closed");
  const res = await call(signed(SET, { form: STAFF, state: "open", actor: ACTOR }));
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: "switch.confirm" });
  assert.equal((await row(STAFF)).state, "closed");
});

test("a door write is the staff switch's write: the row, its actor, the CDN clear, the next read", async () => {
  await setSettings(STAFF, {});
  await setState(STAFF, "open");
  await setSettings(VOL, {});
  /* The staff switch's own write, for comparison: same table, same columns. */
  await setSwitch(VOL, "closed", ACTOR);
  const res = await call(signed(SET, { form: STAFF, state: "closed", actor: ACTOR, expectedState: "open" }));
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.form.switchState, "closed");
  assert.equal(out.form.effectiveState, "closed");
  assert.equal(out.form.stateReason, "manual");
  assert.deepEqual(await row(STAFF), await row(VOL), "the door's row reads like the staff switch's row");
  assert.equal((await row(STAFF)).changed_by, ACTOR, "the Connect actor is the row's changer");
  assert.ok(cleared.includes(`form:${STAFF}`), "the form's CDN tags were cleared");
  const read = await (await call(signed(READ, {}))).json();
  assert.equal(read.forms.find((f) => f.form === STAFF).switchState, "closed", "the next read reflects the write");
});

test("a stale expected state refuses as a settings conflict and writes nothing", async () => {
  await setSettings(STAFF, {});
  await setState(STAFF, "open");
  const res = await call(signed(SET, { form: STAFF, state: "closed", actor: ACTOR, expectedState: "closed" }));
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: "settings.conflict" });
  assert.equal((await row(STAFF)).state, "open");
});

test("the door answers not set up when the service key is not configured", async () => {
  useConnect(null);
  process.env.PUBLIC_SITE_SERVICE_SECRET = "";
  const res = await call(signed(READ, {}));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, error: "switch.unavailable" });
});
