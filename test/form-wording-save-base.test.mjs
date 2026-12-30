import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { freshServer, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q } from "../netlify/lib/db.mjs";
import { currentForm } from "../netlify/lib/intake.mjs";
import { useConnect, canonicalJson, sha256Hex } from "../netlify/lib/connect.mjs";
import { serverContent } from "../netlify/lib/content.mjs";
import { wordingSlots } from "../src/shared/forms.mjs";

async function session(scopes) {
  const id = crypto.randomBytes(32).toString("base64url");
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-director','Fictional Director',$2::jsonb,now()+interval '1 hour')", [crypto.createHash("sha256").update(id).digest("hex"), JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}
const sendSettings = (key, body, cookie) => handle(post(`/api/staff/forms/${key}/settings`, body, { headers: { cookie } }), { ip: "192.0.2.97" });

function fakeConnect() {
  const calls = [], store = {};
  const fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === "publicFormDefinitions") return { json: async () => ({ ok: true, forms: body.forms.map((f) => ({ id: f.id })) }) };
    if (body.action === "publicFormWording") return { json: async () => ({ ok: true, schema: "bss.form-wording/1", forms: Object.fromEntries(Object.entries(store).map(([k, v]) => [k, { version: v.version, sha256: "fictional", slots: v.slots }])) }) };
    if (body.action === "publicSaveFormWording") {
      const cur = store[body.form] || { version: 0, slots: {} };
      store[body.form] = { version: body.expectedVersion + 1, slots: { ...cur.slots, ...body.changes } };
      return { json: async () => ({ ok: true, form: body.form, version: body.expectedVersion + 1, baseSha256: body.baseSha256 }) };
    }
    throw new Error("unexpected action " + body.action);
  };
  return { cfg: { url: "https://connect.example.test", keyId: "k", secret: "s".repeat(40), fetch }, calls, store };
}

test("a staff wording save is built on the shipped definition, not a higher archived version (Q-3246)", async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = "workshop-request";
    const shipped = serverContent().forms[key];
    const archived = structuredClone(shipped);
    archived.version = 99;
    archived.title = "Archived Fictional Title";
    await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ($1, 99, $2::jsonb, 'test')", [key, JSON.stringify(archived)]);
    const cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const r = await sendSettings(key, { ...f.settings, title: "Fictional New Title" }, cookie);
    assert.equal(r.status, 200);
    const bases = fake.calls.filter((c) => c.action === "publicFormDefinitions");
    assert.ok(bases.length >= 1);
    assert.equal(bases.at(-1).forms[0].version, shipped.version, "the base sent is the shipped version, not the archived 99");
    assert.deepEqual(bases.at(-1).forms[0].slots, wordingSlots(shipped), "the base slots are the shipped definition's");
    const saves = fake.calls.filter((c) => c.action === "publicSaveFormWording");
    assert.equal(saves.length, 1);
    assert.equal(saves[0].baseSha256, sha256Hex(canonicalJson(wordingSlots(shipped))), "the save's base digest is the shipped definition's");
    assert.deepEqual(saves[0].changes, { title: "Fictional New Title" });
  } finally { useConnect(null); }
});
