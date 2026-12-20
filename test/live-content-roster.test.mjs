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

let reply, teamCalls, delayMs, offline, failResourcesSet, writes;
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
  teamCalls = 0; delayMs = 0; offline = false; failResourcesSet = false; writes = [];
  const store = memoryStore();
  useStore({
    ...store,
    set: async (key, value) => {
      writes.push({ key, value: structuredClone(value) });
      if (failResourcesSet && key.includes('resources')) throw new Error('store refused');
      await store.set(key, value);
    },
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
