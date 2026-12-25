/* The kept team photos (netlify/lib/team-photo-cache.mjs): what a photo ask does with a copy
   whose freshness window has passed, and what happens when the store itself fails. The fill,
   serve and refresh behaviour is covered where it is used (team-live, live-content); this file
   covers the copy store's own edges, with a fictional Connect and no build. */
import test from "node:test";
import assert from "node:assert/strict";
import { useConnect } from "../netlify/lib/connect.mjs";
import { teamPhoto } from "../netlify/lib/live-team.mjs";
import { usePhotoStore, memoryPhotoStore, cachedPhoto, cachePhoto, dropCachedPhoto, photoRemovedAt, PHOTO_CACHE_FRESH_MS } from "../netlify/lib/team-photo-cache.mjs";

const ID = "p" + "a".repeat(24), VERSION = "b".repeat(32), NEWER = "c".repeat(32);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=", "base64");
let mode = "ok", fetches = 0;
const cfg = {
  url: "https://home.badgersupports.org", keyId: "fictional-cache-key", secret: "fictional-cache-secret-32-chars-long",
  fetch: async (href) => {
    const u = new URL(href);
    assert.equal(u.origin, cfg.url); assert.ok(u.pathname.startsWith("/p/"));
    fetches++;
    if (mode === "down") throw new Error("fictional Connect outage");
    if (mode === "gone") return new Response(null, { status: 404 });
    return new Response(PNG, { headers: { "content-type": "image/png" } });
  },
};
const ask = (v = VERSION) => teamPhoto(new Request(`http://site.test/api/team-photo/${ID}?v=${v}`), ID);
function reset(store = memoryPhotoStore()) {
  mode = "ok"; fetches = 0; useConnect(cfg); usePhotoStore(store);
}
test.after(() => { useConnect(null); usePhotoStore(null); });

test("a stale copy is re-read, and served when the re-read fails rather than lost", async () => {
  reset();
  const store = memoryPhotoStore(); usePhotoStore(store);
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() - PHOTO_CACHE_FRESH_MS - 1 });
  mode = "down";
  const stale = await ask();
  assert.equal(stale.status, 200, "a failed re-read serves the kept copy");
  assert.deepEqual(Buffer.from(await stale.arrayBuffer()), PNG);
  assert.equal(fetches, 1, "the re-read was attempted");
  mode = "gone";
  const gone = await ask();
  assert.equal(gone.status, 404, "a re-read that says gone answers 404");
  assert.equal(await cachedPhoto(ID), null, "and drops the kept copy");
});

test("a copy kept under another version is never served for this version", async () => {
  reset();
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() });
  const r = await ask(NEWER);
  assert.equal(r.status, 200);
  assert.equal(fetches, 1, "the new version was read from Connect");
  assert.equal((await cachedPhoto(ID)).version, NEWER, "and is now the copy kept");
});

test("a store that fails is a missed copy, never a failed photo", async () => {
  reset({
    kind: "broken",
    get: async () => { throw new Error("fictional store outage"); },
    set: async () => { throw new Error("fictional store outage"); },
    delete: async () => { throw new Error("fictional store outage"); },
  });
  const errors = []; const was = console.error; console.error = (...a) => errors.push(a.join(" "));
  try {
    const r = await ask();
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
    assert.equal(fetches, 1, "the photo was read live");
  } finally { console.error = was; }
  assert.ok(errors.length >= 1, "the store failure was logged, not hidden");
});

test("Q-3278: the removal marker survives a failed fill, and the copy it suppressed stays suppressed", async () => {
  const inner = memoryPhotoStore();
  let failPhotoSet = false;
  reset({
    kind: "fail-photo-set",
    get: (k) => inner.get(k),
    set: async (k, v) => { if (failPhotoSet && k === ID) throw Object.assign(new Error("fictional set failure"), { code: "store.set" }); return inner.set(k, v); },
    delete: (k) => inner.delete(k),
    clear: () => inner.clear(),
  });
  const keptAt = Date.now() - 60_000;
  await cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: keptAt });
  assert.equal(await dropCachedPhoto(ID), true, "the removal lands");
  /* The removal's delete is simulated as having left the copy behind. */
  await inner.set(ID, { version: VERSION, type: "image/png", body: PNG, at: keptAt });
  assert.equal(await cachedPhoto(ID), null, "the marker suppresses the copy the delete left behind");
  failPhotoSet = true;
  const filled = await cachePhoto(ID, { version: NEWER, type: "image/png", body: PNG, at: Date.now() });
  assert.equal(filled, false, "the fill reports the failed write");
  assert.notEqual(await photoRemovedAt(ID), null, "the marker is still standing after the failed fill");
  assert.equal(await cachedPhoto(ID), null, "the suppressed copy is still not readable");
});

test("Q-3278: a stale concurrent fill cannot overwrite a fresher fill, in either finish order", async () => {
  reset();
  const older = { version: VERSION, type: "image/png", body: Buffer.from("stale-bytes"), at: Date.now() - 10_000 };
  const fresher = { version: NEWER, type: "image/png", body: Buffer.from("fresh-bytes"), at: Date.now() };
  assert.equal(await cachePhoto(ID, fresher), true);
  assert.equal(await cachePhoto(ID, older), false, "the stale fill is refused over the fresher copy");
  assert.deepEqual((await cachedPhoto(ID)).body, Buffer.from("fresh-bytes"), "the fresher copy is still the one kept");

  /* Interleaved: the stale fill is already inside its write when the fresher fill is
     called; the fresher copy must still be the one kept at the end. */
  const inner = memoryPhotoStore();
  let release; const gate = new Promise((res) => { release = res; });
  let gated = true;
  reset({
    kind: "gated-set",
    get: (k) => inner.get(k),
    set: async (k, v) => { if (gated && k === ID) { gated = false; await gate; } return inner.set(k, v); },
    delete: (k) => inner.delete(k),
    clear: () => inner.clear(),
  });
  const stalePending = cachePhoto(ID, older);
  await new Promise((r) => setTimeout(r, 20));
  const freshPending = cachePhoto(ID, fresher);
  release();
  assert.equal(await stalePending, true, "the first fill lands");
  assert.equal(await freshPending, true, "the fresher fill lands after it");
  assert.deepEqual((await cachedPhoto(ID)).body, Buffer.from("fresh-bytes"), "the fresher copy wins the interleave");
});

test("Q-3278: a removal landing during a fill's write drops the fill and keeps the marker", async () => {
  const inner = memoryPhotoStore();
  let release; const gate = new Promise((res) => { release = res; });
  let gated = true;
  reset({
    kind: "gated-photo-set",
    get: (k) => inner.get(k),
    set: async (k, v) => { if (gated && k === ID) { gated = false; await gate; } return inner.set(k, v); },
    delete: (k) => inner.delete(k),
    clear: () => inner.clear(),
  });
  const fillAt = Date.now();
  const pending = cachePhoto(ID, { version: VERSION, type: "image/png", body: PNG, at: fillAt });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await dropCachedPhoto(ID), true, "the removal lands while the fill is writing");
  release();
  assert.equal(await pending, false, "the fill reports suppression instead of resurrecting the photo");
  assert.equal(await cachedPhoto(ID), null, "nothing of the removed photo is kept");
  assert.notEqual(await photoRemovedAt(ID), null, "the marker is still standing");
});

test("Q-3296: an unreadable removal marker is treated as a standing marker, never as absent", async () => {
  const inner = memoryPhotoStore();
  await inner.set(ID, { version: VERSION, type: "image/png", body: PNG, at: Date.now() });
  reset({
    kind: "marker-unreadable",
    get: async (k) => { if (k.endsWith(":gone")) throw Object.assign(new Error("fictional marker read failure"), { code: "store.get" }); return inner.get(k); },
    set: (k, v) => inner.set(k, v),
    delete: (k) => inner.delete(k),
    clear: () => inner.clear(),
  });
  assert.equal(await cachedPhoto(ID), null, "the kept copy is not served while its marker is unreadable");
  assert.equal(await cachePhoto(ID, { version: NEWER, type: "image/png", body: PNG, at: Date.now() }), false, "a fill is not kept while the marker is unreadable");
  assert.equal((await inner.get(ID)).version, VERSION, "the fill did not overwrite the kept copy");

  /* The same store with a readable, absent marker behaves exactly as before. */
  reset();
  assert.equal(await photoRemovedAt(ID), null, "a confirmed absent marker still answers null");
});

test("P19-5: a failed cache read logs the error's code only, never its message", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../netlify/lib/team-photo-cache.mjs", import.meta.url), "utf8");
  for (const line of src.split("\n")) if (line.includes("console.error")) assert.ok(!line.includes(".message"), `a cache failure log carries no error message: ${line.trim()}`);
});
