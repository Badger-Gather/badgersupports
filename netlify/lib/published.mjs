/* The published revision: every word saved with the edit button, and the page structure, as one numbered document
 * the pages are drawn with (netlify/lib/pages.mjs). A save or structure change that passes its checks publishes the
 * next revision (owner, 24 Oct 2026: "a permitted, valid save publishes"); Refresh now publishes again when the last
 * write failed. The document lives outside the database, so drawing a page never wakes it.
 *
 *   { schema: "bss.revision/1", n, at, by, stamp, edits: { target: words }, sstamp?, structure? }
 *
 * `stamp` is the newest history row the revision holds (content_edit_history.id) and `sstamp` the structure's
 * version (site_structure.id), so a slower save that read before a quicker one never writes over the quicker one's
 * revision. A revision with no structure is drawn as the build's pages. Every revision is kept, under
 * revisions/<n>, so any of them can be brought back (structure.mjs, restoreRevision).
 *
 * The store is a seam: Netlify Blobs when deployed (`@netlify/blobs`, an owner action to install), memory on
 * a laptop and in the tests. With no store, nothing is published and the editor is told so.
 *
 * Publishing is conditional (T14-M19, T14-M20, DS-17): the history entry for a number is written create-only
 * and "current" is replaced only while it still holds the revision this publish read and compared against
 * (the store's etag, via getWithTag/setIf/setNew below), so two publishers who read the same current can
 * never allocate the same number or let the slower one's older snapshot replace the newer one — the loser
 * re-reads and re-decides. The history stamp is read before the words it counts, so a save that lands
 * during a publish is either in the words or ahead of the stamp, never counted as published while omitted.
 */

import { one } from "./db.mjs";
import { revisionEdits } from "./edits.mjs";
import { structureNow } from "./structure.mjs";
import { sameJson } from "../../src/shared/records.mjs";

export const REVISION_SCHEMA = "bss.revision/1";

/* A store keeps JSON documents by key. */
export function memoryStore() {
  const docs = new Map();
  const tags = new Map();
  const etags = new Map();
  let n = 0;
  const put = (key, value) => { docs.set(key, structuredClone(value)); tags.set(key, String((Number(tags.get(key)) || 0) + 1)); etags.set(key, String(++n)); };
  return {
    kind: "memory",
    async get(key) { return docs.has(key) ? structuredClone(docs.get(key)) : null; },
    async set(key, value) { put(key, value); },
    /* The conditional seam publishRevision uses: a tag that changes on every write of the key, a
       replace that lands only while the tag still matches, and a create that lands only while the
       key is absent. Each check-and-write is one synchronous step, so no second writer in this
       process can slip between them. */
    async getWithTag(key) { return docs.has(key) ? { value: structuredClone(docs.get(key)), tag: tags.get(key) } : { value: null, tag: null }; },
    async setIf(key, value, tag) {
      if ((tags.get(key) ?? null) !== tag) return false;
      put(key, value);
      return true;
    },
    async setNew(key, value) {
      if (docs.has(key)) return false;
      put(key, value);
      return true;
    },
    async getEntry(key) { return docs.has(key) ? { value: structuredClone(docs.get(key)), etag: etags.get(key) } : null; },
    /* The check and the write run with no await between them, so a conditional write is
       atomic in this instance: a second writer holding the same etag is refused. */
    async setEntry(key, value, condition = {}) {
      if (condition.onlyIfNew && docs.has(key)) return { modified: false };
      if (condition.onlyIfMatch !== undefined && etags.get(key) !== condition.onlyIfMatch) return { modified: false };
      put(key, value);
      return { modified: true, etag: etags.get(key) };
    },
  };
}

/* Netlify Blobs, deployed. Loaded only there; a missing package is a named failure, never a guess. */
export function blobsStore() {
  let store = null;
  const open = async () => {
    if (store) return store;
    let mod;
    try { mod = await import("@netlify/blobs"); } catch { throw Object.assign(new Error("@netlify/blobs is not installed"), { code: "publish.unavailable" }); }
    store = mod.getStore({ name: "published", consistency: "strong" });
    return store;
  };
  return {
    kind: "blobs",
    async get(key) { return (await open()).get(key, { type: "json" }); },
    async set(key, value) { await (await open()).setJSON(key, value); },
    /* The same conditional seam, on the store's own etags: setJSON with onlyIfMatch / onlyIfNew
       answers { modified }, which is the whole contract publishRevision relies on. */
    async getWithTag(key) {
      const r = await (await open()).getWithMetadata(key, { type: "json" });
      return r ? { value: r.data, tag: r.etag ?? null } : { value: null, tag: null };
    },
    async setIf(key, value, tag) {
      const r = await (await open()).setJSON(key, value, tag ? { onlyIfMatch: tag } : { onlyIfNew: true });
      return !!r?.modified;
    },
    async setNew(key, value) {
      const r = await (await open()).setJSON(key, value, { onlyIfNew: true });
      return !!r?.modified;
    },
    async getEntry(key) {
      const r = await (await open()).getWithMetadata(key, { type: "json" });
      return r ? { value: r.data, etag: r.etag } : null;
    },
    /* Blobs applies the condition itself (onlyIfMatch / onlyIfNew), so the check and the
       write are one atomic operation there too. */
    async setEntry(key, value, condition = {}) {
      const r = await (await open()).setJSON(key, value, condition);
      return { modified: r.modified, etag: r.etag };
    },
  };
}

let store = null;

/* Tests may install their own. The local rig and the tests (LOCAL_DB) keep it in memory; anywhere else it is
   Netlify Blobs, never memory, which each instance would hold apart. */
export function useStore(s) { store = s; }
function current() {
  if (!store) store = process.env.LOCAL_DB ? memoryStore() : blobsStore();
  return store;
}
export const storeKind = () => current().kind;

/* The revision now, read from the store on every call and never held in this instance. A save is published by
   whichever running copy took it; a copy that held an older revision would draw it into a page the CDN has just
   cleared and then keeps for up to 30 minutes. null when nothing was ever published. */
export async function currentRevision() {
  return current().get("current");
}

export const VERSIONS_LIMIT = 50;
/* How long a claimed revision number may stand uncompleted before a later publish
   treats its publisher as gone and recovers the reservation (P19-2). */
export const ABANDONED_RESERVATION_MS = 5 * 60 * 1000;

/* One published revision by number, or null. */
export async function readRevision(n) {
  try { return await current().get(`revisions/${Number(n)}`); } catch (e) { throw Object.assign(new Error(e.message), { code: "publish.unavailable" }); }
}

/* The newest VERSIONS_LIMIT revisions, newest first: { n, at, by, words, structure }. Older
   ones are kept but not listed. `words` counts the saved words the revision carries and
   `structure` says whether it carries a pages/structure change (WF89-88), both from the
   revision record itself, so the list can say how big a step back each version is. */
export async function listRevisions() {
  const top = await currentRevision();
  const out = [];
  for (let n = top?.n || 0; n >= 1 && out.length < VERSIONS_LIMIT; n--) {
    const r = await readRevision(n);
    if (r) out.push({ n: r.n, at: r.at, by: r.by || "", words: Object.keys(r.edits || {}).length, structure: !!r.structure });
  }
  return out;
}

/* Publish every saved word and the structure now as the next revision. Returns { n, at } or throws with code
   publish.unavailable. */
export async function publishRevision(who, { now = new Date() } = {}) {
  const s = current();
  const conditional = typeof s.getWithTag === "function" && typeof s.setIf === "function" && typeof s.setNew === "function";
  for (let attempt = 1; ; attempt++) {
    let was, tag = null;
    try {
      if (conditional) { const r = await s.getWithTag("current"); was = r.value; tag = r.tag; }
      else was = await s.get("current");
    } catch (e) { throw Object.assign(new Error(e.message), { code: "publish.unavailable" }); }
    /* The stamp before the words (T14-M20): a save landing after the stamp is read is either in the
       words this publish carries or ahead of the stamp it records — never, as before, omitted from
       the words while the stamp already counted it as published. */
    const row = await one("SELECT max(id) AS id FROM content_edit_history");
    const stamp = Number(row?.id || 0);
    const { version, doc } = await structureNow();
    const sstamp = Number(version);
    const edits = await revisionEdits(doc);
    // A save that read the words before a later one has nothing newer to say, and the same words are not
    // published twice.
    /* Kept requires the words to match, not only the stamp (Q-3295): a save whose history row
       carries a lower id than a later save's can commit after a publish read the stamp, so that
       publish counted its id in the stamp while its words never reached the revision. A stamp
       alone would then tell every later publish there is nothing new and strand those words;
       a stamp strictly ahead of the rows (a recovered reservation) still keeps, as before. */
    if (was && was.stamp >= stamp && (was.sstamp || 0) >= sstamp && (was.stamp > stamp || sameJson(was.edits || {}, edits))) return { n: was.n, at: was.at, kept: true };
    const revision = { schema: REVISION_SCHEMA, n: (was?.n || 0) + 1, at: now.toISOString(), by: who?.name || "", stamp, edits, ...(sstamp ? { sstamp, structure: doc } : {}) };
    if (!conditional) {
      /* A store with no conditional seam (a test double) keeps the plain write; both real stores —
         memory and Blobs — carry the seam above. */
      try {
        await s.set(`revisions/${revision.n}`, revision);
        await s.set("current", revision);
      } catch (e) {
        throw Object.assign(new Error(e.message), { code: "publish.unavailable" });
      }
      return { n: revision.n, at: revision.at };
    }
    try {
      /* The number is claimed create-only (T14-M19): if another publisher already wrote this number,
         its record stands — ours proceeds only when that record is the same snapshot, otherwise this
         publish starts over from the current that publisher is about to land. */
      if (!(await s.setNew(`revisions/${revision.n}`, revision))) {
        const existing = await s.get(`revisions/${revision.n}`);
        const sameSnapshot = existing && existing.n === revision.n && existing.stamp === revision.stamp
          && (existing.sstamp || 0) === (revision.sstamp || 0) && sameJson(existing.edits, revision.edits)
          && sameJson(existing.structure ?? null, revision.structure ?? null);
        if (sameSnapshot) {
          /* The reserved record IS this snapshot (Q-3295): current moves to that record itself,
             so the revision visitors are drawn from and the record under revisions/<n> stay the
             same document — its own at/by included — never this publish's re-dated copy of it. */
          if (!(await s.setIf("current", existing, tag))) {
            if (attempt >= 50) throw Object.assign(new Error("publish kept racing another publisher"), { code: "publish.unavailable" });
            await new Promise((r) => setTimeout(r, 25));
            continue;
          }
          return { n: existing.n, at: existing.at };
        }
        if (!sameSnapshot) {
          /* The reservation may be abandoned: its publisher claimed the number and died
             before moving "current", so no retry of ours can ever claim the number or
             pass it. A publish lands in well under a second, so a reservation still
             uncompleted long past that bound (ABANDONED_RESERVATION_MS) has no live
             publisher to complete it; a fresher one may merely be paused mid-landing
             and is left to finish, exactly as before. Recover an abandoned reservation
             by completing its publish — "current" moves to the reserved revision, but
             only while it still holds the revision this publish read — and let the loop
             re-decide from there: the kept check above takes the recovered revision
             when it is the newer snapshot, and this publish takes the next number when
             it is not (P19-2). */
          const abandoned = Number.isFinite(Date.parse(existing.at)) && now.getTime() - Date.parse(existing.at) > ABANDONED_RESERVATION_MS;
          if (abandoned) { try { await s.setIf("current", existing, tag); } catch { /* the retry below re-reads either way */ } }
          if (attempt >= 50) throw Object.assign(new Error("publish kept racing another publisher"), { code: "publish.unavailable" });
          await new Promise((r) => setTimeout(r, 25));
          continue;
        }
      }
      /* Current moves only while it still holds the revision read above (DS-17): a publisher who
         landed a newer structure or newer words in between is never overwritten by this older
         snapshot — this publish re-reads, and the kept check above then decides again. */
      if (!(await s.setIf("current", revision, tag))) {
        if (attempt >= 50) throw Object.assign(new Error("publish kept racing another publisher"), { code: "publish.unavailable" });
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
    } catch (e) {
      if (e?.code === "publish.unavailable") throw e;
      throw Object.assign(new Error(e.message), { code: "publish.unavailable" });
    }
    return { n: revision.n, at: revision.at };
  }
}

/* Clearing Netlify's CDN by tag. Deployed: purgeCache from `@netlify/functions` (an owner action to install),
   which needs no token inside a Netlify function. Locally and in the tests it is recorded, nothing more. */
let purger = null;
const purgedHere = [];
export function usePurger(p) { purger = p; }
export const purged = () => purgedHere.slice();
export async function purgeTags(tags) {
  if (purger) return purger(tags);
  if (process.env.LOCAL_DB) { purgedHere.push(...tags); return; }
  let mod;
  try { mod = await import("@netlify/functions"); } catch { throw Object.assign(new Error("@netlify/functions is not installed"), { code: "purge.unavailable" }); }
  await mod.purgeCache({ tags });
}

/* A small note kept beside the revision: the outbox's next due time (deliver.mjs), so a scheduled run with
   nothing to do never wakes the database. */
export const noteGet = (key) => current().get(`notes/${key}`);
export const noteSet = (key, value) => current().set(`notes/${key}`, value);

/* A note read with its store entry, and a note written only over the copy that was read:
   the draw state (lib/draw-state.mjs) refreshes through these, so a save's invalidation
   landing during a refresh is never overwritten by the refresh's older snapshot.
   noteGetEntry returns { value, etag }, or null when the key is confirmed absent; a read
   error throws, never reports as absent. noteSetEntry writes only under the condition
   ({ onlyIfNew } for a confirmed-absent key, { onlyIfMatch: etag, expected } for the copy
   read) and reports { modified }. A store a test installs without the entry API is
   checked by value on a fresh read instead — both production stores take the atomic
   path. */
export async function noteGetEntry(key) {
  const s = current();
  if (typeof s.getEntry === "function") return s.getEntry(`notes/${key}`);
  const value = await s.get(`notes/${key}`);
  return value == null ? null : { value, etag: null };
}
export async function noteSetEntry(key, value, condition = {}) {
  const s = current();
  if (typeof s.setEntry === "function") {
    const { expected, ...cond } = condition;
    return s.setEntry(`notes/${key}`, value, cond);
  }
  let cur;
  try { cur = await s.get(`notes/${key}`); }
  catch { await s.set(`notes/${key}`, value); return { modified: true }; }
  if (condition.onlyIfNew && cur != null) return { modified: false };
  if (condition.onlyIfMatch !== undefined && JSON.stringify(cur) !== JSON.stringify(condition.expected ?? null)) return { modified: false };
  await s.set(`notes/${key}`, value);
  return { modified: true };
}

/* New outbox work exists: empty the next-due note at once, so the scheduled run wakes and
   looks even if the run that should have sent it died first (deliver.mjs runOutbox reads a
   note that says nothing is due as a reason to stay asleep — a submission filed after that
   note was written must not wait behind it). Never throws: the work is already saved, and
   the delivery run after the reply rewrites the note either way. */
export async function spoilOutboxNote() {
  try { await noteSet("outbox-next", { at: 0, kinds: null }); } catch { /* the next delivery run rewrites it */ }
}

/* The search index as last rebuilt at a publish (netlify/lib/search-index.mjs), kept beside the
   revision in the same store: the pages function serves it at /search-index.json, so Search
   follows what a publish changes instead of waiting for the next deploy (workflow audit PF-1,
   PF-3). Nothing is here until the first publish after this arrived; the build's own index
   stands in meanwhile. */
export const searchIndexGet = () => current().get("search-index");
export const searchIndexSet = (doc) => current().set("search-index", doc);

/* The stored index as an entry ({ value, etag }), or null when no index is stored;
   a read error throws, never reports as absent. Stores a test installs without
   getEntry are read plainly and carry no etag. */
export async function searchIndexGetEntry() {
  const s = current();
  if (typeof s.getEntry === "function") return s.getEntry("search-index");
  const value = await s.get("search-index");
  return value == null ? null : { value, etag: undefined };
}

/* Replace the stored index only while the store still holds the entry the caller
   read and judged (P19-30): the revision check and the replacement are one atomic
   step on both production stores, so a newer index landing between a rebuild's
   check and its write is never overwritten by the older rebuild. Returns true
   when the write landed. A store without conditional writes is checked by value
   on a fresh read instead. */
export async function searchIndexSetIf(doc, entry) {
  const s = current();
  if (typeof s.setEntry === "function") {
    if (entry?.etag !== undefined) return (await s.setEntry("search-index", doc, { onlyIfMatch: entry.etag })).modified;
    if (entry == null) return (await s.setEntry("search-index", doc, { onlyIfNew: true })).modified;
  }
  const was = await s.get("search-index");
  if (JSON.stringify(was ?? null) !== JSON.stringify(entry?.value ?? null)) return false;
  await s.set("search-index", doc);
  return true;
}

/* The editors' notes document (lib/notes.mjs): a work record kept beside the revision in the same
   store, never part of one — no note can change what a visitor sees, and publishing neither reads
   nor carries it. */
export const editorNotesGet = () => current().get("editor-notes");
export const editorNotesSet = (doc) => current().set("editor-notes", doc);

/* The notes document read as an entry: the document plus the etag of the copy that was
   read, or null when the key is confirmed absent. A read error throws — it is never
   reported as an absent key (lib/notes.mjs relies on that distinction). Stores a test
   installs without getEntry are read plainly and carry no etag. */
export async function editorNotesRead() {
  const s = current();
  if (typeof s.getEntry === "function") return s.getEntry("editor-notes");
  const value = await s.get("editor-notes");
  return value == null ? null : { value, etag: undefined };
}

/* Write the notes document only if the store still holds the copy the writer read:
   `expected` is { etag } for an existing document or { isNew: true } for a confirmed-absent
   key. Returns true when the write landed, false when another writer landed first.
   A store without conditional writes is checked by version on a fresh read instead —
   the memory and Blobs stores above both take the atomic path. */
export async function editorNotesWrite(next, expected) {
  const s = current();
  if (typeof s.setEntry === "function") {
    if (expected?.etag !== undefined) return (await s.setEntry("editor-notes", next, { onlyIfMatch: expected.etag })).modified;
    if (expected?.isNew) return (await s.setEntry("editor-notes", next, { onlyIfNew: true })).modified;
  }
  const was = await s.get("editor-notes");
  if (expected?.isNew && was != null) return false;
  if ((was?.version ?? 0) !== next.version - 1) return false;
  await s.set("editor-notes", next);
  return true;
}

/* One editor's copied-notes marker (lib/notes.mjs): which notes that editor last copied, in
   what wording. A record per editor under the editor's own key, in the same store — never
   part of a revision, never read by a publish, and never served to a visitor. */
export const editorCopiedGet = (key) => current().get(`editor-notes-copied/${key}`);
export const editorCopiedSet = (key, doc) => current().set(`editor-notes-copied/${key}`, doc);
