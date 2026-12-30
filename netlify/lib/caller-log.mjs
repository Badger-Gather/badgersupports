/* Caller identification for the timer and service doors (the owner, 11 December 2026: "set up a
 * system to be able to identify calls by ID #", after Netlify Support named a five-minute Apps
 * Script caller by script ID that our own logs could not name).
 *
 * Every timer/service door records who called: the scheduled outbox, Connect's signed
 * team-photo refresh door, and the health check. A call carries its identity in the
 * x-badger-caller-id header or a callerId body field; without one, the door names the
 * caller it can prove (the signed key, the Netlify schedule) and an unprovable caller is
 * recorded as unknown.
 *
 * Records live in Netlify Blobs, never the database, so a quiet door stays quiet: recording
 * runs zero database statements and a Blobs failure is swallowed, never answered to the caller.
 * Calls aggregate per caller and action into one document per hour (caller/<hour>), buffered
 * in this instance and flushed at most once a minute per caller, so a one-minute timer costs
 * at most one small write a minute from a warm instance. Documents older than thirty days are
 * deleted on flush. Only a hash prefix of the presented token/key id is kept, never a secret.
 *
 * Bounds (Q-1482): the buffer is a hard-capped map — unverified identities (a label any
 * visitor can present at the health door) are kept individually only up to a small number
 * per action and hour and aggregate into the shared unknown bucket past it, so unsigned
 * callbacks cannot grow instance memory or spend one Blobs write per invented label.
 * Flushes write the hour document conditionally on the copy read, retrying the merge when
 * another instance lands first, so concurrent flushes cannot lose records; overflow past
 * the per-hour caller cap aggregates under a neutral unknown entry, never under the
 * latest caller's identity; and the first call of a new hour flushes any slot still
 * holding counts from an earlier hour, so pending counts are never stranded by the turn
 * of the hour.
 *
 * KNOWN_CALLERS is the registry: a caller id in it, calling an action it lists, is known and
 * carries its expected cadence; anything else is flagged unknown in the owner's view
 * (the staff page's Who Is Calling view, publishers only). When a script ID first appears
 * flagged unknown and is recognised, add it here with its cadence. */

import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE = "public-caller-log";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const FLUSH_EVERY_MS = 60 * 1000;
const CALLER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_CALLERS_PER_HOUR = 200;
const MAX_BUFFER_SLOTS = 500;
const MAX_UNVERIFIED_PER_HOUR = 32;

/* cadenceMinutes: the expected gap between calls, or null for event-driven/manual callers.
 * actions: exact op names, or a prefix ending in "." matching every op under it. */
export const KNOWN_CALLERS = [
  { id: "netlify-outbox", cadenceMinutes: 15, actions: ["outbox.tick"] },
  { id: "connect", cadenceMinutes: null, actions: ["team-photo-refresh"] },
];

/* Tests: useCallerLog({ store, now }) puts an in-memory store and a clock in place. */
let seam = null;
const buffer = new Map(); // caller|action|hour -> { entry, pending, flushedAt, unverified, hourKey }
let sweptHour = "";
export function useCallerLog(s) {
  seam = s || null;
  buffer.clear();
  sweptHour = "";
}
const now = () => (seam && seam.now ? seam.now() : Date.now());

function store() {
  if (seam) return seam.store || null;
  try { return getStore({ name: STORE, consistency: "strong" }); } catch { return null; }
}

const actionMatches = (entry, action) =>
  entry.actions.some((a) => (a.endsWith(".") ? action.startsWith(a) : action === a));

/* The registry entry for this caller and action, and the entry the action alone expects
 * (so an unknown script ID still shows the cadence of the work it is doing). */
export function classify(callerId, action) {
  const mine = KNOWN_CALLERS.find((e) => e.id === callerId);
  const expected = KNOWN_CALLERS.find((e) => actionMatches(e, action));
  return {
    known: !!(mine && actionMatches(mine, action)),
    expectedCadenceMinutes: (mine && actionMatches(mine, action) ? mine : expected)?.cadenceMinutes ?? null,
  };
}

/* A caller id as presented, validated and capped; anything unusable is "invalid", never stored raw. */
export function cleanCallerId(value) {
  const v = String(value ?? "").trim();
  if (!v) return "";
  return CALLER_ID.test(v) ? v : "invalid";
}

export const tokenFingerprint = (token) =>
  token ? createHash("sha256").update(String(token)).digest("hex").slice(0, 12) : "";

const hourKey = (t) => `caller/${new Date(t).toISOString().slice(0, 13)}`;

async function prune(s, t) {
  try {
    const { blobs } = await s.list({ prefix: "caller/" });
    const cutoff = hourKey(t - RETENTION_MS);
    for (const b of blobs) if (b.key < cutoff) await s.delete(b.key);
  } catch { /* retention is best effort; the next flush tries again */ }
}

/* Read the hour document with the etag of the copy read, where the store offers one
 * (Netlify Blobs does; a test store without getWithMetadata takes the plain path). */
async function readDoc(s, docKey) {
  if (typeof s.getWithMetadata === "function") {
    const r = await s.getWithMetadata(docKey, { type: "json" });
    if (!r) return { doc: null, etag: null };
    return { doc: r.data || null, etag: r.etag || null };
  }
  return { doc: await s.get(docKey, { type: "json" }), etag: undefined };
}

/* Write only if the document is still the copy read (or still absent); returns false
 * when another instance landed first, so the caller re-reads and merges again. A store
 * without conditional writes takes the plain write and reports success. */
async function writeDoc(s, docKey, doc, etag) {
  if (etag === undefined) { await s.setJSON(docKey, doc); return true; }
  const r = await s.setJSON(docKey, doc, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
  return !r || r.modified !== false;
}

/* Flushes of one slot run one at a time, in the order they were asked for (P19-14):
   two flushes of the same slot at once would each read the same pending count and
   the same hour document, and the later write would silently drop the earlier one's
   records. Each new flush chains behind the slot's last one and re-reads both when
   its turn comes. */
function flush(s, slot, t) {
  const run = (slot.flushChain || Promise.resolve()).then(() => flushNow(s, slot, t));
  slot.flushChain = run.catch(() => {});
  return run;
}

async function flushNow(s, slot, t) {
  const docKey = hourKey(slot.entry.lastAtMs);
  for (let attempt = 0; attempt < 3 && slot.pending > 0; attempt++) {
    const pending = slot.pending;
    const { doc: found, etag } = await readDoc(s, docKey);
    const doc = found || { hour: docKey.slice(7), callers: {} };
    let key = `${slot.entry.callerId}|${slot.entry.action}`;
    let entry = slot.entry;
    if (!doc.callers[key] && Object.keys(doc.callers).length >= MAX_CALLERS_PER_HOUR) {
      /* The hour is full: the count aggregates under a neutral unknown entry, never
       * under this caller's identity or token fingerprint. */
      key = `unknown|${slot.entry.action}`;
      entry = { ...slot.entry, callerId: "unknown", tokenFingerprint: "", userAgent: "", known: false, verified: false };
    }
    const prior = doc.callers[key];
    const newer = prior && prior.lastAt > entry.lastAt ? prior : entry;
    const merged = {
      ...newer,
      count: (prior?.count || 0) + pending,
      firstAt: prior && prior.firstAt < entry.firstAt ? prior.firstAt : entry.firstAt,
    };
    delete merged.lastAtMs;
    doc.callers[key] = merged;
    if (!(await writeDoc(s, docKey, doc, etag))) continue;
    slot.pending -= pending;
    slot.flushedAt = t;
  }
  await prune(s, t);
}

async function sweepStaleHours(s, hk, t) {
  if (hk === sweptHour) return;
  sweptHour = hk;
  for (const [k, v] of buffer) {
    if (v.hourKey === hk) continue;
    if (v.pending > 0) await flush(s, v, t);
    if (!v.pending) buffer.delete(k);
  }
}

/* Record one call. Never throws and never touches the database.
 * { action, callerId, token, userAgent } — callerId already defaulted by the door when the
 * caller presented none; token is the key id or presented credential, hashed here. */
export async function recordCaller({ action, callerId, token, userAgent, verified = true }) {
  try {
    const s = store();
    if (!s) return;
    const t = now();
    let id = cleanCallerId(callerId) || "unknown";
    let tok = token;
    let ua = userAgent;
    let ver = !!verified;
    const act = String(action || "unknown").slice(0, 80);
    const hk = hourKey(t);
    if (!ver && id !== "unknown") {
      /* Unverified labels are free for anyone to invent: keep only the first few
       * distinct ones per action and hour individually; the rest aggregate into
       * the shared unknown bucket with no fingerprint or agent kept. */
      const distinct = new Set();
      let keep = false;
      for (const v of buffer.values()) {
        if (v.unverified && v.hourKey === hk && v.entry?.action === act && v.entry.callerId !== "unknown") {
          distinct.add(v.entry.callerId);
          if (v.entry.callerId === id) keep = true;
        }
      }
      if (!keep && distinct.size >= MAX_UNVERIFIED_PER_HOUR) { id = "unknown"; tok = ""; ua = ""; }
    }
    if (id === "unknown") ver = false;
    const key = `${id}|${act}|${hk}`;
    let slot = buffer.get(key);
    let folded = false;
    if (!slot) {
      if (buffer.size >= MAX_BUFFER_SLOTS) {
        /* Hard cap, pending slots included: fold into the action's unknown bucket
         * when it exists; otherwise drop this record rather than grow the map. */
        const bucket = buffer.get(`unknown|${act}|${hk}`);
        if (!bucket) { await sweepStaleHours(s, hk, t); return; }
        slot = bucket;
        folded = true;
      } else {
        slot = { pending: 0, flushedAt: 0, entry: null, unverified: !ver, hourKey: hk };
        buffer.set(key, slot);
      }
    }
    if (folded) { id = "unknown"; tok = ""; ua = ""; ver = false; }
    const at = new Date(t).toISOString();
    slot.entry = {
      callerId: id,
      action: act,
      ...classify(id, act), known: ver && classify(id, act).known, verified: ver,
      tokenFingerprint: tokenFingerprint(tok),
      userAgent: String(ua || "").slice(0, 200),
      firstAt: slot.entry?.firstAt || at,
      lastAt: at,
      lastAtMs: t,
    };
    slot.pending += 1;
    if (t - slot.flushedAt >= FLUSH_EVERY_MS) await flush(s, slot, t);
    /* The hour has turned: flush every earlier-hour slot still holding counts and
     * retire its empty slots, so nothing pending is stranded in a past hour. */
    await sweepStaleHours(s, hk, t);
  } catch { /* identification must never break the door it watches */ }
}

/* The last thirty days, one row per caller and action, newest call first. */
export async function callerRows() {
  const s = store();
  if (!s) return [];
  const cutoff = hourKey(now() - RETENTION_MS);
  const { blobs } = await s.list({ prefix: "caller/" });
  const keys = blobs.map((b) => b.key).filter((k) => k >= cutoff).sort().slice(-24 * 31);
  const rows = new Map();
  for (const k of keys) {
    const doc = await s.get(k, { type: "json" });
    for (const entry of Object.values(doc?.callers || {})) {
      const key = `${entry.callerId}|${entry.action}`;
      const prior = rows.get(key);
      if (!prior) { rows.set(key, { ...entry }); continue; }
      prior.count += entry.count || 0;
      if (entry.firstAt < prior.firstAt) prior.firstAt = entry.firstAt;
      if (entry.lastAt > prior.lastAt) Object.assign(prior, entry, { count: prior.count, firstAt: prior.firstAt });
    }
  }
  return [...rows.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)).slice(0, 200);
}
