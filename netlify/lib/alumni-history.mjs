/* Alumni history on a page draw. With Connect set up, its signed publicAlumniHistory is the source, asked at most
   once inside the five-minute held window below, so a removal in Connect shows on the first draw after the window,
   and every successful read also replaces the record this site keeps
   in the publication store (owner's direction, 3 December 2026: the Connect-fed lists keep a copy to fall back on). A
   failed or invalid read serves that kept record as the history, marked stale; only when no copy has
   ever been kept does a failed read show the unavailable state. Without Connect (the local rig, the tests), the kept
   record in the publication store is read directly. Its reply passes the same publicHistory check a local record does. */
import { noteGet, noteSet, noteGetEntry, noteSetEntry } from "./published.mjs";
import { call, serviceConfigNow } from "./connect.mjs";
import { publicHistory, emptyHistory, ALUMNI_SCHEMA } from "../../src/shared/alumni-history.mjs";

async function fromConnect(cfg) {
  const reply = await call(cfg, { action: "publicAlumniHistory" });
  if (reply.schema !== ALUMNI_SCHEMA || !Array.isArray(reply.groups)) throw Object.assign(new Error("Unexpected alumni history"), { code: "connect.bad-reply" });
  // Before the first save Connect answers groups:[] with no approval or revision: nothing is published yet.
  return reply.approved === undefined && !reply.groups.length ? null : reply;
}

const settled = record => {
  const value = publicHistory(record);
  return { value, state: value.groups.some(g => g.people.length) ? "ready" : "empty", stale: false, unavailable: false };
};

/* The held window (owner's ruling, 14 December 2026): five minutes, the window the
   other catalogues keep (SHARED_FRESH_MS in live-content.mjs). Inside it a successful
   Connect read is answered from the copy held here, so a draw no longer asks Connect —
   or wakes its database — on every turn; a removal shows on the first draw after the
   window, and the page's CDN holding bounds a scan's reach as it always did. The
   window covers Connect reads only: without Connect the kept record is read from the
   store on every call, exactly as before. The kept copy below is rewritten only when
   the record changed. */
const FRESH_MS = 5 * 60_000;
let held = null;
/* One Connect read in flight, shared by every draw that arrives while it runs (the
   oneCatalogue shape in live-content.mjs): concurrent draws after the window expires
   start a single read, and its result lands once, in read order. */
let inFlight = null;
/* A read's generation: forgetAlumni (the Refresh path, through forgetShared in
   live-content.mjs) bumps it, so a read that was in flight across a refresh is
   discarded on landing — neither held nor persisted — instead of putting back what
   the refresh cleared (P19-12). */
let readGen = 0;
/* The last read's outcome when it carried no record to hold: an empty answer
   (nothing published yet) or a failure. Those outcomes are held for the same
   window as a record (P19-41), so a draw inside the window does not ask Connect —
   and wake its database — again on every turn for an answer that cannot have
   changed the page. */
let heldResult = null;
export function forgetAlumni() { held = null; inFlight = null; heldResult = null; readGen++; }

async function readNow(cfg) {
  const gen = readGen;
  try {
    /* The kept record's store entry is read before the upstream read: the skip
       decision below is judged against the copy the shared store actually
       holds — never against what this instance remembers writing, which
       another instance's write or removal would silently falsify — and the
       replacement is conditioned on that same entry. A read error leaves the
       entry unknown, and the write then falls back to the plain set. */
    let entry = null, entryOk = true;
    if (cfg) { try { entry = await noteGetEntry("public-alumni-history"); } catch { entryOk = false; } }
    const record = cfg ? await fromConnect(cfg) : await noteGet("public-alumni-history");
    if (!record) {
      const result = { value: emptyHistory(), state: "empty", stale: false, unavailable: false };
      if (cfg && gen === readGen) heldResult = { result, at: Date.now() };
      return result;
    }
    /* Validate before anything is stored or held: an invalid reply is neither written
       to the publication store nor kept in memory, so no later draw can be served —
       or throw on — a record that never passed publicHistory. */
    const result = settled(record);
    if (gen !== readGen) return result; // superseded by a refresh while reading: serve this draw, keep nothing
    // Storage failure must not turn a successful public read into an unavailable service.
    // The kept copy is rewritten only when the copy in the shared store differs from
    // this record; a write the store refuses — including a conditional write refused
    // because another copy landed during the read — is retried by a later read, whose
    // own entry read sees the copy that now stands.
    if (cfg) {
      const json = JSON.stringify(record);
      const keptJson = entryOk && entry ? JSON.stringify(entry.value) : null;
      if (!entryOk || json !== keptJson) {
        try {
          if (!entryOk) await noteSet("public-alumni-history", record);
          else await noteSetEntry("public-alumni-history", record, entry ? { onlyIfMatch: entry.etag, expected: entry.value } : { onlyIfNew: true });
        } catch { /* not persisted: a later read retries the write */ }
      }
      if (gen !== readGen) return result;
      held = { record, at: Date.now() };
      heldResult = { result, at: Date.now() };
    } else {
      held = { recordJson: JSON.stringify(record), record };
    }
    return result;
  } catch (e) {
    console.error(`public content: alumni history could not be read (${e.code || "error"})`);
    let result = { value: emptyHistory(), state: "unavailable", stale: true, unavailable: true };
    if (cfg) {
      try {
        const kept = await noteGet("public-alumni-history");
        if (kept) result = { ...settled(kept), stale: true };
      } catch { /* no kept copy could be read: the unavailable state below stands */ }
    }
    if (cfg && gen === readGen) heldResult = { result, at: Date.now() };
    return result;
  }
}

export async function alumniNow(config) {
  if (config?.enabled !== true) return { value: emptyHistory(), state: "disabled", stale: false, unavailable: false };
  const cfg = serviceConfigNow();
  if (cfg && held?.record && Date.now() - held.at < FRESH_MS) return settled(held.record);
  if (cfg && heldResult && Date.now() - heldResult.at < FRESH_MS) return heldResult.result;
  if (inFlight) return inFlight;
  const promise = readNow(cfg);
  inFlight = promise;
  try { return await promise; } finally { if (inFlight === promise) inFlight = null; }
}
