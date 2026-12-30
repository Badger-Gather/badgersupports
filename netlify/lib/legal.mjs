/* The website's legal documents, published in Connect (its publicLegalDocuments, signed like every server call).
 *
 * legalNow() answers { id: { id, title, version, sha256, words, publishedAt } } for each document Connect has published,
 * or null when there is no answer to give. A document whose fingerprint does not match its words is dropped: the
 * fingerprint is what a person agrees to, so a mismatched one could never be agreed to.
 *
 * Read at most once every five minutes per instance, once the kept copy is stored; a read whose kept copy
 * could not be stored is retried a minute later. A good answer is also kept in the publication store, and a failed read
 * falls back to it: these are published public words, not anyone's record. With neither, the answer is null and
 * callers fall back on their own (the privacy page keeps the site's words; a form asking for an agreement stays shut).
 */
import { call, serviceConfigNow, sha256Hex } from "./connect.mjs";
import { noteGet, noteSet, noteGetEntry, noteSetEntry } from "./published.mjs";

export const LEGAL_SCHEMA = "bss.legal-documents/1";
export const LEGAL_DOC_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const FRESH_MS = 5 * 60_000;
/* A read whose kept copy was not stored, and a fallback answer, are held for
   only a minute: the next read after that retries the store write (T14-32)
   or Connect, instead of waiting out the five-minute window. */
const RETRY_MS = 60_000;
const STORE = "public-legal-documents";
let held = { until: 0, value: undefined, source: "" };

/* A read's generation: forgetLegal (the Refresh path) bumps it, so a read that was
   in flight across a refresh is not held when it lands. */
let legalGen = 0;
export function forgetLegal() { held = { until: 0, value: undefined, source: "" }; legalFlight = null; legalGen++; }

export function legalDocuments(reply) {
  if (!reply || reply.schema !== LEGAL_SCHEMA || !Array.isArray(reply.documents)) throw Object.assign(new Error("Unexpected legal documents"), { code: "connect.bad-reply" });
  const out = {};
  for (const d of reply.documents) {
    if (!d || !LEGAL_DOC_RE.test(String(d.id)) || Object.hasOwn(out, d.id) || !Number.isInteger(d.version) || d.version < 1) continue;
    if (typeof d.words !== "string" || typeof d.title !== "string" || !d.title.trim() || sha256Hex(Buffer.from(d.words, "utf8")) !== d.sha256) continue;
    out[d.id] = { id: d.id, title: d.title.trim(), version: d.version, sha256: d.sha256, words: d.words, publishedAt: typeof d.publishedAt === "string" ? d.publishedAt : "" };
  }
  return out;
}

/* The one legal-document read in flight, shared by every concurrent caller
   (P19-62): a caller that arrives while a read is running joins it instead of
   starting another Connect read, and every caller settles on the same answer. */
let legalFlight = null;
export function legalNow(opts = {}) {
  if (legalFlight) return legalFlight;
  const flight = readLegal(opts);
  legalFlight = flight;
  const clear = () => { if (legalFlight === flight) legalFlight = null; };
  flight.then(clear, clear);
  return flight;
}

/* True when the kept copy carries a document this read does not carry, a
   newer version of one it does, or different words at the same version:
   in each case the kept copy is not this read's to replace. */
function storeCarriesNewer(keptValue, value) {
  const keptDocs = keptValue?.documents;
  if (!keptDocs || typeof keptDocs !== "object") return false;
  for (const [id, kept] of Object.entries(keptDocs)) {
    const mine = value?.[id];
    if (!mine) return true;
    if (Number(kept.version || 0) > Number(mine.version || 0)) return true;
    if (Number(kept.version || 0) === Number(mine.version || 0) && kept.sha256 !== mine.sha256) return true;
  }
  return false;
}

async function readLegal({ now = Date.now() } = {}) {
  const gen = legalGen;
  const cfg = serviceConfigNow();
  if (!cfg) return null;
  if (held.source === cfg.url && held.until > now && held.value !== undefined) return held.value;
  let value = null;
  let storedJson = held.json;
  let persisted = false;
  let entry = null;
  let entryOk = true;
  try { entry = await noteGetEntry(STORE); } catch { entryOk = false; }
  try {
    value = legalDocuments(await call(cfg, { action: "publicLegalDocuments" }));
    // The kept copy is rewritten only when the documents changed (burn hunt round 2,
    // 11 December 2026): every successful read used to rewrite the whole note,
    // unchanged or not, on the five-minute cadence. The note's `at` anchors no
    // expiry, so an unchanged copy needs no fresh stamp.
    const json = JSON.stringify(value);
    if (gen !== legalGen) return value; // a refresh landed during the read: nothing is stored or held
    persisted = json === held.json;
    if (json !== held.json) {
      // Counted as stored only once the store accepts the write (T14-32); a failed write
      // leaves the remembered fingerprint untouched, so the next read writes it again.
      // The write is conditional on the copy read at this read's start (Q-3245): a
      // superseded read whose write lands after a refreshed read's write is refused by
      // the store instead of replacing the newer documents, while a read that is still
      // current re-bases on the copy that now stands and writes over it.
      try {
        const doc = { source: cfg.url, at: now, documents: value };
        if (!entryOk) { await noteSet(STORE, doc); storedJson = json; }
        else {
          const res = await noteSetEntry(STORE, doc, entry ? { onlyIfMatch: entry.etag, expected: entry.value } : { onlyIfNew: true });
          if (res.modified) storedJson = json;
          else if (gen === legalGen) {
            const fresh = await noteGetEntry(STORE).catch(() => null);
            /* The retry is refused when the copy that now stands carries
               newer documents than this read's (Q-4021): this read's older
               documents are never written over them. In every other case —
               a race on the stamp alone, an older standing copy, or no
               standing copy at all — the write is retried against the copy
               that now stands. (The audit release's formulation retried
               only when the standing copy held this read's own documents
               and adopted any other copy; that left an older standing copy
               in place against a newer read, which this rule corrects.) */
            if (!storeCarriesNewer(fresh?.value, value)) {
              const res2 = await noteSetEntry(STORE, doc, fresh ? { onlyIfMatch: fresh.etag, expected: fresh.value } : { onlyIfNew: true });
              if (res2.modified) storedJson = json;
            }
          }
        }
      }
      catch { /* not stored: the next read writes it again */ }
      persisted = storedJson === json;
    }
  } catch (e) {
    console.error(`public content: legal documents could not be read (${e.code || "error"})`);
    try {
      const kept = await noteGet(STORE);
      value = kept?.source === cfg.url && kept.documents && typeof kept.documents === "object" ? kept.documents : null;
    } catch { value = null; }
  }
  if (gen !== legalGen) return value; // superseded by a refresh while reading: serve this caller, keep nothing
  held = { until: now + (persisted ? FRESH_MS : RETRY_MS), value, source: cfg.url, json: value ? storedJson : held.json };
  return value;
}
