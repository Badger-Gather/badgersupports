/* Alumni history on a page draw. With Connect set up, its signed publicAlumniHistory is the source, asked at most
   once inside the five-minute held window below, so a removal in Connect shows on the first draw after the window,
   and every successful read also replaces the record this site keeps
   in the publication store (owner's direction, 3 December 2026: the Connect-fed lists keep a copy to fall back on). A
   failed or invalid read serves that kept record as the history, marked stale; only when no copy has
   ever been kept does a failed read show the unavailable state. Without Connect (the local rig, the tests), the kept
   record in the publication store is read directly. Its reply passes the same publicHistory check a local record does. */
import { noteGet, noteSet } from "./published.mjs";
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
/* What the publication store is known to hold, as JSON. This is tracked apart from
   the held copy: a record is marked persisted only when its store write actually
   lands, so a failed write is retried by a later read instead of being suppressed
   by the held copy's change check. */
let persistedJson = null;
/* One Connect read in flight, shared by every draw that arrives while it runs (the
   oneCatalogue shape in live-content.mjs): concurrent draws after the window expires
   start a single read, and its result lands once, in read order. */
let inFlight = null;
export function forgetAlumni() { held = null; inFlight = null; }

async function readNow(cfg) {
  try {
    const record = cfg ? await fromConnect(cfg) : await noteGet("public-alumni-history");
    if (!record) return { value: emptyHistory(), state: "empty", stale: false, unavailable: false };
    /* Validate before anything is stored or held: an invalid reply is neither written
       to the publication store nor kept in memory, so no later draw can be served —
       or throw on — a record that never passed publicHistory. */
    const result = settled(record);
    // Storage failure must not turn a successful public read into an unavailable service.
    // The kept copy is rewritten only when it changed.
    if (cfg) {
      const json = JSON.stringify(record);
      if (json !== persistedJson) {
        try { await noteSet("public-alumni-history", record); persistedJson = json; } catch { /* not persisted: a later read retries the write */ }
      }
      held = { record, at: Date.now() };
    } else {
      held = { recordJson: JSON.stringify(record), record };
    }
    return result;
  } catch (e) {
    console.error(`public content: alumni history could not be read (${e.code || "error"})`);
    if (cfg) {
      try {
        const kept = await noteGet("public-alumni-history");
        if (kept) return { ...settled(kept), stale: true };
      } catch { /* no kept copy could be read: the unavailable state below stands */ }
    }
    return { value: emptyHistory(), state: "unavailable", stale: true, unavailable: true };
  }
}

export async function alumniNow(config) {
  if (config?.enabled !== true) return { value: emptyHistory(), state: "disabled", stale: false, unavailable: false };
  const cfg = serviceConfigNow();
  if (cfg && held?.record && Date.now() - held.at < FRESH_MS) return settled(held.record);
  if (inFlight) return inFlight;
  const promise = readNow(cfg);
  inFlight = promise;
  try { return await promise; } finally { if (inFlight === promise) inFlight = null; }
}
