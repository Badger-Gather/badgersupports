import test from 'node:test';
import assert from 'node:assert/strict';
import { freshServer } from './helpers.mjs';
import { useConnect } from '../netlify/lib/connect.mjs';
import { serverContent } from '../netlify/lib/content.mjs';
import { wordedForm, saveStaffWords, forgetFormWording } from '../netlify/lib/form-wording.mjs';

/* Q-1488 (T14-11, T14-12): the wording read cache must treat a Date `now` as the timestamp it
   names, and a read that was already in flight when a save dropped the cache must not put the
   old words back into it. A fictional Connect counts its reads and can hold one wording reply
   open so the in-flight race is deterministic. */
function fakeConnect({ holdFirstWordingRead = false } = {}) {
  const calls = [], store = {};
  let releaseHeld = null, wordingReads = 0;
  const wordingReply = () => ({ ok: true, schema: 'bss.form-wording/1', forms: Object.fromEntries(Object.entries(store).map(([k, v]) => [k, { version: v.version, sha256: 'fictional', slots: v.slots }])) });
  const fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.action === 'publicFormDefinitions') return { json: async () => ({ ok: true, forms: body.forms.map(f => ({ id: f.id })) }) };
    if (body.action === 'publicFormWording') {
      wordingReads++;
      if (holdFirstWordingRead && wordingReads === 1) {
        const snapshot = wordingReply(); // the reply as it stood when the read started, before any save
        const held = new Promise(resolve => { releaseHeld = () => resolve({ json: async () => snapshot }); });
        return held;
      }
      return { json: async () => wordingReply() };
    }
    if (body.action === 'publicSaveFormWording') {
      const cur = store[body.form] || { version: 0, slots: {} };
      store[body.form] = { version: body.expectedVersion + 1, slots: { ...cur.slots, ...body.changes } };
      return { json: async () => ({ ok: true, form: body.form, version: body.expectedVersion + 1, baseSha256: body.baseSha256 }) };
    }
    throw new Error('unexpected action ' + body.action);
  };
  return { cfg: { url: 'https://connect.example.test', keyId: 'k', secret: 's'.repeat(40), fetch }, calls, store, wordingReads: () => wordingReads, releaseHeld: () => releaseHeld() };
}

const def = () => serverContent().forms['workshop-request'];

test('a Date now still fills the cache: a second draw inside the fresh window does not re-read Connect (T14-11)', async () => {
  await freshServer();
  forgetFormWording();
  const fake = fakeConnect(); useConnect(fake.cfg);
  try {
    const t = Date.now();
    await wordedForm(def(), { now: new Date(t) });
    assert.equal(fake.wordingReads(), 1);
    await wordedForm(def(), { now: t + 1000 });
    assert.equal(fake.wordingReads(), 1, 'the cache filled by a Date-now draw is honoured by the next draw');
    await wordedForm(def(), { now: new Date(t + 2000) });
    assert.equal(fake.wordingReads(), 1, 'a later Date-now draw also hits the cache');
  } finally { useConnect(null); forgetFormWording(); }
});

test('a wording read in flight across a save does not restore the old words into the cache (T14-12)', async () => {
  await freshServer();
  forgetFormWording();
  const fake = fakeConnect({ holdFirstWordingRead: true }); useConnect(fake.cfg);
  try {
    const t = Date.now();
    const inflight = wordedForm(def(), { now: t }); // its wording reply is held open
    // Let the in-flight draw reach the held reply before the save runs.
    for (let i = 0; i < 50 && fake.wordingReads() < 1; i++) await new Promise(r => setImmediate(r));
    assert.equal(fake.wordingReads(), 1, 'the in-flight draw reached its held wording read');
    await saveStaffWords('workshop-request', { title: 'Fictional New Title' }, { sub: 'fictional-director' });
    fake.releaseHeld(); // the pre-save read now completes, carrying the pre-save (empty) overrides
    const stale = await inflight;
    assert.notEqual(stale.title, 'Fictional New Title', 'the in-flight draw itself may read the words it started with');
    const after = await wordedForm(def(), { now: t + 1000 });
    assert.equal(after.title, 'Fictional New Title', 'the next draw reads the saved words, not the restored cache');
  } finally { useConnect(null); forgetFormWording(); }
});
