/* The website's legal documents, published in Connect (its publicLegalDocuments, signed like every server call).
 *
 * legalNow() answers { id: { id, title, version, sha256, words, publishedAt } } for each document Connect has published,
 * or null when there is no answer to give. A document whose fingerprint does not match its words is dropped: the
 * fingerprint is what a person agrees to, so a mismatched one could never be agreed to.
 *
 * Read at most once a minute per instance. A good answer is also kept in the publication store, and a failed read
 * falls back to it: these are published public words, not anyone's record. With neither, the answer is null and
 * callers fall back on their own (the privacy page keeps the site's words; a form asking for an agreement stays shut).
 */
import { call, serviceConfigNow, sha256Hex } from "./connect.mjs";
import { noteGet, noteSet } from "./published.mjs";

export const LEGAL_SCHEMA = "bss.legal-documents/1";
export const LEGAL_DOC_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const FRESH_MS = 60_000;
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

async function readLegal({ now = Date.now() } = {}) {
  const gen = legalGen;
  const cfg = serviceConfigNow();
  if (!cfg) return null;
  if (held.source === cfg.url && held.until > now && held.value !== undefined) return held.value;
  let value = null;
  let storedJson = held.json;
  try {
    value = legalDocuments(await call(cfg, { action: "publicLegalDocuments" }));
    // The kept copy is rewritten only when the documents changed (burn hunt round 2,
    // 11 December 2026): every successful read used to rewrite the whole note,
    // unchanged or not, on the one-minute cadence. The note's `at` anchors no
    // expiry, so an unchanged copy needs no fresh stamp.
    const json = JSON.stringify(value);
    if (gen !== legalGen) return value; // a refresh landed during the read: nothing is stored or held
    if (json !== held.json) {
      // Counted as stored only once the store accepts the write (T14-32); a failed write
      // leaves the remembered fingerprint untouched, so the next read writes it again.
      try { await noteSet(STORE, { source: cfg.url, at: now, documents: value }); storedJson = json; }
      catch { /* not stored: the next read writes it again */ }
    }
  } catch (e) {
    console.error(`public content: legal documents could not be read (${e.code || "error"})`);
    try {
      const kept = await noteGet(STORE);
      value = kept?.source === cfg.url && kept.documents && typeof kept.documents === "object" ? kept.documents : null;
    } catch { value = null; }
  }
  if (gen !== legalGen) return value; // superseded by a refresh while reading: serve this caller, keep nothing
  held = { until: now + FRESH_MS, value, source: cfg.url, json: value ? storedJson : held.json };
  return value;
}
