import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, ROOT } from '../ops/build.mjs';
import { mapTeam, readFeedRules } from '../ops/connect-feed.mjs';
import { teamProblems } from '../src/render/team.mjs';
import { useContent } from '../netlify/lib/content.mjs';
import { useConnect, hmacB64u, signatureBase } from '../netlify/lib/connect.mjs';
import { useStore, memoryStore, usePurger } from '../netlify/lib/published.mjs';
import { usePhotoStore, memoryPhotoStore, PHOTO_CACHE_FRESH_MS } from '../netlify/lib/team-photo-cache.mjs';
import { handlePage, previewResponse, useDist } from '../netlify/lib/pages.mjs';
import { sharedNow, forgetShared, forgetSharedEverywhere, teamPhotoResponse, teamPhotoRefreshResponse, SHARED_FRESH_MS, WALL_FALLBACK_MS, RESOURCES_FALLBACK_MS, TEAM_FALLBACK_MS } from '../netlify/lib/live-content.mjs';
import { WALL_DEFAULT_NOTES } from '../ops/wall-defaults.mjs';
import { publicUpload } from '../netlify/lib/live-team.mjs';

const OUT = path.join(ROOT, 'local/test-build-shared');
const ID = 'p' + '1'.repeat(24), VERSION = 'a'.repeat(32);
const PHOTO = `https://home.badgersupports.org/p/${ID}`;
const PERSON = { id: ID, slug: 'avery-example', published: true, name: 'Avery Example', title: 'Program Coordinator', role: 'Coordinator', group: 'staff', bio: ['A public profile paragraph.'], classYear: 'Spring 2028', photo: { url: PHOTO, alt: 'Avery Example' } };
const PRIVATE = 'never-publish-this-account-data';
const RULES = { ...readFeedRules(ROOT), exports: { team: true, wall: true } };
const baseResources = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/fixtures/resources.json')));
const PRODUCER = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/team-producer.json')));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=', 'base64');
let reply, offline, photoBytes, calls, clock, realNow, photoType, photoLength, writes;
const cfg = { url: 'https://home.badgersupports.org', keyId: 'fixture', secret: 'x'.repeat(40), fetch: async (url, init) => {
  calls.push({ url, method: init.method, headers: init.headers, redirect: init.redirect, action: init.body ? JSON.parse(init.body).action : null });
  if (offline) throw new Error('offline');
  if (init.method === 'GET') {
    const p = reply.publicTeam.people.find(p => p.id === new URL(url).pathname.slice(3) && p.published === true && p.photo);
    if (!p) return new Response(null, { status: 404 });
    return new Response(photoBytes, { headers: { 'content-type': photoType, ...(photoLength ? { 'content-length': String(photoLength) } : {}) } });
  }
  return { json: async () => structuredClone(reply[JSON.parse(init.body).action] || { ok: false }) };
} };
function resetReply() {
  calls = []; offline = false; photoType = 'image/png'; photoLength = null; photoBytes = Buffer.from(PNG);
  reply = { publicEvents: { ok: true, schema: 1, events: [], weekly: [] }, publicResourceExport: { ok: true, schema: 1, resources: baseResources.resources }, publicTeam: { ok: true, schema: 'bss.team/1', people: [structuredClone(PERSON)] }, publicWallNotes: { ok: true, schema: 'bss.wall/1', notes: [{ id: 'w1', text: 'A moderated public note.' }] } };
}
let SERVER;
test.before(async () => {
  resetReply();
  await build({ production: true, connectConfig: cfg, feedRules: RULES, out: OUT, serverDir: path.join(OUT, '_server'), media: false, today: '2026-11-03' });
  SERVER = JSON.parse(fs.readFileSync(path.join(OUT, '_server/server.json')));
});
test.beforeEach(() => {
  realNow = Date.now; clock = realNow(); Date.now = () => clock; resetReply(); writes = [];
  const store = memoryStore();
  useContent(SERVER); useDist(OUT); useStore({ ...store, set: async (key, value) => { writes.push({ key, value: structuredClone(value) }); await store.set(key, value); }, setEntry: async (key, value, cond) => { writes.push({ key, value: structuredClone(value) }); return store.setEntry(key, value, cond); } }); useConnect(cfg); usePhotoStore(memoryPhotoStore()); usePurger(async () => {}); forgetShared();
});
test.afterEach(() => { Date.now = realNow; useConnect(null); forgetShared(); });
const get = p => handlePage(new Request('https://site.test' + p), { today: '2026-11-03' });
const quietly = async f => { const old = console.error; console.error = () => {}; try { return await f(); } finally { console.error = old; } };

test('the actual team contract omits invented fields and tolerates missing display details', () => {
  const row = { ...PERSON, email: PRIVATE, ssid: PRIVATE, credentials: PRIVATE, order: 77, aliases: [PRIVATE] };
  for (const field of ['name', 'title', 'role', 'pronouns', 'classYear', 'bio', 'contact', 'photo']) {
    const incomplete = { ...row }; delete incomplete[field];
    const mapped = mapTeam({ people: [incomplete] }).team;
    assert.equal(mapped.people.length, 1, field); assert.deepEqual(teamProblems(mapped, { production: true }), [], field);
    assert.ok(!JSON.stringify(mapped).includes(PRIVATE));
  }
  const mapped = mapTeam({ people: [{ ...row, slug: 'not a valid path' }, row, { ...row, id: 'p' + '2'.repeat(24) }] });
  assert.equal(mapped.team.people.length, 1); assert.ok(mapped.dropped.some(x => /invalid or duplicate identity/.test(x)));
  for (const published of [false, 'true', 1, undefined]) assert.equal(mapTeam({ people: [{ ...PERSON, published }] }).team.people.length, 0);
});
test('production has no baked profiles while runtime photos stay same-origin', async () => {
  const built = fs.readFileSync(path.join(OUT, 'about/our-team/index.html'), 'utf8');
  assert.doesNotMatch(built, /Avery Example|avery-example|api\/team-photo/);
  assert.deepEqual(SERVER.render.team.people, []); assert.deepEqual(SERVER.render.data.team.people, []);
  const page = await (await get('/about/our-team/')).text(); assert.match(page, new RegExp(`/api/team-photo/${ID}`));
  assert.doesNotMatch(page, /src="https:\/\/home\.badgersupports\.org\/p\//);
});
test('add edit and remove profiles at origin without publishing or aging a cache, on the first draw past the held window', async () => {
  await get('/about/our-team/');
  reply.publicTeam.people = [{ ...PERSON, name: 'Avery Updated', title: '', role: '', bio: [] }, { ...PERSON, id: 'p' + '2'.repeat(24), slug: 'new-person', name: 'New Person', photo: undefined }];
  assert.doesNotMatch(await (await get('/about/our-team/')).text(), /Avery Updated/, 'inside the held window the last read still answers');
  clock += SHARED_FRESH_MS + 1;
  const list = await (await get('/about/our-team/')).text(); assert.match(list, /Avery Updated/); assert.match(list, /New Person/);
  assert.equal((await get('/about/our-team/new-person/')).status, 200);
  const changed = await (await get('/about/our-team/avery-example/')).text(); assert.match(changed, /Avery Updated/); assert.doesNotMatch(changed, /Avery Updated is  at/);
  reply.publicTeam.people = [];
  clock += SHARED_FRESH_MS + 1;
  assert.equal((await get('/about/our-team/avery-example/')).status, 404); assert.equal((await get('/about/our-team/new-person/')).status, 404);
  assert.doesNotMatch(await (await get('/about/our-team/')).text(), /Avery Updated|New Person/);
});
test('the successful shared-page cache stays inside thirty minutes', async () => {
  const cache = (await get('/about/our-team/')).headers.get('netlify-cdn-cache-control');
  assert.ok(Number(cache.match(/s-maxage=(\d+)/)[1]) + Number(cache.match(/stale-while-revalidate=(\d+)/)[1]) <= 1800);
});
test('resources and Wall notes retain bounded last-good reads and the team roster keeps its last good copy for 24 hours, then stops (Q-1504)', async () => {
  await sharedNow(SERVER.render); assert.ok(writes.length); assert.ok(JSON.stringify(writes).includes(PERSON.name), 'the mapped public roster is what the store keeps');
  offline = true; clock += SHARED_FRESH_MS + 1; forgetShared();
  const old = await quietly(() => sharedNow(SERVER.render));
  assert.equal(old.team.unavailable, false); assert.equal(old.team.stale, false); assert.equal(old.team.value.people[0].name, PERSON.name);
  assert.equal(old.resources.value.resources.length, baseResources.resources.length); assert.equal(old.wall.value.notes.length, 7, "the one approved note as settled, with the six defaults filling behind it");
  clock += WALL_FALLBACK_MS + 1; forgetShared();
  const expired = await quietly(() => sharedNow(SERVER.render)); assert.equal(expired.wall.unavailable, true); assert.equal(expired.wall.value.notes.length, 0); assert.ok(expired.resources.value.resources.length);
  assert.equal(expired.team.unavailable, false); assert.equal(expired.team.value.people[0].name, PERSON.name, 'inside 24 hours the kept roster still answers, as the roster');
  clock += TEAM_FALLBACK_MS; forgetShared();
  const rosterGone = await quietly(() => sharedNow(SERVER.render));
  assert.equal(rosterGone.team.unavailable, true, 'past 24 hours from the last successful read the kept roster is no longer served (Q-1504, DS-02)');
  assert.equal(rosterGone.team.value.people.length, 0, 'a withdrawn profile cannot be served from the fallback past the bound');
});
test('resources and moderated notes update between publishes without private team fields', async () => {
  await get('/resources/'); reply.publicResourceExport.resources = [{ ...baseResources.resources[0], name: 'A Later Approved Resource' }];
  reply.publicWallNotes.notes = [{ id: 'w2', text: 'A newer moderated note.' }]; reply.publicTeam.people = [{ ...PERSON, email: PRIVATE, phone: PRIVATE, permissions: [PRIVATE] }]; clock += SHARED_FRESH_MS + 1;
  assert.match(await (await get('/resources/')).text(), /A Later Approved Resource/);
  const home = await (await get('/')).text(); assert.match(home, /A newer moderated note/); assert.doesNotMatch(home, /A moderated public note/);
  assert.ok(!(await (await get('/about/our-team/')).text()).includes(PRIVATE));
});
test('a page draw asks Connect only for the catalogues the shown page reads (Q-1329)', async () => {
  const actions = () => calls.map(c => c.action).filter(Boolean);
  const draw = async (p) => { forgetShared(); calls = []; return get(p); };
  /* A page with no resources or wall use (pagehead and text blocks only) issues no
     catalogue call at all — before the gate this draw paid for both signed calls. */
  assert.equal((await draw('/operations/accessibility/')).status, 200);
  assert.deepEqual(actions(), [], 'a page with neither catalogue issues no Connect catalogue call');
  /* The resources page reads the resources catalogue alone, and its list is the live one. */
  const res = await (await draw('/resources/')).text();
  assert.deepEqual(actions(), ['publicResourceExport']);
  assert.match(res, /988 Suicide &amp; Crisis Lifeline/);
  /* Home reads the wall alone among the catalogues: the moderated note is live, and no
     resources call is made for a page with no resources use. */
  const home = await (await draw('/')).text();
  assert.ok(actions().includes('publicWallNotes'), 'home asks for the wall notes');
  assert.ok(!actions().includes('publicResourceExport'), 'home does not ask for the resources catalogue');
  assert.match(home, /A moderated public note/);
  /* The site search draws its crisis records from the resources catalogue, so a search
     page still reads it — and only it. */
  const search = await (await draw('/search/')).text();
  assert.deepEqual(actions(), ['publicResourceExport']);
  assert.match(search, /988 Suicide &amp; Crisis Lifeline/, 'the search page crisis records come from the live catalogue');
  /* A cards row carrying the {resources} count reads the catalogue too: with a one-record
     catalogue the Explore page shows that count, from the one call it makes. */
  reply.publicResourceExport.resources = [baseResources.resources[0]];
  const explore = await (await draw('/explore/')).text();
  assert.deepEqual(actions(), ['publicResourceExport']);
  assert.match(explore, /1 campus resources/);
  /* The staff preview gates the same way: a plain page previews with no catalogue call,
     and the resources page previews with the resources call alone. */
  forgetShared(); calls = [];
  assert.equal((await previewResponse('pg-accessibility', { edits: {}, structure: null, today: '2026-11-03' })).status, 200);
  assert.deepEqual(actions(), [], 'a preview of a page with neither catalogue issues no Connect catalogue call');
  forgetShared(); calls = [];
  assert.equal((await previewResponse('pg-resources', { edits: {}, structure: null, today: '2026-11-03' })).status, 200);
  assert.deepEqual(actions(), ['publicResourceExport']);
});
test('Refresh Now reaches another warm catalogue reader; team reads follow the held window', async () => {
  const other = await import('../netlify/lib/live-content.mjs?second-function');
  const before = await other.sharedNow(SERVER.render); assert.equal(before.resources.value.resources.length, baseResources.resources.length);
  reply.publicTeam.people = [{ ...PERSON, name: 'Avery Refreshed' }];
  assert.equal((await other.sharedNow(SERVER.render)).team.value.people[0].name, 'Avery Example', 'inside the held window the warm reader still serves its last read');
  clock += SHARED_FRESH_MS + 1;
  assert.equal((await other.sharedNow(SERVER.render)).team.value.people[0].name, 'Avery Refreshed');
  assert.equal((await other.sharedNow(SERVER.render)).resources.value.resources.length, baseResources.resources.length);
  reply.publicResourceExport.resources = [];
  await forgetSharedEverywhere(); const after = await other.sharedNow(SERVER.render); assert.equal(after.resources.value.resources.length, 0);
});
/* A refresh call signed the way Connect signs, with this rig's clock (Date.now is mocked). */
const signedRefresh = (body, { keyId = cfg.keyId, secret = cfg.secret, ts = String(Math.floor(clock / 1000)), nonce = 'r'.repeat(24) } = {}) => {
  const raw = JSON.stringify(body);
  const sig = hmacB64u(secret, signatureBase(ts, nonce, 'POST', '/api/team-photo-refresh', raw));
  return new Request('https://site.test/api/team-photo-refresh', { method: 'POST', headers: { 'content-type': 'application/json', 'x-public-key-id': keyId, 'x-public-timestamp': ts, 'x-public-nonce': nonce, 'x-public-signature': sig }, body: raw });
};
test('photo proxy preserves version syntax and serves the copy it keeps, without exporting the team per image', async () => {
  const url = `https://site.test/api/team-photo/${ID}?v=${VERSION}`, before = calls.length;
  let res = await teamPhotoResponse(new Request(url), ID); assert.equal(res.status, 200); assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  assert.equal(calls.length, before + 1); const sent = calls.at(-1); assert.equal(sent.method, 'GET'); assert.equal(sent.redirect, 'manual');
  assert.equal(new URL(sent.url).searchParams.get('v'), VERSION); assert.ok(!Object.keys(sent.headers).some(k => /cookie|x-public/i.test(k)));
  const head = await teamPhotoResponse(new Request(url, { method: 'HEAD' }), ID); assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0);
  /* The validated copy is kept on this site: asking again does not ask Connect, even when the
     producer's bytes have changed — a change arrives under a new version, or through the
     refresh door below. */
  photoBytes = Buffer.concat([PNG, Buffer.from([1])]);
  const keptCalls = calls.length;
  res = await teamPhotoResponse(new Request(url), ID); assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG, 'the kept copy is served, not a fresh read');
  assert.equal(calls.length, keptCalls, 'a kept copy is answered without asking Connect');
  /* The refresh door refuses anything not signed as Connect signs: a wrong key, a wrong secret,
     and a stale timestamp all get the one refusal, and none of them reads a photo. */
  for (const bad of [signedRefresh({ id: ID, v: VERSION }, { keyId: 'another-key' }), signedRefresh({ id: ID, v: VERSION }, { secret: 'y'.repeat(40) }), signedRefresh({ id: ID, v: VERSION }, { ts: String(Math.floor(clock / 1000) - 3600) })]) {
    const refused = await teamPhotoRefreshResponse(bad); assert.equal(refused.status, 403); const { reference: refusedRef, ...refusedRest } = await refused.json(); assert.match(refusedRef, /^E451 \u00b7 [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/, "the refusal carries its error reference"); assert.deepEqual(refusedRest, { ok: false, error: 'refresh.refused' });
  }
  assert.equal(calls.length, keptCalls, 'a refused refresh reads nothing');
  /* Signed, the refresh replaces the kept copy with the producer's current bytes at once. */
  const refreshed = await teamPhotoRefreshResponse(signedRefresh({ id: ID, v: VERSION }));
  assert.equal(refreshed.status, 200); assert.deepEqual(await refreshed.json(), { ok: true });
  res = await teamPhotoResponse(new Request(url), ID); assert.deepEqual(Buffer.from(await res.arrayBuffer()), photoBytes, 'the refreshed copy is served');
  /* When the profile is gone, a refresh drops the copy and the address answers 404. */
  reply.publicTeam.people = [];
  const dropped = await teamPhotoRefreshResponse(signedRefresh({ id: ID, v: VERSION }));
  assert.equal(dropped.status, 200);
  res = await teamPhotoResponse(new Request(url), ID); assert.equal(res.status, 404); assert.equal(res.headers.get('netlify-cdn-cache-control'), 'no-store');
  /* And a kept copy whose freshness window has passed is read again before it is served: the
     removal takes effect without any refresh at all. */
  reply.publicTeam.people = [structuredClone(PERSON)];
  res = await teamPhotoResponse(new Request(url), ID); assert.equal(res.status, 200);
  reply.publicTeam.people = []; clock += PHOTO_CACHE_FRESH_MS + 1;
  res = await teamPhotoResponse(new Request(url), ID); assert.equal(res.status, 404, 'past its window, a kept copy is re-read and a removal answers 404');
});
test('a sized photo request stays bounded and falls back to the original bytes when no resized copy can be had', async () => {
  const plain = await teamPhotoResponse(new Request(`https://site.test/api/team-photo/${ID}?v=${VERSION}`), ID);
  assert.equal(plain.headers.get('netlify-vary'), 'query=v|w');
  const res = await teamPhotoResponse(new Request(`https://site.test/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: 'image/avif,image/webp,image/*' } }), ID);
  assert.equal(res.status, 200);
  /* This rig has no image CDN to resize with, so the original bytes are served under the original tag. */
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(await plain.arrayBuffer()));
  assert.equal(res.headers.get('etag'), plain.headers.get('etag'));
});
test('non-string identities are isolated before rendering or generating paths', () => {
  for (const value of [123, true, {}, []]) for (const field of ['id', 'slug']) {
    const mapped = mapTeam({ people: [{ ...PERSON, [field]: value }, PERSON] }); assert.equal(mapped.team.people.length, 1); assert.equal(mapped.team.people[0].slug, PERSON.slug);
  }
});
test('an unavailable editorial store never resurrects opted-out built profiles', async () => {
  /* Seed a baked profile into the snapshot first (T11-26): with an empty snapshot roster
     this test could pass even if the broken-store path resurrected built profiles, because
     there would be nothing to resurrect. */
  const baked = mapTeam({ people: [structuredClone(PERSON)] }).team;
  assert.equal(baked.people.length, 1, 'the seeded snapshot roster carries the baked profile (T11-26)');
  assert.equal(baked.people[0].name, PERSON.name);
  const seeded = structuredClone(SERVER);
  seeded.render.team = structuredClone(baked); seeded.render.data.team = structuredClone(baked);
  useContent(seeded);
  reply.publicTeam.people = []; useStore({ kind: 'broken', get: async () => { throw new Error('store unavailable'); }, set: async () => { throw new Error('store unavailable'); } });
  const list = await quietly(() => get('/about/our-team/')); assert.equal(list.headers.get('cache-control'), 'no-store'); assert.doesNotMatch(await list.text(), /Avery Example/);
  const profile = await quietly(() => get('/about/our-team/avery-example/')); assert.equal(profile.status, 503); assert.doesNotMatch(await profile.text(), /Avery Example/);
});
test('a failed read serves the kept roster as the roster, with no unavailable message', async () => {
  await get('/about/our-team/'); offline = true;
  const kept = await quietly(() => get('/about/our-team/')); assert.equal(kept.status, 200); const body = await kept.text(); assert.match(body, /Avery Example/); assert.doesNotMatch(body, /temporarily unavailable/);
  const profile = await quietly(() => get('/about/our-team/avery-example/')); assert.equal(profile.status, 200); assert.match(await profile.text(), /Avery Example/);
});
test('a successful empty resource export renders an explicit state without breaking production', async () => {
  reply.publicResourceExport.resources = []; const out = path.join(ROOT, 'local/test-build-empty-catalogue');
  await build({ production: true, connectConfig: cfg, feedRules: RULES, out, serverDir: path.join(out, '_server'), media: false, today: '2026-11-03' });
  assert.match(fs.readFileSync(path.join(out, 'resources/index.html'), 'utf8'), /No resources are listed right now/);
  assert.match(await (await get('/resources/')).text(), /No resources are listed right now/);
});
test('photo proxy refuses unsafe origins paths types magic bytes and oversized responses', async () => {
  for (const url of [`https://badgerspill.org/p/${ID}`, PHOTO + '/another', PHOTO + '?v=bad']) assert.equal(publicUpload(url, cfg.url), null);
  const req = new Request(`https://site.test/api/team-photo/${ID}`);
  for (const [type, bytes, length] of [['text/html', PNG, null], ['image/png', Buffer.from('not an image'), null], ['image/png', PNG, 5 * 1024 * 1024], ['image/png', Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024 + 1 - PNG.length)]), null]]) {
    photoType = type; photoBytes = bytes; photoLength = length;
    const response = await teamPhotoResponse(req, ID); assert.equal(response.status, 502); assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});
test('the frozen fictional producer fixture renders incomplete profiles and versioned photos', async () => {
  reply.publicTeam = structuredClone(PRODUCER); assert.equal(mapTeam(PRODUCER).team.people.length, PRODUCER.people.length);
  const list = await (await get('/about/our-team/')).text();
  for (const p of PRODUCER.people) { assert.ok(list.includes(p.name || 'Team Member')); assert.equal((await get(`/about/our-team/${p.slug}/`)).status, 200); }
  const p = PRODUCER.people.find(p => p.photo), version = new URL(p.photo.url).searchParams.get('v');
  assert.ok(list.includes(`/api/team-photo/${p.id}?v=${version}`));
  const res = await teamPhotoResponse(new Request(`https://site.test/api/team-photo/${p.id}?v=${version}`), p.id); assert.equal(res.status, 200);
});
test('an empty approved Wall list settles to the approved defaults at runtime', async () => {
  reply.publicWallNotes.notes = [];
  const shared = await sharedNow(SERVER.render);
  assert.equal(shared.wall.stale, false); assert.equal(shared.wall.unavailable, false);
  assert.deepEqual(shared.wall.value.notes, [...WALL_DEFAULT_NOTES]); assert.equal(shared.wall.value.source, 'defaults');
  assert.ok(JSON.stringify(writes).includes('You belong here'), 'the settled defaults are what the last-good store keeps');
  const home = await (await get('/')).text();
  assert.match(home, /You belong here/); assert.equal((home.match(/<li class="note">/g) || []).length, WALL_DEFAULT_NOTES.length);
});
test('a short approved Wall list stands first, with the defaults filling the places left', async () => {
  reply.publicWallNotes.notes = [{ id: 'w9', text: 'One real approved note.' }];
  const shared = await sharedNow(SERVER.render);
  assert.deepEqual(shared.wall.value.notes, ['One real approved note.', ...WALL_DEFAULT_NOTES]); assert.equal(shared.wall.value.source, 'connect');
  const home = await (await get('/')).text();
  assert.match(home, /One real approved note\./); assert.match(home, /You belong here/);
});
test('a failed Wall read falls back to the settled defaults, then still expires', async () => {
  reply.publicWallNotes.notes = [];
  await sharedNow(SERVER.render);
  offline = true; clock += SHARED_FRESH_MS + 1; forgetShared();
  const old = await quietly(() => sharedNow(SERVER.render));
  assert.equal(old.wall.stale, true); assert.equal(old.wall.unavailable, false);
  assert.deepEqual(old.wall.value.notes, [...WALL_DEFAULT_NOTES]);
  clock += WALL_FALLBACK_MS + 1; forgetShared();
  const expired = await quietly(() => sharedNow(SERVER.render));
  assert.equal(expired.wall.unavailable, true); assert.deepEqual(expired.wall.value.notes, []);
});
test('a failed Wall read with no stored record serves the defaults from the built snapshot floor', async () => {
  offline = true;
  const snap = { ...SERVER.render, data: { ...SERVER.render.data, wallNotes: [] } };
  const shared = await quietly(() => sharedNow(snap));
  assert.equal(shared.wall.stale, true); assert.equal(shared.wall.unavailable, false);
  assert.deepEqual(shared.wall.value.notes, [...WALL_DEFAULT_NOTES]);
});
test('untrusted or repeated photo parameters and mismatched profile photos cannot reach a fetch', async () => {
  const before = calls.length;
  for (const suffix of ['?v=invalid', '?v=' + VERSION + '&url=https://example.org', '?v=' + VERSION + '&v=' + VERSION, '?url=https://example.org', '?v=' + VERSION + '&w=999', '?v=' + VERSION + '&w=512&w=256', '?w=512&w=512']) assert.equal((await teamPhotoResponse(new Request(`https://site.test/api/team-photo/${ID}${suffix}`), ID)).status, 400);
  assert.equal(calls.length, before);
  reply.publicTeam.people = [{ ...PERSON, photo: { url: PHOTO.replace(ID, 'p' + '2'.repeat(24)) } }];
  const page = await (await get('/about/our-team/')).text(); assert.doesNotMatch(page, /api\/team-photo/);
});

test('the resources fallback ends after days, not minutes (PF-11): past it the catalogue reports unavailable', async () => {
  await sharedNow(SERVER.render);
  offline = true; clock += SHARED_FRESH_MS + 1; forgetShared();
  const held = await quietly(() => sharedNow(SERVER.render));
  assert.equal(held.resources.value.resources.length, baseResources.resources.length, 'inside its days, the last good list still stands');
  assert.equal(held.resources.unavailable, false);
  /* Independent elapsed time (T11-27): three days spelled out here, not the implementation's
     RESOURCES_FALLBACK_MS constant, so a wrong constant in the implementation cannot make
     this test advance exactly to its own (wrong) boundary and pass. */
  clock += 3 * 24 * 60 * 60_000 + 1; forgetShared();
  const gone = await quietly(() => sharedNow(SERVER.render));
  assert.equal(gone.resources.unavailable, true, 'past three days of outage the catalogue no longer presents itself as current');
  assert.equal(gone.resources.value.resources.length, 0);
  assert.equal(gone.resources.stale, true);
});

test('the whole resources list is answered from the catalogue as it stands, not the build\u2019s file (PF-4)', async () => {
  const { handle } = await import('../netlify/lib/router.mjs');
  const api = () => handle(new Request('https://site.test/api/resources', { headers: { accept: 'application/json' } }), { ip: '198.51.100.20' });
  const first = await (await api()).json();
  assert.equal(first.schema, 'bss.resources-data/1');
  assert.ok(first.cards.includes('988 Suicide'), 'the first answer carries the catalogue the build used');
  reply.publicResourceExport.resources = [{ ...baseResources.resources[0], name: 'A Later Approved Resource' }];
  clock += SHARED_FRESH_MS + 1; forgetShared();
  const second = await (await api()).json();
  assert.ok(second.cards.includes('A Later Approved Resource'), 'after Connect\u2019s catalogue changes, the full list follows it between publishes');
  assert.ok(!second.cards.includes(baseResources.resources[1].name), 'and the build\u2019s longer list no longer stands in for it');
  const filed = JSON.parse(fs.readFileSync(path.join(OUT, 'resources/resources-data.json'), 'utf8'));
  assert.ok(!filed.cards.some((c) => c.includes('A Later Approved Resource')), 'the build\u2019s file is unchanged: it is the fallback, not the source');
  const page = await (await get('/resources/')).text();
  assert.match(page, /data-res-src="\/api\/resources"/, 'the page names the API as the list\u2019s first source');
  assert.match(page, /data-res-file="\/resources\/resources-data.json"/, 'and the build\u2019s file as its fallback');
});
