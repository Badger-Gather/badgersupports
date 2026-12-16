/* Alumni history on a page draw. With Connect set up, its signed publicAlumniHistory is the source, asked at most
   once inside the five-minute held window below, so a removal in Connect shows on the first draw after the window,
   and every successful read also replaces the record this site keeps
   in the publication store (owner's direction, 3 December 2026: the Connect-fed lists keep a copy to fall back on). A
   failed or invalid read serves that kept record as the history, with no unavailable message; only when no copy has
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
export function forgetAlumni() { held = null; }

export async function alumniNow(config) {
  if (config?.enabled !== true) return { value: emptyHistory(), state: "disabled", stale: false, unavailable: false };
  const cfg = serviceConfigNow();
  if (cfg && held?.record && Date.now() - held.at < FRESH_MS) return settled(held.record);
  try {
    const record = cfg ? await fromConnect(cfg) : await noteGet("public-alumni-history");
    if (!record) return { value: emptyHistory(), state: "empty", stale: false, unavailable: false };
    // Storage failure must not turn a successful public read into an unavailable service.
    // The kept copy is rewritten only when it changed.
    if (cfg && JSON.stringify(record) !== held?.recordJson) await noteSet("public-alumni-history", record).catch(() => {});
    held = cfg ? { recordJson: JSON.stringify(record), record, at: Date.now() } : { recordJson: JSON.stringify(record) };
    return settled(record);
  } catch (e) {
    console.error(`public content: alumni history could not be read (${e.code || "error"})`);
    if (cfg) {
      try {
        const kept = await noteGet("public-alumni-history");
        if (kept) return settled(kept);
      } catch { /* no kept copy could be read: the unavailable state below stands */ }
    }
    return { value: emptyHistory(), state: "unavailable", stale: true, unavailable: true };
  }
}
