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
  const etags = new Map();
  let n = 0;
  const copy = (v) => ({ ...v, body: Buffer.from(v.body) });
  const put = (key, value) => { docs.set(key, copy(value)); etags.set(key, String(++n)); };
  return {
    kind: "memory",
    async get(key) { const v = docs.get(key); return v ? copy(v) : null; },
    async set(key, value) { put(key, value); },
    async delete(key) { docs.delete(key); etags.delete(key); },
    /* The conditional seam the fill relies on: an entry read carries a tag that changes
       on every write of its key, and a replace or delete lands only while the tag still
       matches. Each check-and-write is one synchronous step, so no second writer in
       this process can slip between them. */
    async getEntry(key) { return docs.has(key) ? { value: copy(docs.get(key)), etag: etags.get(key) } : null; },
    async setEntry(key, value, condition = {}) {
      if (condition.onlyIfNew && docs.has(key)) return { modified: false };
      if (condition.onlyIfMatch !== undefined && etags.get(key) !== condition.onlyIfMatch) return { modified: false };
      put(key, value);
      return { modified: true, etag: etags.get(key) };
    },
    async deleteEntry(key, condition = {}) {
      if (condition.onlyIfNew && docs.has(key)) return { modified: false };
      if (condition.onlyIfMatch !== undefined && etags.get(key) !== condition.onlyIfMatch) return { modified: false };
      if (!docs.has(key)) return { modified: false };
      docs.delete(key); etags.delete(key);
      return { modified: true };
    },
    clear() { docs.clear(); etags.clear(); },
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
  const read = (r) => {
    if (!r?.data) return null;
    const m = r.metadata || {};
    return { version: m.version ? String(m.version) : null, type: String(m.type || ""), body: Buffer.from(r.data), at: Number(m.at) || 0 };
  };
  const bytes = (value) => { const body = Buffer.from(value.body); return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength); };
  const meta = (value) => ({ version: value.version || "", type: value.type, at: String(value.at) });
  return {
    kind: "blobs",
    async get(key) { return read(await (await open()).getWithMetadata(key, { type: "arrayBuffer" })); },
    async set(key, value) { await (await open()).set(key, bytes(value), { metadata: meta(value) }); },
    async delete(key) { await (await open()).delete(key); },
    /* The same conditional seam, on the store's own etags: a conditional set is one
       atomic operation there. The store offers no conditional delete, so deleteEntry
       re-reads the entry and deletes only while it still matches the copy read. */
    async getEntry(key) {
      const r = await (await open()).getWithMetadata(key, { type: "arrayBuffer" });
      const value = read(r);
      return value ? { value, etag: r.etag } : null;
    },
    async setEntry(key, value, condition = {}) {
      const r = await (await open()).set(key, bytes(value), { metadata: meta(value), ...condition });
      return { modified: r.modified, etag: r.etag };
    },
    async deleteEntry(key, condition = {}) {
      const s = await open();
      const r = await s.getWithMetadata(key, { type: "arrayBuffer" });
      if (!r?.data) return { modified: false };
      if (condition.onlyIfMatch !== undefined && r.etag !== condition.onlyIfMatch) return { modified: false };
      await s.delete(key);
      return { modified: true };
    },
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

/* The removal marker for one upload id: the time the removal landed, null when there is
   confirmed none, or undefined when the store cannot be read. Unknown is never reported
   as absent: a caller deciding whether a kept copy may be served must refuse it while
   the marker state is unknown. */
export async function photoRemovedAt(id) {
  try { const m = await removalMarker(id); return m ? Number(m.at) || 0 : null; } catch { return undefined; }
}

/* The marker entry itself, or null when there is confirmed none. A read error throws:
   the callers decide what failing closed means on their path, and none of them may
   mistake an unreadable marker for an absent one (Q-3296). */
async function removalMarker(id) {
  return current().get(goneKey(id));
}

/* An entry read with its store tag ({ value, etag }), or null when the key is confirmed
   absent; a read error throws, never reports as absent. A store a test installs without
   the entry API is read plainly and its entries carry no tag. */
async function photoGetEntry(key) {
  const s = current();
  if (typeof s.getEntry === "function") return s.getEntry(key);
  const value = await s.get(key);
  return value == null ? null : { value, etag: undefined };
}

const samePhotoValue = (a, b) => a == null || b == null ? a == null && b == null
  : a.version === b.version && a.type === b.type && Number(a.at) === Number(b.at) && Buffer.from(a.body).equals(Buffer.from(b.body));

/* Replace the entry at a key only while the store still holds the entry that was read
   and compared ({ onlyIfNew } for a confirmed-absent key, { onlyIfMatch } for the copy
   read), so a writer in another instance landing between the comparison and the write
   is never overwritten by this one. Returns { modified, etag } for the copy written.
   A store without conditional writes is checked by value on a fresh read instead —
   both production stores take the atomic path. */
async function photoSetEntry(key, value, entry) {
  const s = current();
  if (typeof s.setEntry === "function") {
    if (entry?.etag !== undefined) return s.setEntry(key, value, { onlyIfMatch: entry.etag });
    if (entry == null) return s.setEntry(key, value, { onlyIfNew: true });
  }
  const cur = await s.get(key);
  if (!samePhotoValue(cur ?? null, entry?.value ?? null)) return { modified: false, etag: undefined };
  await s.set(key, value);
  return { modified: true, etag: undefined };
}

/* Delete the entry at a key only while the store still holds the entry that was read:
   a newer entry landing after the read is left standing. Returns true when the entry
   read is gone. A store without conditional deletes is checked by value on a fresh
   read instead. */
async function photoDeleteEntry(key, entry) {
  if (entry == null) return true;
  const s = current();
  if (typeof s.deleteEntry === "function" && entry.etag !== undefined) {
    return (await s.deleteEntry(key, { onlyIfMatch: entry.etag })).modified;
  }
  const cur = await s.get(key);
  if (!samePhotoValue(cur ?? null, entry.value ?? null)) return false;
  await s.delete(key);
  return true;
}

/* The marker as an entry, for the conditional cleanup in the fill below. */
async function removalMarkerEntry(id) {
  return photoGetEntry(goneKey(id));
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
    let markerEntry = await removalMarkerEntry(id);
    if (markerEntry && Number(markerEntry.value.at) > Number(entry.at)) { console.error("team photo cache: a fill that started before a removal was not kept"); return false; }
    /* A fresher copy is already kept: a stale fill finishing late must not overwrite it. */
    const existingEntry = await photoGetEntry(id);
    if (existingEntry && Number(existingEntry.value.at) > Number(entry.at)) { console.error("team photo cache: a stale fill was not kept over a fresher copy"); return false; }
    /* The removal state is read again immediately before the write commits: a removal
       that landed while this fill was being checked suppresses it here, not on some
       later read. */
    markerEntry = await removalMarkerEntry(id);
    if (markerEntry && Number(markerEntry.value.at) > Number(entry.at)) { console.error("team photo cache: a fill that started before a removal was not kept"); return false; }
    /* The replacement is conditional on the entry just compared: a copy landing from
       another instance between the comparison and the write is never overwritten by
       this fill. A refused write still counts as kept when the copy now standing is
       at least as fresh as this fill — that copy is the fresher evidence. */
    const written = await photoSetEntry(id, entry, existingEntry);
    let keptEntry = written.modified ? { value: entry, etag: written.etag } : null;
    if (!written.modified) {
      const now = await photoGetEntry(id);
      if (!now || Number(now.value.at) < Number(entry.at)) { console.error("team photo cache: a fill was not kept over a copy that changed while it was being kept"); return false; }
      keptEntry = null;
    }
    /* A removal that landed during the write itself: the marker stands after this
       fill's start, so the copy just written is dropped again — conditionally, so a
       copy another fill has since landed is left standing — and the fill reports
       suppression. The marker is cleared only once the fill has actually landed —
       never before it — so a failed write leaves the barrier standing. */
    markerEntry = await removalMarkerEntry(id);
    if (markerEntry && Number(markerEntry.value.at) > Number(entry.at)) {
      if (keptEntry) { try { await photoDeleteEntry(id, keptEntry); } catch { /* the marker still suppresses the copy on every read */ } }
      console.error("team photo cache: a fill that started before a removal was not kept");
      return false;
    }
    /* The marker this fill read is cleared, conditionally on it still being
       that marker, and the clear is verified: the store offers no conditional
       delete, so the entry is re-read immediately before the delete and read
       again after it. A removal that lands during the clear leaves a marker
       this fill must not clear — one newer than the fill suppresses it: the
       copy just kept is dropped again and the fill reports suppression, the
       same end as a removal read before the write. A marker no newer than
       the fill that replaces the cleared one is cleared in its turn. */
    if (markerEntry) {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const fresh = await removalMarkerEntry(id);
          if (!fresh) break;
          if (Number(fresh.value.at) > Number(entry.at)) {
            if (keptEntry) { try { await photoDeleteEntry(id, keptEntry); } catch { /* the marker still suppresses the copy on every read */ } }
            console.error("team photo cache: a fill that started before a removal was not kept");
            return false;
          }
          if (!(await photoDeleteEntry(goneKey(id), fresh))) continue;
          const after = await removalMarkerEntry(id);
          if (!after) break;
          if (Number(after.value.at) > Number(entry.at)) {
            if (keptEntry) { try { await photoDeleteEntry(id, keptEntry); } catch { /* the marker still suppresses the copy on every read */ } }
            console.error("team photo cache: a fill that started before a removal was not kept");
            return false;
          }
        }
      } catch { /* the marker check runs on every read */ }
    }
    return true;
  } catch (e) { console.error(`team photo cache: a copy could not be kept (${e.code || "error"})`); return false; }
}

/* Drop one person's copy (a removal, an opt-out, a refresh that found nothing). The removal
   marker is written first, so a copy the delete then fails to remove is still suppressed on
   every read. Returns true only when the marker was written: a deleted copy alone is not
   a completed removal, because a fill that started before the removal could re-cache the
   photo with no marker standing to suppress it. A failure that leaves the copy live is
   reported to the caller, never swallowed (T14-MF7/DS-24). */
export async function dropCachedPhoto(id) {
  let marked = false;
  try {
    /* The marker's time is a barrier later fills are judged against, so it
       must never move backwards: an older removal whose write lands after a
       newer one — a delayed retry, a skewed clock — would reopen the window
       the newer removal closed and let a fill that started before it through.
       The write is conditional on the marker read, carries the newest time
       of the two, and is retried against whatever marker then stands. */
    for (let attempt = 0; attempt < 3 && !marked; attempt++) {
      const entry = await removalMarkerEntry(id);
      const now = Date.now();
      if (entry && Number(entry.value.at) >= now) { marked = true; break; }
      const value = { version: null, type: "", body: Buffer.alloc(0), at: Math.max(now, Number(entry?.value?.at) || 0) };
      marked = (await photoSetEntry(goneKey(id), value, entry)).modified;
    }
    if (!marked) {
      const existing = await removalMarker(id).catch(() => null);
      await current().set(goneKey(id), { version: null, type: "", body: Buffer.alloc(0), at: Math.max(Date.now(), Number(existing?.at) || 0) });
      marked = true;
    }
  }
  catch (e) { console.error(`team photo cache: a removal could not be marked (${e.code || "error"})`); }
  try { await current().delete(id); }
  catch (e) { console.error(`team photo cache: a copy could not be dropped (${e.code || "error"})`); }
  return marked;
}

/* Forget one kept copy without recording a removal: the copy is deleted,
   conditionally on the entry read, and no marker is written — the photo is
   not gone, only no longer kept, so the next ask reads Connect again. Used
   when a refresh has read the current photo without learning its version:
   the versioned copy it supersedes must not stand to be served as current.
   Returns true when no copy stands afterwards. */
export async function invalidateCachedCopy(id) {
  try {
    const entry = await photoGetEntry(id);
    if (!entry) return true;
    return await photoDeleteEntry(id, entry);
  } catch (e) { console.error(`team photo cache: a copy could not be forgotten (${e.code || "error"})`); return false; }
}

/* This copy forgets everything it keeps. Tests start each case with nothing kept. */
export function forgetPhotoCache() {
  if (store && typeof store.clear === "function") store.clear();
}
