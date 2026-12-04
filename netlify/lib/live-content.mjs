/* Approved public catalogues between publishes. Resources and Wall notes use bounded last-good
   records in the existing publication store; the team roster is kept in the same store since the
   owner's direction of 3 December 2026. Inside its bound (24 hours from the last successful
   read — the owner's ruling of 17 December 2026, Q-1504, amending the 3 December direction
   that it never expire) a failed or slow read from Connect shows the last roster this site
   received, presented as the roster, with no visitor told it may be out of date; past the
   bound the kept roster is no longer served, so a profile withdrawn in Connect cannot stay
   on the public site indefinitely behind a failed read. Until a first roster has been
   received there is no copy to show, and a failed read reports unavailable as it did before.
   One failed catalogue never replaces
   another with an empty success. Only mapped public data is persisted — and, since 23 November
   2026, the team photos themselves, as validated copies under each upload's current version
   (team-photo-cache.mjs). Prototype pages never contact Connect. */
import crypto from 'node:crypto';
import { call, serviceConfigNow, hmacB64u, signatureBase } from './connect.mjs';
import { noteGet, noteSet, noteGetEntry, noteSetEntry, purgeTags } from './published.mjs';
import { errorReference } from './error-reference.mjs';import { mapResources, mapWall, WALL_EXPORT } from '../../ops/connect-feed.mjs';
import { wallWithDefaults } from '../../ops/wall-defaults.mjs';
import { serverContent } from './content.mjs';
import { teamNow, teamPhoto, refreshTeamPhoto, dropTeamPhoto, PHOTO_ID } from "./live-team.mjs";
import { alumniNow, forgetAlumni } from "./alumni-history.mjs";
import { legalNow, forgetLegal } from "./legal.mjs";
import { recordCaller } from "./caller-log.mjs";
import { guardEpisode } from "./db-awake-guard.mjs";

/* Five minutes, not one: the pages these catalogues draw are held by the CDN for twenty
   minutes and the answers that carry them for five, so a one-minute in-process window only
   meant a checker or a bot scan at a five-minute cadence reached Connect — and its database
   limiter — on every turn. Refresh now still forgets at once, by token. */
export const SHARED_FRESH_MS = 5 * 60_000;
export const WALL_FALLBACK_MS = 30 * 60_000;
/* The resources fallback's own, longer expiry (workflow audit PF-11): the catalogue changes
   slowly and an outage emptying it would be worse than a stale list, so it is held for days,
   not the wall's minutes — but it does end, so a resource Connect withdrew during a long
   outage does not stay on the public site indefinitely. Past it the catalogue reports
   unavailable and the Resources page says the list could not be refreshed. */
export const RESOURCES_FALLBACK_MS = 3 * 24 * 60 * 60_000;
/* The team roster fallback's own bound (Q-1504, owner's ruling 17 December 2026): the kept
   roster answers for at most 24 hours from its last successful read. Inside the bound it is
   served as the roster, unlabelled; past it the catalogue reports unavailable, as it did
   before any roster had been received. */
export const TEAM_FALLBACK_MS = 24 * 60 * 60_000;
const held = new Map();
const FORGET = 'public-content-forgotten';
const hash = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const SPECS = {
  resources: { action: 'publicResourceExport', schema: 1, field: 'resources', map: mapResources },
  wall: { action: 'publicWallNotes', schema: WALL_EXPORT, field: 'notes', map: r => mapWall(r).wall },
};

export function forgetShared() { held.clear(); teamHeld = null; teamFlight = null; teamGen++; forgetAlumni(); forgetLegal(); }
export async function forgetSharedEverywhere() {
  forgetShared();
  await noteSet(FORGET, { token: crypto.randomUUID() });
}
async function tokenNow() {
  try { return (await noteGet(FORGET))?.token || ''; }
  catch { return undefined; }
}
const empty = kind => kind === 'team'
  ? { schema: 'bss.team-fixture/1', source: 'connect', fixture: false, people: [] }
  : kind === 'wall' ? { schema: 'bss.wall-fixture/1', source: 'connect', fixture: false, notes: [] }
  : { schema: 'bss.resources-fixture/1', source: 'connect', fixture: false, resources: [] };
const built = (snap, kind) => kind === 'team' ? snap.team : kind === 'wall'
  ? { ...empty(kind), notes: snap.data?.wallNotes || [] }
  : { ...empty(kind), resources: snap.data?.resources || [], sourceUpdatedAt: snap.data?.resourcesUpdated || null };

async function oneCatalogue(snap, kind, now, token) {
  const cfg = serviceConfigNow();
  const source = cfg?.url || '';
  const key = `${source}:${kind}`;
  const cached = held.get(key);
  if (cached && cached.until > now && (token === undefined || cached.token === token)) return cached.promise.then(r => r.expiresAt != null && now >= r.expiresAt ? { ...r, value: empty(kind), unavailable: true } : r);
  const storeKey = `public-content-${hash(source).slice(0, 16)}-${kind}`;
  const spec = SPECS[kind];
  const promise = (async () => {
    try {
      if (!cfg) throw Object.assign(new Error('Connect is not configured'), { code: 'connect.missing' });
      /* The kept copy's store entry is read before the upstream read: the skip
         decision below is judged against the copy the shared store actually
         holds — never against what this instance remembers writing, which
         another instance's write or removal would silently falsify — and the
         replacement is conditioned on that same entry. A read error leaves the
         entry unknown, and the write then falls back to the plain set. */
      let entry = null, entryOk = true;
      try { entry = await noteGetEntry(storeKey); } catch { entryOk = false; }
      const reply = await call(cfg, { action: spec.action });
      if (reply.schema !== spec.schema || !Array.isArray(reply[spec.field])) throw Object.assign(new Error('Unexpected public catalogue'), { code: 'connect.bad-reply' });
      /* The wall is settled through the same defaults fill the build applies: a short approved
         list is a successful read, filled out with the defaults rather than served sparse. */
      const mapped = spec.map(reply);
      const value = kind === 'wall' ? wallWithDefaults(mapped) : mapped;
      const record = { source, at: now, value };
      const span = kind === 'resources' ? RESOURCES_FALLBACK_MS : WALL_FALLBACK_MS;
      /* The kept copy is rewritten only when the catalogue changed, or when its
         stamp is half the fallback span old so the fallback's expiry still
         measures from a recent successful read. */
      const kept = entryOk ? entry?.value : null;
      const json = JSON.stringify(value);
      const keptJson = kept && kept.source === source ? JSON.stringify(kept.value) : null;
      if (!entryOk || keptJson !== json || !(Number.isFinite(kept?.at) && now - kept.at <= span / 2)) {
        // Storage failure must not turn a successful public read into an unavailable service:
        // the value is served either way, and a write the store refuses — including a
        // conditional write refused because a newer copy landed during the read — is
        // retried by a later read, whose own entry read sees the copy that now stands.
        try {
          if (!entryOk) await noteSet(storeKey, record);
          else await noteSetEntry(storeKey, record, entry ? { onlyIfMatch: entry.etag, expected: entry.value } : { onlyIfNew: true });
        } catch { /* the read itself already succeeded */ }
      }
      return { value, stale: false, unavailable: false };
    } catch (e) {
      console.error(`public content: ${kind} could not be refreshed (${e.code || 'error'})`);
      let previous = null;
      try { previous = await noteGet(storeKey); } catch { /* the built public snapshot remains available */ }
      const at = Date.parse(snap.shared?.builtAt || '');
      const record = previous?.source === source && previous.value && Number.isFinite(previous.at)
        ? previous : { at, value: built(snap, kind) };
      // Personal recognition and moderated notes are not held indefinitely after withdrawal could have occurred.
      // Resources are held far longer — days, not minutes (PF-11) — but they expire too.
      const span = kind === 'resources' ? RESOURCES_FALLBACK_MS : WALL_FALLBACK_MS;
      const expired = !Number.isFinite(record.at) || now - record.at > span;
      /* The fallback value is settled through the same floor; the expiry above still stands, so a
         record outside its window reports unavailable with no notes rather than holding even the
         defaults indefinitely. */
      const fallback = record.value || empty(kind);
      return { value: expired ? empty(kind) : kind === 'wall' ? wallWithDefaults(fallback) : fallback, stale: true, unavailable: expired || !record.value, expiresAt: record.at + span };
    }
  })();
  held.set(key, { until: now + SHARED_FRESH_MS, promise, token });
  return promise;
}

/* How long a draw waits for Connect's roster before it shows the kept copy instead. A healthy
   Connect answers well inside this; the signed call's own timeout stays 8 seconds, and a slow
   answer that lands after the fuse still replaces the kept copy for the next draw. */
export const TEAM_FUSE_MS = 2_000;

/* The team roster's kept copy (owner's direction, 3 December 2026). A draw asks Connect
   first — but, since the owner's ruling of 14 December 2026, at most once inside the
   five-minute held window every other catalogue keeps (SHARED_FRESH_MS): inside the
   window the draw is answered from the last successful read, held in this instance, so
   a page draw no longer wakes Connect's database on every turn. An edit or a removal in
   Connect shows on the first draw after the window — the team pages are themselves held
   by the CDN for twenty-five minutes, so the window costs no real removal latency. A
   read that fails — or does not answer within the fuse — serves the roster from the last
   successful read. Unlike resources and the wall, the kept roster inside its bound is
   never labelled stale or unavailable: the team sections show it as the roster, with no
   unavailable message and no out-of-date notice, and a removal in Connect takes effect
   on the next successful read. The bound is 24 hours from the last successful read
   (TEAM_FALLBACK_MS; owner's ruling of 17 December 2026, Q-1504): past it the kept copy
   is refused and the catalogue reports unavailable, so a withdrawn profile cannot be
   served from the fallback indefinitely. Only the mapped public roster is kept — mapTeam
   (ops/connect-feed.mjs) drops everything that is not a published public field before
   teamNow returns it. */
let teamHeld = null;
/* The one roster read in flight, shared by every concurrent draw (T14-29, the
   oneCatalogue shape): a draw that arrives while a read is running joins it instead
   of starting another Connect read, and the result it settles on — success or the
   kept-copy fallback — is held for the window, so a failing Connect is not re-asked
   on every draw either. Each read carries a sequence number and only the newest
   read may commit: a slow read that lands after a newer one has committed neither
   rewrites the kept copy nor replaces the held roster (T14-MF3). The held copy also
   carries the shared refresh token it was read under, so Refresh Now on another
   instance ends its window early (T14-31). */
let teamFlight = null;
let teamSeq = 0;
let teamCommittedSeq = 0;
/* A roster read's generation: forgetShared (the Refresh path) bumps it, so a read
   that was in flight across a refresh does not put back what the refresh cleared
   when its persistence lands (P19-20). */
let teamGen = 0;
async function teamCatalogue(now, token) {
  /* Inside the held window the last settled read answers and Connect is not asked
     again (owner's ruling, 14 December 2026; the window is SHARED_FRESH_MS, the one
     resources and the wall keep), unless Refresh Now has moved the shared token on.
     forgetShared() clears teamHeld, so a refresh still reaches this instance at once.
     What does not repeat either is the kept copy's write: it is rewritten only when
     the roster changed. */
  if (teamHeld && teamHeld.until > now && (token === undefined || teamHeld.token === token)) return teamHeld.expiresAt != null && now >= teamHeld.expiresAt ? { value: empty('team'), stale: true, unavailable: true } : { value: teamHeld.value, stale: teamHeld.stale, unavailable: teamHeld.unavailable, ...(teamHeld.expiresAt != null ? { expiresAt: teamHeld.expiresAt } : {}) };
  if (teamFlight && (token === undefined || teamFlight.token === token)) return teamFlight.promise;
  const cfg = serviceConfigNow();
  const source = cfg?.url || '';
  const storeKey = `public-content-${hash(source).slice(0, 16)}-team`;
  const seq = ++teamSeq;
  const gen = teamGen;
  const flight = { seq, token, promise: null };
  /* The kept copy's store entry, read before the upstream read starts: the skip
     decision in persist is judged against the copy the shared store actually
     holds — never against what this instance remembers writing, which another
     instance's write or removal would silently falsify — and the replacement is
     conditioned on that same entry. A read error leaves the entry unknown, and
     the write then falls back to the plain set. */
  const entryPromise = noteGetEntry(storeKey).catch(() => undefined);
  let entrySeen;
  /* A store failure never turns a successful read into an unavailable section. The
     write's outcome is reported back (P19-21): only a write the store accepts marks
     the roster persisted, so a later read retries a write the store refused. */
  const persist = async value => {
    const json = JSON.stringify(value);
    /* The write itself refuses a superseded read (Q-3026): ownership is judged at
       the moment of the write, so a refresh or newer read landing between a
       caller's own re-check and this write still keeps the stale roster out of
       the kept store copy. A refused write reports not-persisted, like a store
       failure, so no held copy claims it landed. */
    if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return false;
    if (entrySeen === undefined) entrySeen = await entryPromise;
    /* Ownership is judged again after the entry read (the check above ran
       before the await): a refresh or newer read that landed while the entry
       was being read owns the kept copy, and this write must not proceed. */
    if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return false;
    const kept = entrySeen?.value;
    if (entrySeen !== undefined && kept && kept.source === source && JSON.stringify(kept.value) === json
        && Number.isFinite(kept.at) && now - kept.at <= TEAM_FALLBACK_MS / 2) return true;
    const record = { source, at: now, value };
    try {
      if (entrySeen === undefined) await noteSet(storeKey, record);
      else {
        const res = await noteSetEntry(storeKey, record, entrySeen ? { onlyIfMatch: entrySeen.etag, expected: entrySeen.value } : { onlyIfNew: true });
        if (!res.modified) return false;
        entrySeen = { value: record, etag: entrySeen?.etag };
      }
      return true;
    }
    catch { return false; }
  };
  flight.promise = (async () => {
    const attempt = teamNow();
    let attemptSettled = false, attemptFailed = false;
    attempt.then(() => { attemptSettled = true; }, () => { attemptSettled = true; attemptFailed = true; });
    try {
      const value = await Promise.race([
        attempt,
        new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('Connect did not answer in time'), { code: 'connect.slow' })), TEAM_FUSE_MS)),
      ]);
      /* Ownership is checked before the persistence write, not only after it
         (Q-3026): a read that a refresh (generation) or a newer read superseded
         while it was in flight must not write its roster to the kept store copy
         at all — the post-write re-check below cannot unwrite the store, and the
         fallback serves exactly that copy. */
      if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return teamHeld ? { value: teamHeld.value, stale: teamHeld.stale, unavailable: teamHeld.unavailable } : { value, stale: false, unavailable: false };
      await persist(value);
      /* Ownership is re-checked after the persistence await (P19-20): a refresh or a
         newer read that landed while the write was in flight owns the held roster,
         and this older read must not replace it on the way out. */
      if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return teamHeld ? { value: teamHeld.value, stale: teamHeld.stale, unavailable: teamHeld.unavailable } : { value, stale: false, unavailable: false };
      teamCommittedSeq = seq;
      teamHeld = { valueJson: JSON.stringify(value), value, until: now + SHARED_FRESH_MS, token, stale: false, unavailable: false };
      return { value, stale: false, unavailable: false };
    } catch (e) {
      /* The read failed or outlasted the fuse. A slow read that lands later still replaces
         the kept copy for the next draw — but only while it is still the newest read: a
         read a newer one has superseded lands nowhere (T14-MF3). A failed one is
         reported here, once. */
      attempt.then(async value => {
        if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return;
        await persist(value);
        /* Ownership is re-checked after the persistence await (P19-20), exactly as
           on the direct path: a newer read or a refresh may have landed meanwhile. */
        if (gen !== teamGen || seq !== teamSeq || seq <= teamCommittedSeq) return;
        teamCommittedSeq = seq;
        teamHeld = { valueJson: JSON.stringify(value), value, until: Date.now() + SHARED_FRESH_MS, token, stale: false, unavailable: false };
      }, () => {});
      console.error(`public content: team could not be refreshed (${e.code || 'error'})`);
      let previous = null;
      try { previous = await noteGet(storeKey); } catch { /* no kept copy could be read */ }
      const result = previous?.source === source && previous.value && Array.isArray(previous.value.people)
          && Number.isFinite(previous.at) && now - previous.at <= TEAM_FALLBACK_MS
        ? { value: previous.value, stale: false, unavailable: false, expiresAt: previous.at + TEAM_FALLBACK_MS }
        : { value: empty('team'), stale: true, unavailable: true };
      /* No roster has ever been received — or the kept copy is past its 24-hour
         bound (Q-1504) — so there is no copy to fall back on: the unavailable state
         stands, as it did before the roster was kept. A read that
         genuinely failed settles here, so its fallback is held for the window and
         Connect is not re-asked on every draw (T14-29); a read that merely outlasted
         the fuse is still in flight, so nothing is held — the next draw starts a
         fresh read, and the in-flight one may still land above. */
      /* The held fallback keeps its own expiry (P19-22): the five-minute window must
         not extend a kept roster past its 24-hour bound, so the expiry the fallback
         was judged by rides in the held copy and the held check above honours it. */
      /* The fallback is held only by the attempt that still owns the roster:
         a superseded attempt's fallback must not replace a newer read's held
         copy or revive an unavailable state over it — the same ownership
         check the success path applies before it holds its value. The result
         is still returned to this caller either way. */
      if (attemptSettled && attemptFailed && gen === teamGen && seq === teamSeq && seq > teamCommittedSeq) teamHeld = { valueJson: result.unavailable ? undefined : JSON.stringify(result.value), value: result.value, until: now + SHARED_FRESH_MS, token, stale: result.stale, unavailable: result.unavailable, ...(result.expiresAt != null ? { expiresAt: result.expiresAt } : {}) };
      return result;
    }
  })();
  teamFlight = flight;
  const clear = () => { if (teamFlight === flight) teamFlight = null; };
  flight.promise.then(clear, clear);
  return flight.promise;
}

export function combineShared(...parts) {
  const value = Object.assign({}, ...parts.filter(Boolean).map(({ key, ...rest }) => rest));
  value.key = hash(Object.entries(value));
  return value;
}

/* The shared refresh token this instance last saw: when it moves, every held
   catalogue is invalidated — alumni and legal included (P19-23), not only the
   catalogues and the roster the token check used to reach. */
let sharedTokenSeen;
export async function sharedNow(snap, { now = Date.now(), kinds = ['team', 'resources', 'wall'] } = {}) {
  if (snap?.prototype || snap?.shared?.source !== 'connect') return null;
  const wanted = kinds.filter(k => (k === 'alumni' || k === 'legal' || k === 'team' || SPECS[k]) && (k === 'alumni' || k === 'legal' || k === 'resources' || snap.shared.exports?.[k] === true));
  const token = wanted.length ? await tokenNow() : undefined;
  if (token !== undefined) {
    if (sharedTokenSeen !== undefined && token !== sharedTokenSeen) { forgetAlumni(); forgetLegal(); }
    sharedTokenSeen = token;
  }
  const entries = await Promise.all(wanted.map(async kind => {
    if (kind === 'alumni') return [kind, await alumniNow(snap.alumniSource)];
    if (kind === 'legal') return [kind, { value: await legalNow({ now }), stale: false, unavailable: false }];
    if (kind !== 'team') return [kind, await oneCatalogue(snap, kind, now, token)];
    return [kind, await teamCatalogue(now, token)];
  }));
  return combineShared(Object.fromEntries(entries));
}

/* The reader is production-only; the image handler accepts only the fixed upload identity/version.
   Eligibility is settled by Connect on every read that fills or refreshes a kept copy, and the
   roster that links a photo is read live on a page draw or answered from the held window's
   last read. No roster is needed to answer an image. */
export async function teamPhotoResponse(req, id) {
  const snap = serverContent().render;
  if (snap?.prototype || !snap?.shared?.exports?.team) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store', 'netlify-cdn-cache-control': 'no-store' } });
  return teamPhoto(req, id);
}

/* ------------------------------------------------------------------ the refresh door */

/* The one door Connect opens on this site (owner's direction, 23 November 2026): when a team
   photo is added, changed or removed in Connect, Connect says so here and this site replaces or
   drops the copy it keeps, so the public page is current at once — no publish, and no waiting
   for a kept copy's freshness window.
 *
 *   POST /api/team-photo-refresh   { id, v?, gone? }   signed as every Connect call is signed.
 *
 * THE SIGNATURE IS THE SERVICE SIGNATURE, BYTE FOR BYTE (connect.mjs): the same secret the
 * public site signs its own calls with — Connect holds it as the public site's key
 * (PUBLIC_SITE_SERVICE_KEYS) and this site holds it as PUBLIC_SITE_SERVICE_SECRET — carried in
 * the same four headers, over the same base string with this door's own path. A timestamp more
 * than five minutes off (Connect's own SKEW_SECONDS), a wrong key id, or a wrong signature all
 * fail the same way, and the failure is never described. No nonce is spent on this side: the
 * call only ever re-reads from Connect or drops a copy, so a replay inside the window can do
 * nothing a fresh call could not.
 *
 * What Connect must do to use it is Connect's half of the arrangement and lives in Connect's
 * repository: after any change to a public profile's photo — an upload, a replacement, a
 * removal, or the profile ceasing to be public — call this door signed as above, with the
 * upload's id, its new version when there is one, and gone: true when the photo is gone. Until
 * that half lands, kept copies still track Connect through the roster's live versions and the
 * freshness window (team-photo-cache.mjs); this door is what makes a change instant. */
export const TEAM_PHOTO_REFRESH_PATH = "/api/team-photo-refresh";
const REFRESH_SKEW_SECONDS = 300;
const REFRESH_MAX_BODY = 64 * 1024;
const VERSION_RE = /^[0-9a-f]{32}$/;

const refreshReply = (status, body) => new Response(JSON.stringify(body.error ? { ...body, reference: errorReference(body.error, status, "teamPhotoRefresh") } : body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "netlify-cdn-cache-control": "no-store", "x-content-type-options": "nosniff" } });
const refreshRefused = () => refreshReply(403, { ok: false, error: "refresh.refused" });

function refreshSigned(req, raw, cfg, now = Date.now()) {
  const h = (k) => String(req.headers.get(k) || "");
  const keyId = h("x-public-key-id"), ts = h("x-public-timestamp"), nonce = h("x-public-nonce"), sig = h("x-public-signature");
  if (keyId !== cfg.keyId || !/^\d{9,11}$/.test(ts) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !sig) return false;
  if (Math.abs(now / 1000 - Number(ts)) > REFRESH_SKEW_SECONDS) return false;
  const expected = hmacB64u(cfg.secret, signatureBase(ts, nonce, "POST", TEAM_PHOTO_REFRESH_PATH, raw));
  const a = Buffer.from(expected), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* The refresh body, read under its limit (P19-63): a declared length over the limit
   is refused before any byte is read, and an undeclared body is read in chunks that
   stop at the first chunk past the limit — the complete request is never buffered
   first and measured afterwards. Returns null when the body is over the limit. */
async function refreshBody(req) {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > REFRESH_MAX_BODY) return null;
  if (!req.body) return req.text();
  const parts = [];
  let n = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > REFRESH_MAX_BODY) { await reader.cancel().catch(() => {}); return null; }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts, n).toString("utf8");
}

export async function teamPhotoRefreshResponse(req) {
  const snap = serverContent().render;
  if (snap?.prototype || !snap?.shared?.exports?.team) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store', 'netlify-cdn-cache-control': 'no-store' } });
  const cfg = serviceConfigNow();
  if (!cfg) return refreshReply(503, { ok: false, error: "refresh.unavailable" });
  const raw = await refreshBody(req);
  if (raw === null) return refreshReply(413, { ok: false, error: "refresh.too-large" });
  const signed = refreshSigned(req, raw, cfg);
  // Caller identification (lib/caller-log.mjs), signed or not: Blobs only, no database.
  let presented = "";
  try { presented = JSON.parse(raw || "{}")?.callerId || ""; } catch { /* the refusal below names it */ }
  await recordCaller({ action: "team-photo-refresh",
    callerId: req.headers.get("x-badger-caller-id") || presented || (signed ? "connect" : "unknown"),
    token: req.headers.get("x-public-key-id") || "", userAgent: req.headers.get("user-agent") || "", verified: signed });
  if (!signed) return refreshRefused();
  /* The database-awake guard (lib/db-awake-guard.mjs), after the signature check so
     unsigned junk cannot spend Connect's budget: a refused episode answers quiet —
     the refresh simply does not happen this time — before any work runs. */
  const guard = await guardEpisode({ callerId: "connect", action: "team-photo-refresh" });
  if (!guard.allowed) return refreshReply(200, { ok: true, guardRefused: true });
  let body;
  try { body = JSON.parse(raw || "{}"); } catch { return refreshReply(400, { ok: false, error: "refresh.invalid" }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || !PHOTO_ID.test(body.id || "")
      || (body.v !== undefined && !VERSION_RE.test(body.v)) || (body.gone !== undefined && typeof body.gone !== "boolean")) {
    return refreshReply(400, { ok: false, error: "refresh.invalid" });
  }
  if (body.gone) {
    /* A drop that fails is reported, never folded into success (T14-MF4): until this change
       the gone branch could not fail at all, because the drop swallowed its own errors. */
    const dropped = await dropTeamPhoto(body.id);
    if (!dropped) return refreshReply(502, { ok: false, error: "refresh.drop-failed" });
  }
  else {
    const outcome = await refreshTeamPhoto(body.id, body.v ?? null);
    if (outcome === "bad") return refreshReply(502, { ok: false, error: "refresh.failed" });
    if (outcome === "drop-failed") return refreshReply(502, { ok: false, error: "refresh.drop-failed" });
    if (outcome === "unavailable") return refreshReply(503, { ok: false, error: "refresh.unavailable" });
  }
  /* The CDN holds photo answers under this tag; clear it so a replaced or dropped copy is not
     what the next visitor is served. A failure here is logged, never hidden behind success:
     the reply says the copy this site keeps is current, and names the purge separately. */
  let purgeError = null;
  await purgeTags(["team-photo"]).catch((e) => { purgeError = e.code || "purge.unavailable"; console.error("team photo refresh: the CDN tag could not be cleared:", e.message); });
  return refreshReply(200, { ok: true, ...(purgeError ? { purgeError } : {}) });
}
