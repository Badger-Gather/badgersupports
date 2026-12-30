import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshServer, post } from './helpers.mjs';
import { handle } from '../netlify/lib/router.mjs';
import { q, one, many } from '../netlify/lib/db.mjs';
import { currentForm } from '../netlify/lib/intake.mjs';
import { readFormSettings } from '../netlify/lib/form-settings.mjs';
import { useConnect, canonicalJson, sha256Hex } from '../netlify/lib/connect.mjs';
import { serverContent } from '../netlify/lib/content.mjs';
import { wordingSlots } from '../src/shared/forms.mjs';
import { purged } from '../netlify/lib/published.mjs';

async function session(scopes) {
  const id=crypto.randomBytes(32).toString('base64url');
  await q("INSERT INTO staff_sessions(id_hash,sub,name,scopes,expires_at) VALUES($1,'fictional-director','Fictional Director',$2::jsonb,now()+interval '1 hour')",[crypto.createHash('sha256').update(id).digest('hex'),JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}
const sendSettings=(key,body,cookie)=>handle(post(`/api/staff/forms/${key}/settings`,body,{headers:{cookie}}),{ip:'192.0.2.96'});

/* A fictional Connect that keeps the wording store the way the real one does: a base is accepted,
   the current overrides are listed, and a save applies its changes and moves the version. */
function fakeConnect({ failAt = null, stale = false } = {}) {
  const calls = [], store = {};
  const fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (failAt === body.action) throw new TypeError('fictional outage');
    if (body.action === 'publicFormDefinitions') return { json: async () => ({ ok: true, forms: body.forms.map(f => ({ id: f.id })) }) };
    if (body.action === 'publicFormWording') return { json: async () => ({ ok: true, schema: 'bss.form-wording/1', forms: Object.fromEntries(Object.entries(store).map(([k, v]) => [k, { version: v.version, sha256: 'fictional', slots: v.slots }])) }) };
    if (body.action === 'publicSaveFormWording') {
      if (stale) return { json: async () => ({ ok: false, error: 'Unable to Save Wording. Somebody else changed it.', form: body.form, version: body.expectedVersion + 1, baseSha256: body.baseSha256 }) };
      const cur = store[body.form] || { version: 0, slots: {} };
      store[body.form] = { version: body.expectedVersion + 1, slots: { ...cur.slots, ...body.changes } };
      return { json: async () => ({ ok: true, form: body.form, version: body.expectedVersion + 1, baseSha256: body.baseSha256 }) };
    }
    throw new Error('unexpected action ' + body.action);
  };
  return { cfg: { url: 'https://connect.example.test', keyId: 'k', secret: 's'.repeat(40), fetch }, calls, store };
}

test('a word change on the settings route saves through to Connect and the local save follows', async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const body = { ...f.settings, title: 'Fictional New Title', opensAt: '2099-01-01T12:00' };
    const r = await sendSettings(key, body, cookie);
    assert.equal(r.status, 200);
    const saves = fake.calls.filter(c => c.action === 'publicSaveFormWording');
    assert.equal(saves.length, 1);
    assert.equal(saves[0].form, key);
    assert.equal(saves[0].actor, 'fictional-director', 'the saver is named for Connect to check against its own records');
    assert.equal(saves[0].expectedVersion, 0);
    assert.equal(saves[0].baseSha256, sha256Hex(canonicalJson(wordingSlots(serverContent().forms[key]))));
    assert.deepEqual(saves[0].changes, { title: 'Fictional New Title' });
    const saved = await readFormSettings(key);
    assert.equal(saved.opensAt, '2099-01-01T12:00', 'the local settings save followed the words');
    assert.equal(saved.title, undefined, 'no word is stored in this site\u2019s settings');
    assert.equal((await currentForm(key)).def.title, 'Fictional New Title', 'the form reads the new words back through the usual read');
  } finally { useConnect(null); }
});

test('a words-only settings save writes through, and an unchanged word field is not sent again', async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    assert.equal((await sendSettings(key, { ...f.settings, closedMessage: 'Fictional closed words.' }, cookie)).status, 200);
    assert.deepEqual(fake.calls.filter(c => c.action === 'publicSaveFormWording').map(c => c.changes), [{ closedMessage: 'Fictional closed words.' }]);
    const again = await currentForm(key);
    assert.equal((await sendSettings(key, { ...again.settings, closedMessage: 'Fictional closed words.' }, cookie)).status, 200);
    assert.equal(fake.calls.filter(c => c.action === 'publicSaveFormWording').length, 1, 'words that already read as asked are not saved again');
  } finally { useConnect(null); }
});

test('the introduction maps onto its paragraphs positionally, and only at the same count of plain paragraphs', async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const two = { ...f.settings, introduction: 'First fictional paragraph.\n\nSecond fictional paragraph.' };
    assert.equal((await sendSettings(key, two, cookie)).status, 200);
    assert.deepEqual(fake.calls.filter(c => c.action === 'publicSaveFormWording').at(-1).changes, { 'intro.0': 'First fictional paragraph.', 'intro.1': 'Second fictional paragraph.' });
    const onePara = { ...(await currentForm(key)).settings, introduction: 'Only one paragraph now.' };
    const refused = await sendSettings(key, onePara, cookie);
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).error, 'settings.words');
    const structured = 'staff-application', other = await session([`forms.switch:${structured}`]);
    const sf = await currentForm(structured);
    const bad = await sendSettings(structured, { ...sf.settings, introduction: 'One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n\nSix.\n\nSeven.\n\nEight.' }, other);
    assert.equal(bad.status, 400, 'an introduction with parts that are not plain paragraphs cannot be mapped positionally');
    assert.equal((await bad.json()).error, 'settings.words');
  } finally { useConnect(null); }
});

test('when the words cannot be saved, nothing is saved locally either', async () => {
  await freshServer();
  const fake = fakeConnect({ failAt: 'publicSaveFormWording' }); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const r = await sendSettings(key, { ...f.settings, title: 'Fictional New Title', opensAt: '2099-01-01T12:00' }, cookie);
    assert.equal(r.status, 502);
    assert.equal((await r.json()).error, 'words.save');
    assert.equal((await readFormSettings(key)).version, 0, 'the local save was not attempted');
    assert.equal((await many('SELECT * FROM form_settings_history')).length, 0);
  } finally { useConnect(null); }
});

test('a stale refusal from Connect is the settings conflict the screens already reload on', async () => {
  await freshServer();
  const fake = fakeConnect({ stale: true }); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const r = await sendSettings(key, { ...f.settings, title: 'Fictional New Title' }, cookie);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, 'settings.conflict');
    assert.equal((await readFormSettings(key)).version, 0);
  } finally { useConnect(null); }
});

test('a settings version conflict is refused before any wording is written to Connect (P19-26)', async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const r = await sendSettings(key, { ...f.settings, version: f.settings.version + 5, title: 'Fictional New Title' }, cookie);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, 'settings.conflict');
    assert.equal(fake.calls.filter(c => c.action === 'publicSaveFormWording').length, 0, 'no wording reaches Connect when the settings version is stale');
    assert.equal((await readFormSettings(key)).version, 0, 'the local save was not attempted either');
  } finally { useConnect(null); }
});

test('settings that fail validation are refused before any wording is written to Connect (Q-1470, T14-M2)', async () => {
  await freshServer();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const r = await sendSettings(key, { ...f.settings, title: 'Fictional New Title', opensAt: '2099-02-01T12:00', closesAt: '2099-01-01T12:00' }, cookie);
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'settings.order');
    assert.equal(fake.calls.filter(c => c.action === 'publicSaveFormWording').length, 0, 'no wording reaches Connect when the settings are invalid');
    assert.equal(fake.calls.length, 0, 'validation runs before the first Connect call of the save');
    assert.equal((await readFormSettings(key)).version, 0, 'the local save was not attempted either');
    assert.equal((await many('SELECT * FROM form_settings_history')).length, 0);
  } finally { useConnect(null); }
});

test('without Connect configured, a word change is refused and a settings-only save still works', async () => {
  await freshServer();
  const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
  const f = await currentForm(key);
  const r = await sendSettings(key, { ...f.settings, title: 'Fictional New Title' }, cookie);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'words.unavailable');
  assert.equal((await readFormSettings(key)).version, 0);
  const ok = await sendSettings(key, { ...(await currentForm(key)).settings, opensAt: '2099-01-01T12:00' }, cookie);
  assert.equal(ok.status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM form_settings_history')).n, 1);
});

test('a settings conflict arising after the words committed still clears the form tags and reports the words as saved', async () => {
  await freshServer();
  const fake = fakeConnect();
  /* A second director's save lands while this save's wording write is in flight: the
     form_settings row appears under the wording save, so the settings save that
     follows finds its version-0 insert already taken and conflicts — after the words
     have committed to Connect. */
  const baseFetch = fake.cfg.fetch;
  const cfg = { ...fake.cfg, fetch: async (url, opts) => {
    const out = await baseFetch(url, opts);
    if (JSON.parse(opts.body).action === 'publicSaveFormWording') {
      await q("INSERT INTO form_settings(form_key,version,settings,changed_by) VALUES('workshop-request',1,'{}'::jsonb,'someone-else') ON CONFLICT (form_key) DO NOTHING");
    }
    return out;
  } };
  useConnect(cfg);
  try {
    const key = 'workshop-request', cookie = await session([`forms.switch:${key}`]);
    const f = await currentForm(key);
    const purgesBefore = purged().length;
    const r = await sendSettings(key, { ...f.settings, title: 'Fictional New Title', opensAt: '2099-01-01T12:00' }, cookie);
    assert.equal(r.status, 409);
    const body = await r.json();
    assert.equal(body.error, 'settings.conflict');
    assert.equal(body.wordsSaved, true, 'the reply reports the partial outcome distinctly: the words landed, the settings did not');
    assert.equal(fake.store[key].slots.title, 'Fictional New Title', 'the wording change stands in Connect');
    assert.equal((await readFormSettings(key)).opensAt, '', 'the settings change itself was not saved');
    assert.ok(purged().slice(purgesBefore).some((tag) => tag.includes(key)), 'the form cache tags were still cleared, so cached pages stop serving the old words');
  } finally { useConnect(null); }
});
