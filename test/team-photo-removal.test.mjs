/* Team-photo serving and removal finality (Q-1480: PR #14 T14-MS2, T14-MF4, T14-MF5,
   T14-MF7/DS-24, T14-MF8/DS-14, T14-25, T14-26 + DS-15): a removal must actually remove —
   a failed deletion is reported, an unversioned "gone" evicts the kept copy, a fill that
   started before the removal cannot restore the portrait, a stale fallback is bounded and
   earns no new CDN lifetime, a sized ask is revalidated against the representation it asks
   for, and the resized copy is fetched only from the configured site origin. Fictional
   Connect and stores throughout; no real person's photo is used anywhere in this file. */
import test from "node:test";
import assert from "node:assert/strict";
import { useConnect } from "../netlify/lib/connect.mjs";
import { teamPhoto, refreshTeamPhoto, dropTeamPhoto, forgetGonePhotos } from "../netlify/lib/live-team.mjs";
import { usePhotoStore, memoryPhotoStore, cachedPhoto, cachePhoto, dropCachedPhoto, PHOTO_CACHE_FRESH_MS } from "../netlify/lib/team-photo-cache.mjs";
import { usePurger } from "../netlify/lib/published.mjs";

const ID = "p" + "a".repeat(24), VERSION = "b".repeat(32);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=", "base64");
let mode = "ok", gate = null;
const cfg = {
  url: "https://home.badgersupports.org", keyId: "fictional-removal-key", secret: "fictional-removal-secret-32-chars",
  fetch: async () => {
    if (gate) await gate;
    if (mode === "down") throw new Error("fictional Connect outage");
    if (mode === "gone") return new Response(null, { status: 404 });
    return new Response(PNG, { headers: { "content-type": "image/png" } });
  },
};
const ask = (v = VERSION, init = {}) => teamPhoto(new Request(`http://site.test/api/team-photo/${ID}${v ? `?v=${v}` : ""}`, init), ID);
function reset(store = memoryPhotoStore()) {
  mode = "ok"; gate = null; forgetGonePhotos(); useConnect(cfg); usePhotoStore(store);
  delete process.env.SITE_ORIGIN; delete process.env.URL;
}
test.after(() => { useConnect(null); usePhotoStore(null); delete process.env.SITE_ORIGIN; });

test("a failed deletion is reported, and a copy it leaves behind is suppressed by the removal marker", async () => {
  /* Both writes fail: the drop says so, at both seams the refresh door reads. */
  reset({ kind: "broken", get: async () => null, set: async () => { throw new Error("fictional store outage"); }, delete: async () => { throw new Error("fictional store outage"); } });
  assert.equal(await dropCachedPhoto(ID), false, "dropCachedPhoto reports the failure (T14-MF7/DS-24)");
  assert.equal(await dropTeamPhoto(ID), false, "dropTeamPhoto reports the failure the refresh door must surface (T14-MF4)");
  mode = "gone";
  assert.equal(await refreshTeamPhoto(ID, VERSION), "drop-failed", "a refresh that finds the photo gone names the failed drop");

  /* The delete fails but the marker lands: the drop counts as done, and the retained copy
     is never served again. */
  const inner = memoryPhotoStore();
  reset({ kind: "flaky-delete", get: (k) => inner.get(k), set: (k, v) => inner.set(k, v), delete: async () => { throw new Error("fictional delete failure"); }, clear: () => inner.clear() });
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() });
  assert.equal(await dropTeamPhoto(ID), true, "a landed marker makes the removal effective");
  assert.equal(await cachedPhoto(ID), null, "the copy the delete left behind is suppressed");
  mode = "down";
  assert.notEqual((await ask()).status, 200, "and is not served when Connect cannot be read");
});

test("P19-24: a refresh whose photo could not be stored returns a failure, not success", async () => {
  reset({ kind: "broken", get: async () => null, set: async () => { throw new Error("fictional store outage"); }, delete: async () => { throw new Error("fictional store outage"); } });
  assert.equal(await refreshTeamPhoto(ID, VERSION), "bad", "the store refused the fill, so the refresh names a failure the door reports as 502");
});

test("an unversioned 'gone' evicts the kept copy, so a later versioned ask cannot serve it unchecked", async () => {
  reset();
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() });
  mode = "gone";
  assert.equal((await ask(null)).status, 404);
  assert.equal(await cachedPhoto(ID), null, "the kept copy was evicted by the unversioned answer (T14-MF5)");
  mode = "down";
  assert.notEqual((await ask()).status, 200, "a later versioned ask does not serve the removed portrait from the cache");
});

test("a fill that started before a removal does not restore the portrait", async () => {
  reset();
  let release; gate = new Promise((res) => { release = res; });
  const pending = ask();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await dropTeamPhoto(ID), true, "the removal lands while the read is in flight");
  release(); gate = null;
  assert.equal((await pending).status, 404, "the in-flight ask answers gone rather than restoring the photo (T14-MF8/DS-14)");
  assert.equal(await cachedPhoto(ID), null, "and nothing was kept");
});

test("a removal landing during an unversioned read answers the photo as gone", async () => {
  reset();
  let release; gate = new Promise((res) => { release = res; });
  const pending = ask(null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await dropTeamPhoto(ID), true, "the removal lands while the unversioned read is in flight");
  release(); gate = null;
  assert.equal((await pending).status, 404, "the post-read removal check runs for unversioned reads too, before serving");
  assert.equal(await cachedPhoto(ID), null, "and nothing was kept");
});

test("Q-3293: the stale fallback re-checks removal — a removal landing during the failed read suppresses it", async () => {
  reset();
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() - PHOTO_CACHE_FRESH_MS - 60_000 });
  mode = "down";
  let release; gate = new Promise((res) => { release = res; });
  const pending = ask();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await dropTeamPhoto(ID), true, "the removal lands while the re-read is in flight");
  release(); gate = null;
  assert.equal((await pending).status, 404, "the stale fallback does not serve the withdrawn photo");
});

test("Q-3293: an unversioned refresh stores no version-null copy, and no unversioned ask is answered from the cache", async () => {
  reset();
  assert.equal(await refreshTeamPhoto(ID, null), "ok", "the unversioned refresh itself succeeds");
  assert.equal(await cachedPhoto(ID), null, "nothing was kept from the unversioned read");
  mode = "down";
  assert.equal((await ask(null)).status, 502, "an unversioned ask is read live, never answered from a kept copy");
});

test("Q-3293: a photo ask that learns the photo is gone purges the team-photo CDN tag", async () => {
  reset();
  const cleared = [];
  usePurger(async (tags) => { cleared.push(...tags); });
  try {
    await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() - PHOTO_CACHE_FRESH_MS - 60_000 });
    mode = "gone";
    assert.equal((await ask()).status, 404);
    assert.ok(cleared.includes("team-photo"), "the team-photo CDN tag was purged on the gone path");
    assert.equal(await cachedPhoto(ID), null, "the kept copy was dropped");
  } finally { usePurger(null); }
});

test("the stale fallback is bounded in age and earns no new CDN lifetime", async () => {
  reset();
  mode = "down";
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() - 7 * 24 * 3600_000 });
  assert.equal((await ask()).status, 502, "a copy past the absolute bound is not served after a failed verification (DS-15)");
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() - PHOTO_CACHE_FRESH_MS - 60_000 });
  const stale = await ask();
  assert.equal(stale.status, 200, "a stale copy inside the bound is still served rather than lost");
  assert.equal(stale.headers.get("netlify-cdn-cache-control"), "no-store", "but it is not handed a fresh public CDN lifetime");
});

test("a sized ask is revalidated against the resized representation, and sized fallbacks Vary on Accept", async () => {
  reset();
  const plain = await ask();
  const etag = plain.headers.get("etag");
  process.env.SITE_ORIGIN = "https://site.test";
  const wasFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(PNG, { headers: { "content-type": "image/png" } });
  try {
    const sized = await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: "image/webp", "if-none-match": etag } }), ID);
    assert.equal(sized.status, 200, "the original's tag does not answer a sized revalidation when a resized copy exists (T14-25)");
    assert.notEqual(sized.headers.get("etag"), etag, "the sized answer carries the resized copy's tag");
    const reval = await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: "image/webp", "if-none-match": sized.headers.get("etag") } }), ID);
    assert.equal(reval.status, 304, "the resized copy's own tag does revalidate");
  } finally { globalThis.fetch = wasFetch; delete process.env.SITE_ORIGIN; }
  const fallback = await teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: "image/webp" } }), ID);
  assert.equal(fallback.status, 200);
  assert.match(fallback.headers.get("vary") || "", /accept/i, "the original-bytes fallback Varies on Accept (T14-26)");
});

test("the resized copy is fetched only from the configured site origin, never the request's", async () => {
  reset();
  process.env.SITE_ORIGIN = "https://site.test";
  const seen = [];
  const wasFetch = globalThis.fetch;
  globalThis.fetch = async (href) => { seen.push(String(href)); return new Response(PNG, { headers: { "content-type": "image/png" } }); };
  try {
    const r = await teamPhoto(new Request(`http://attacker.invalid/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: "image/webp" } }), ID);
    assert.equal(r.status, 200);
    assert.ok(seen.length >= 1, "a resized copy was fetched");
    assert.ok(seen.every((u) => u.startsWith("https://site.test/")), "every variant fetch went to the configured origin (T14-MS2)");
  } finally { globalThis.fetch = wasFetch; delete process.env.SITE_ORIGIN; }
  /* Unconfigured, no variant is fetched at all; the original bytes are the answer. */
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(PNG, { headers: { "content-type": "image/png" } }); };
  try {
    const r = await teamPhoto(new Request(`http://attacker.invalid/api/team-photo/${ID}?v=${VERSION}&w=512`, { headers: { accept: "image/webp" } }), ID);
    assert.equal(r.status, 200);
    assert.equal(calls, 0, "with no configured origin the request's origin is never used");
  } finally { globalThis.fetch = wasFetch; }
});
