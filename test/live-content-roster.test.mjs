/* Q-1479 permanent checks for the live-content roster/catalogue faults
   (PR #14 T14-MF3, T14-29, T14-30, T14-31): the roster read is shared while it is
   in flight and its settled fallback is held for the window; a slow roster read
   that lands after a newer read committed replaces nothing; a catalogue write
   the store refused is not recorded as persisted, so a later read retries it;
   and the shared refresh token ends a held roster's window on another instance.
   These run at the store/Connect seam, without a database or a build. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useConnect } from '../netlify/lib/connect.mjs';
import { useStore, memoryStore } from '../netlify/lib/published.mjs';
import { sharedNow, forgetShared, forgetSharedEverywhere, SHARED_FRESH_MS, TEAM_FUSE_MS } from '../netlify/lib/live-content.mjs';

const PERSON = name => ({ id: 'p' + '1'.repeat(24), slug: 'avery-example', published: true, name, title: 'Program Coordinator', role: 'Coordinator', group: 'staff', bio: ['A public profile paragraph.'], classYear: 'Spring 2028' });
const SNAP = { shared: { source: 'connect', exports: { team: true, resources: true }, builtAt: new Date().toISOString() }, data: { resources: [], wallNotes: [] } };
const RESOURCES = [{ name: 'A Resource' }];

let reply, teamCalls, delayMs, offline, failResourcesSet, failTeamSet, gateTeamSet, writes;
const cfg = {
  url: 'https://home.badgersupports.org', keyId: 'fixture', secret: 'x'.repeat(40),
  fetch: async (url, init) => {
    const action = JSON.parse(init.body).action;
    if (action === 'publicTeam') teamCalls++;
    if (offline) throw new Error('offline');
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    return { json: async () => structuredClone(reply[action] || { ok: false }) };
  },
};
function reset() {
  reply = {
    publicTeam: { ok: true, schema: 'bss.team/1', people: [PERSON('Avery A')] },
    publicResourceExport: { ok: true, schema: 1, resources: RESOURCES },
  };
  teamCalls = 0; delayMs = 0; offline = false; failResourcesSet = false; failTeamSet = false; gateTeamSet = null; writes = [];
  const store = memoryStore();
  /* Both write paths are intercepted the same way: a catalogue's kept copy is
     replaced through the store's conditional entry write, so a fixture that
     watched only the plain set would see no writes at all. */
  const intercept = async (key, value) => {
    writes.push({ key, value: structuredClone(value) });
    if (failResourcesSet && key.includes('resources')) throw new Error('store refused');
    if (failTeamSet && key.endsWith('-team')) throw new Error('store refused');
    if (gateTeamSet && key.endsWith('-team')) await gateTeamSet;
  };
  useStore({
    ...store,
    set: async (key, value) => { await intercept(key, value); await store.set(key, value); },
    setEntry: async (key, value, cond) => { await intercept(key, value); return store.setEntry(key, value, cond); },
  });
  useConnect(cfg);
  forgetShared();
}
const quietly = async f => { const old = console.error; console.error = () => {}; try { return await f(); } finally { console.error = old; } };
test.beforeEach(reset);
test.afterEach(() => { useConnect(null); forgetShared(); });

test('concurrent roster draws share one Connect read (T14-29)', async () => {
  const results = await Promise.all([sharedNow(SNAP, { kinds: ['team'] }), sharedNow(SNAP, { kinds: ['team'] }), sharedNow(SNAP, { kinds: ['team'] })]);
  assert.equal(teamCalls, 1);
  for (const r of results) assert.equal(r.team.value.people[0].name, 'Avery A');
});

test('a genuinely failed roster read is held for the window, not re-asked on every draw (T14-29)', async () => {
  await sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(teamCalls, 1);
  forgetShared();
  offline = true;
  const first = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(first.team.value.people[0].name, 'Avery A', 'the kept roster answers a failed read');
  const callsAfterFailure = teamCalls;
  const second = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(second.team.value.people[0].name, 'Avery A');
  assert.equal(teamCalls, callsAfterFailure, 'inside the window the settled fallback answers without re-asking Connect');
});

test('a late roster response cannot replace a newer committed roster (T14-MF3)', async () => {
  reply.publicTeam.people = [PERSON('Slow Old')];
  delayMs = TEAM_FUSE_MS + 300;
  const fallback = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(fallback.team.unavailable, true, 'the fuse serves the fallback while the slow read is in flight');
  delayMs = 0;
  reply.publicTeam.people = [PERSON('New Person')];
  const newer = await sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(newer.team.value.people[0].name, 'New Person');
  await new Promise(r => setTimeout(r, 800)); // the slow read lands during this wait
  const teamWrites = writes.filter(w => w.key.endsWith('-team')).map(w => w.value.value.people[0].name);
  assert.deepEqual(teamWrites, ['New Person'], 'the late read never rewrites the kept copy');
  forgetShared();
  offline = true;
  const kept = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(kept.team.value.people[0].name, 'New Person');
});

test('a slow roster read with no newer read still lands for the next draw (T14-MF3, kept behaviour)', async () => {
  reply.publicTeam.people = [PERSON('Slow Only')];
  delayMs = TEAM_FUSE_MS + 300;
  const fallback = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(fallback.team.unavailable, true);
  delayMs = 0;
  await new Promise(r => setTimeout(r, 800)); // the slow read lands during this wait
  forgetShared();
  offline = true;
  const kept = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(kept.team.value.people[0].name, 'Slow Only');
});

test('catalogue persistence is recorded only after the store accepts the write (T14-30)', async () => {
  failResourcesSet = true;
  const now = Date.now();
  await sharedNow(SNAP, { kinds: ['resources'], now });
  assert.equal(writes.filter(w => w.key.includes('resources')).length, 1);
  failResourcesSet = false;
  await sharedNow(SNAP, { kinds: ['resources'], now: now + SHARED_FRESH_MS + 1 });
  assert.equal(writes.filter(w => w.key.includes('resources')).length, 2, 'a later identical read retries the refused write');
});

test('P19-21: roster persistence is tracked separately from the held roster, so a refused write is retried', async () => {
  failTeamSet = true;
  const now = Date.now();
  await sharedNow(SNAP, { kinds: ['team'], now });
  assert.equal(writes.filter(w => w.key.endsWith('-team')).length, 1);
  failTeamSet = false;
  await sharedNow(SNAP, { kinds: ['team'], now: now + SHARED_FRESH_MS + 1 });
  assert.equal(writes.filter(w => w.key.endsWith('-team')).length, 2, 'a later identical read retries the refused roster write');
});

test('P19-22: a held fallback roster keeps its fallback expiry inside the held window', async () => {
  const t0 = Date.now();
  await sharedNow(SNAP, { kinds: ['team'], now: t0 });
  offline = true;
  const nearExpiry = t0 + 24 * 60 * 60_000 - 60_000;
  const fallback = await quietly(() => sharedNow(SNAP, { kinds: ['team'], now: nearExpiry }));
  assert.equal(fallback.team.value.people[0].name, 'Avery A', 'inside the bound the kept roster answers');
  const pastExpiry = await quietly(() => sharedNow(SNAP, { kinds: ['team'], now: nearExpiry + 120_000 }));
  assert.equal(pastExpiry.team.unavailable, true, 'past the 24-hour bound the held copy is refused, even inside its five-minute window');
  assert.equal(pastExpiry.team.value.people.length, 0);
});

test('P19-20: a roster read superseded while its persistence is in flight does not reclaim the held roster', async () => {
  let release;
  gateTeamSet = new Promise(r => { release = r; });
  const draw = sharedNow(SNAP, { kinds: ['team'] });
  await new Promise(r => setTimeout(r, 50));
  forgetShared();
  gateTeamSet = null;
  release();
  await draw;
  const calls = teamCalls;
  await sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(teamCalls, calls + 1, 'the superseded read left nothing held, so the next draw reads Connect again');
});

test('Q-3026: a roster read superseded before it lands never persists to the kept store copy', async () => {
  delayMs = 100;
  const draw = sharedNow(SNAP, { kinds: ['team'] });
  await new Promise(r => setTimeout(r, 50));
  forgetShared();
  await draw;
  const teamWrites = writes.filter(w => w.key.endsWith('-team'));
  assert.deepEqual(teamWrites, [], 'the superseded read wrote nothing to the store — the post-write re-check cannot unwrite a persisted roster, so the write itself is refused');
  delayMs = 0;
  const kept = await quietly(() => sharedNow(SNAP, { kinds: ['team'] }));
  assert.equal(kept.team.value.people[0].name, 'Avery A', 'the next draw reads Connect afresh and lands normally');
});

test('P19-23: a moved shared refresh token invalidates held legal documents on another instance', async () => {
  const { sha256Hex } = await import('../netlify/lib/connect.mjs');
  const { noteSet } = await import('../netlify/lib/published.mjs');
  const { forgetLegal } = await import('../netlify/lib/legal.mjs');
  const doc = words => ({ ok: true, schema: 'bss.legal-documents/1', documents: [{ id: 'privacy', title: 'Privacy', version: 1, sha256: sha256Hex(Buffer.from(words, 'utf8')), words, publishedAt: '' }] });
  reply.publicLegalDocuments = doc('First fictional legal words.');
  const other = await import('../netlify/lib/live-content.mjs?p19-23');
  const first = await other.sharedNow(SNAP, { kinds: ['legal'] });
  assert.equal(first.legal.value.privacy.words, 'First fictional legal words.');
  reply.publicLegalDocuments = doc('Second fictional legal words.');
  const inside = await other.sharedNow(SNAP, { kinds: ['legal'] });
  assert.equal(inside.legal.value.privacy.words, 'First fictional legal words.', 'inside the window the held legal copy answers');
  await noteSet('public-content-forgotten', { token: 'a-newer-refresh-token' });
  const after = await other.sharedNow(SNAP, { kinds: ['legal'] });
  assert.equal(after.legal.value.privacy.words, 'Second fictional legal words.', 'a moved token ends the held legal window on the other instance');
  forgetLegal();
});

test('P19-63: the refresh body limit is enforced before the complete request is buffered', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../netlify/lib/live-content.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /const raw = await req\.text\(\);/, 'the refresh door never buffers the whole body before measuring it');
  assert.match(src, /declared > REFRESH_MAX_BODY/, 'a declared length over the limit is refused before reading');
  assert.match(src, /if \(n > REFRESH_MAX_BODY\) \{ await reader\.cancel\(\)/, 'an undeclared body is stopped at the first chunk past the limit');
});

test('the shared refresh token ends a held roster window on another instance (T14-31)', async () => {
  const other = await import('../netlify/lib/live-content.mjs?second-q1479');
  const first = await other.sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(first.team.value.people[0].name, 'Avery A');
  reply.publicTeam.people = [PERSON('Avery B')];
  const inside = await other.sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(inside.team.value.people[0].name, 'Avery A', 'inside the window the warm reader serves its last read');
  await forgetSharedEverywhere();
  const after = await other.sharedNow(SNAP, { kinds: ['team'] });
  assert.equal(after.team.value.people[0].name, 'Avery B', 'after Refresh Now the other instance re-reads the roster');
});
