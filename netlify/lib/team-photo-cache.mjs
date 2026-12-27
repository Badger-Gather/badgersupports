/* The public site's own copies of the team photos (owner's direction, 23 November 2026: "instead
 * of loading the images from Connect, could we instead cache them on the website, and Connect
 * just refreshes them or adds this one? I still want instant updates when somebody changes
 * something on Connect.").
 *
 * Until this module, every portrait answer was fetched from Connect on the spot: the full
 * original upload crossed from Connect for every view, and even for a revalidation that ended
 * in a bodyless 304, because the tag is computed from the current bytes (live-team.mjs). A page
 * with a dozen portraits cost a dozen Connect round trips and the whole weight of every original
 * before it could finish loading.
 *
 * What is kept here is the validated original of one person's current photo, under their upload
 * id and the version Connect gave that upload. The roster is still read from Connect on every
 * page draw (live-content.mjs), so the page only ever links the current version of a photo:
 *
 *   a changed photo arrives under a new version, so its address is new, the copy kept here is
 *     not used for it, and the new bytes are fetched and kept on first view — no publish, no
 *     waiting for the freshness window below;
 *   a photo Connect is told about through the refresh door (live-content.mjs,
 *     teamPhotoRefreshResponse) is replaced or dropped the moment the call arrives;
 *   a copy whose version matches but whose freshness window has passed is read from Connect
 *     again before it is served, and a Connect answer of "not there" drops the copy — so a
 *     removal or opt-out that arrives by neither route still takes effect within the window.
 *
 * The window is thirty minutes, the same bound the Wall's moderated notes are held to
 * (live-content.mjs, WALL_FALLBACK_MS): personal content is never held here indefinitely.
 * An unversioned ask is never answered from here at all: it names no version to match, so it
 * keeps the old behaviour of a live read every time.
 *
 * The store is a seam, like the published revision's (published.mjs): Netlify Blobs when
 * deployed, memory on a laptop and in the tests. A store failure on a read or a fill is a
 * missed copy, never a failed photo: the caller falls back to reading Connect, exactly as
 * the site behaved before anything was kept. A failed DROP is different (Q-1480): it is
 * reported to the caller, because a removal that silently did not happen leaves a withdrawn
 * portrait public.
 *
 * Failure logs here name only an error's code, never its message: a store error's
 * message can carry the store's own addressing and entry details, which are not this
 * site's to print (P19-5, P19-6, P19-7). */

export const PHOTO_CACHE_FRESH_MS = 30 * 60 * 1000;
/* The absolute bound on serving a kept copy after Connect could not be read (DS-15):
   past a day, a kept portrait is never answered from here, however it got here. */
export const PHOTO_CACHE_MAX_MS = 24 * 60 * 60 * 1000;
const STORE_NAME = "team-photos";
/* A removal leaves a marker under this key in the same store (Q-1480): the marker is the
   barrier a fill that started before the removal must not cross, and the reason a copy a
   failed deletion left behind is still never served. A fill that starts after the removal
   clears it. */
const goneKey = (id) => `${id}:gone`;

/* A store keeps one validated photo per upload id:
   { version: string|null, type, body: Buffer, at: epoch ms }. */
export function memoryPhotoStore() {
  const docs = new Map();
  return {
    kind: "memory",
    async get(key) { const v = docs.get(key); return v ? { ...v, body: Buffer.from(v.body) } : null; },
    async set(key, value) { docs.set(key, { ...value, body: Buffer.from(value.body) }); },
    async delete(key) { docs.delete(key); },
    clear() { docs.clear(); },
  };
}

/* Netlify Blobs, deployed. Loaded only there; a missing package is a named failure the callers
   above turn into a missed copy, never a guess. The bytes are the value; the version, type and
   time ride in the entry's metadata, as strings. */
export function blobsPhotoStore() {
  let store = null;
  const open = async () => {
    if (store) return store;
    let mod;
    try { mod = await import("@netlify/blobs"); } catch { throw Object.assign(new Error("@netlify/blobs is not installed"), { code: "publish.unavailable" }); }
    store = mod.getStore({ name: STORE_NAME, consistency: "strong" });
    return store;
  };
  return {
    kind: "blobs",
    async get(key) {
      const r = await (await open()).getWithMetadata(key, { type: "arrayBuffer" });
      if (!r?.data) return null;
      const m = r.metadata || {};
      return { version: m.version ? String(m.version) : null, type: String(m.type || ""), body: Buffer.from(r.data), at: Number(m.at) || 0 };
    },
    async set(key, value) {
      const body = Buffer.from(value.body);
      await (await open()).set(key, body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
        { metadata: { version: value.version || "", type: value.type, at: String(value.at) } });
    },
    async delete(key) { await (await open()).delete(key); },
  };
}

let store = null;

/* Tests may install their own. The local rig and the tests (LOCAL_DB) keep copies in memory;
   anywhere else it is Netlify Blobs, never memory, which each instance would hold apart. */
export function usePhotoStore(s) { store = s; }
function current() {
  if (!store) store = process.env.LOCAL_DB ? memoryPhotoStore() : blobsPhotoStore();
  return store;
}
export const photoStoreKind = () => current().kind;

/* The removal marker for one upload id: the time the removal landed, or null when there is
   none — or when the store cannot be read, which the caller treats the same way. */
export async function photoRemovedAt(id) {
  try { const m = await current().get(goneKey(id)); return m ? Number(m.at) || 0 : null; } catch { return null; }
}

/* The marker entry itself, or null when there is confirmed none. A read error throws:
   the callers decide what failing closed means on their path, and none of them may
   mistake an unreadable marker for an absent one (Q-3296). */
async function removalMarker(id) {
  return current().get(goneKey(id));
}

/* The copy kept for one upload id, or null when there is none — or when the store cannot be
   read, which the caller treats the same way. A copy a removal predates is no copy at all:
   the marker suppresses it even when the removal's delete failed (T14-MF7/DS-24). */
export async function cachedPhoto(id) {
  try {
    const entry = await current().get(id);
    if (!entry) return null;
    const marker = await removalMarker(id);
    return marker && Number(marker.at) >= Number(entry.at) ? null : entry;
  } catch (e) { console.error(`team photo cache: a kept copy could not be read (${e.code || "error"}); reading Connect instead`); return null; }
}

/* Keep a validated photo; the entry's `at` is when its read from Connect STARTED. Returns
   false when a removal that landed after that start suppresses the fill (T14-MF8/DS-14) or
   the store refuses the write; a failure is logged either way, never hidden. A fill whose
   read started at or after the removal is the fresher evidence — a photo restored or
   replaced — so it clears the marker and keeps the copy as usual. (The asymmetry with
   cachedPhoto's >= is deliberate: a marker still standing over an entry means no
   post-removal fill has cleared it, while a fill arriving with the marker's own timestamp
   cannot be ordered against it and is trusted, because it was validated by Connect.) */
/* Fills for one upload id run one at a time, in the order they were called: two fills
   racing in this process cannot interleave their checks and writes, so the later check
   always sees the earlier fill's committed copy. */
const fillChains = new Map();
export function cachePhoto(id, entry) {
  const run = (fillChains.get(id) || Promise.resolve()).then(() => cachePhotoNow(id, entry));
  const tracked = run.catch(() => {});
  fillChains.set(id, tracked);
  tracked.finally(() => { if (fillChains.get(id) === tracked) fillChains.delete(id); });
  return run;
}

async function cachePhotoNow(id, entry) {
  try {
    let marker = await removalMarker(id);
    if (marker && Number(marker.at) > Number(entry.at)) { console.error("team photo cache: a fill that started before a removal was not kept"); return false; }
    /* A fresher copy is already kept: a stale fill finishing late must not overwrite it. */
    const existing = await current().get(id);
    if (existing && Number(existing.at) > Number(entry.at)) { console.error("team photo cache: a stale fill was not kept over a fresher copy"); return false; }
    /* The removal state is read again immediately before the write commits: a removal
       that landed while this fill was being checked suppresses it here, not on some
       later read. */
    marker = await removalMarker(id);
    if (marker && Number(marker.at) > Number(entry.at)) { console.error("team photo cache: a fill that started before a removal was not kept"); return false; }
    await current().set(id, entry);
    /* A removal that landed during the write itself: the marker stands after this
       fill's start, so the copy just written is dropped again and the fill reports
       suppression. The marker is cleared only once the fill has actually landed —
       never before it — so a failed write leaves the barrier standing. */
    marker = await removalMarker(id);
    if (marker && Number(marker.at) > Number(entry.at)) {
      try { await current().delete(id); } catch { /* the marker still suppresses the copy on every read */ }
      console.error("team photo cache: a fill that started before a removal was not kept");
      return false;
    }
    if (marker) { try { await current().delete(goneKey(id)); } catch { /* the marker check runs on every read */ } }
    return true;
  } catch (e) { console.error(`team photo cache: a copy could not be kept (${e.code || "error"})`); return false; }
}

/* Drop one person's copy (a removal, an opt-out, a refresh that found nothing). The removal
   marker is written first, so a copy the delete then fails to remove is still suppressed on
   every read. Returns true only when the copy is gone or suppressed; a failure that leaves
   it live is reported to the caller, never swallowed (T14-MF7/DS-24). */
export async function dropCachedPhoto(id) {
  let marked = false, deleted = false;
  try { await current().set(goneKey(id), { version: null, type: "", body: Buffer.alloc(0), at: Date.now() }); marked = true; }
  catch (e) { console.error(`team photo cache: a removal could not be marked (${e.code || "error"})`); }
  try { await current().delete(id); deleted = true; }
  catch (e) { console.error(`team photo cache: a copy could not be dropped (${e.code || "error"})`); }
  return marked || deleted;
}

/* This copy forgets everything it keeps. Tests start each case with nothing kept. */
export function forgetPhotoCache() {
  if (store && typeof store.clear === "function") store.clear();
}
