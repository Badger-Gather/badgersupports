/* Database-awake guard (the owner, 13 December 2026: "can we build a hard guard that
 * prevents excessive calls?"). Prevention, not detection: the caller log in
 * caller-log.mjs records who called, and the quiet doors answer without the database
 * when there is nothing to do — but neither stops a non-interactive caller whose
 * steady cadence keeps waking the database (the November–December burn: one read
 * every five minutes resetting the five-minute suspend clock, about a GB-hour an
 * hour). This guard sits in the two service doors that can proceed to work —
 * the scheduled outbox (deliver.mjs runOutbox, at the point it would wake) and
 * Connect's signed team-photo refresh (live-content.mjs) — and refuses the episode
 * BEFORE any database statement runs.
 *
 * The guard reads and writes Netlify Blobs only. It never touches the database,
 * so checking costs no database statement, cold or warm.
 *
 * An episode is one waking of the work: a guarded call that proceeds when that
 * caller's previous call was at least EPISODE_GAP_MS ago. Calls inside the gap
 * belong to the open episode (a drain burst is one episode, however many calls
 * it takes), so bursts are cheap and only a repeated cadence spends the budget.
 * A five-minute cadence spends twelve episodes an hour and is refused from the
 * seventh episode — inside its first hour.
 *
 * Two bounds close the sustained-cadence hole (Q-1473, T14-M10/T14-M11): an
 * episode also closes once it has lasted maxEpisodeMs, however small the gaps
 * between its calls, so a caller just under the gap (every 4m59s, say) keeps
 * spending episodes and is refused inside the hour instead of holding one
 * episode open forever; and every write back is conditional on the copy that
 * was read (Blobs onlyIfMatch / onlyIfNew), retrying on a lost race, so a
 * delayed instance can never replace a newer episode list with its stale one.
 *
 * On refusal the door answers quiet (the same no-work answer it gives when there
 * is nothing to do), the refusal is recorded in the Caller Log under
 * "<action>.guard-refused" — visible with its count in the staff page's Who Is
 * Calling view, the site's owner-visible alert path — and an alert line is
 * logged. Signed-in user requests never pass through this guard: it is consulted
 * only by the two service doors above, only for the callers named in the config.
 *
 * If Blobs cannot be read the guard allows the call and logs the failure: a
 * Blobs outage must not stop mail delivery, and the caller log still records
 * the call. That trade is named here, not hidden. */

import { getStore } from "@netlify/blobs";
import { recordCaller } from "./caller-log.mjs";

/* THE configuration for this guard — budget and caller list in one place
 * (the owner, 13 December 2026, ruling named in the header). Public has no
 * editor-visible settings pattern for service-door limits, so this named
 * constant is the place; change the numbers here and nowhere else. */
export const DB_AWAKE_GUARD = {
  maxEpisodesPerHour: 6,
  /* The aggregate ceiling (28 December 2026, the SPILL lesson): per-caller
   * budgets alone let staggered callers sum past the database's five-minute
   * suspend window — two callers at six each could start twelve episodes an
   * hour. This ceiling bounds episode starts across ALL guarded callers.
   * Eight starts with a five-minute maximum episode length cover at most
   * forty minutes of an hour — and because a new episode may not start
   * until a full episode gap has passed with no calls (an episode that ran
   * its length refuses further calls until then), episodes cannot abut:
   * the database is guaranteed suspend time however the callers interleave.
   * Legitimate cadence is far below it: the outbox's own timer starts at
   * most four episodes an hour, and a refusal only defers work to the
   * caller's next call — nothing is dropped. */
  maxEpisodesPerHourAllCallers: 8,
  windowMs: 60 * 60 * 1000,
  episodeGapMs: 5 * 60 * 1000,
  maxEpisodeMs: 5 * 60 * 1000,
  callers: [
    { id: "netlify-outbox", actions: ["outbox.tick"] },
    { id: "connect", actions: ["team-photo-refresh"] },
  ],
};

const STORE = "public-db-awake-guard";

/* Tests: useDbAwakeGuard({ store, now, alert }) puts an in-memory store, a clock
 * and an alert sink in place. */
let seam = null;
export function useDbAwakeGuard(s) { seam = s || null; }
const nowOf = (now) => (now !== undefined ? now : seam && seam.now ? seam.now() : Date.now());

function store() {
  if (seam) return seam.store || null;
  try { return getStore({ name: STORE, consistency: "strong" }); } catch { return null; }
}

export const isGuardedCaller = (callerId, action) =>
  DB_AWAKE_GUARD.callers.some((c) => c.id === callerId && c.actions.includes(action));

const keyFor = (callerId) => `guard/${callerId}`;
const AGGREGATE_KEY = "guard/all";

/* Conditional read/write (T14-M10). readDoc returns the document with the
 * ETag of the copy read, where the store can report one; writeDoc writes
 * back only if that copy is still current (onlyIfMatch), or only if the key
 * is still absent (onlyIfNew). A lost race reports false and the caller
 * retries from a fresh read — the stale copy is never written. A store with
 * no ETag surface (an older test seam) falls back to the plain write. */
async function readDoc(s, key) {
  if (typeof s.getWithMetadata === "function") {
    const r = await s.getWithMetadata(key, { type: "json" });
    if (!r) return { doc: null, etag: null };
    return { doc: r.data || null, etag: r.etag || null };
  }
  return { doc: (await s.get(key, { type: "json" })) || null, etag: null };
}

async function writeDoc(s, key, doc, prior) {
  if (typeof s.getWithMetadata === "function") {
    if (prior.doc && !prior.etag) { await s.setJSON(key, doc); return true; }
    const r = await s.setJSON(key, doc, prior.doc ? { onlyIfMatch: prior.etag } : { onlyIfNew: true });
    return !r || r.modified !== false;
  }
  await s.setJSON(key, doc);
  return true;
}

const WRITE_ATTEMPTS = 3;

/* Ask the guard before a guarded caller proceeds to work.
 * { callerId, action, now } -> { allowed, guarded, episodes, breaches }
 * episodes is the count inside the rolling window after this call is counted. */
export async function guardEpisode({ callerId, action, now } = {}) {
  if (!isGuardedCaller(callerId, action)) return { allowed: true, guarded: false, episodes: 0, breaches: 0 };
  const t = nowOf(now);
  let s;
  try { s = store(); } catch { s = null; }
  if (!s) { console.error(`db-awake-guard: no Blobs store; allowing ${callerId}/${action} unchecked`); return { allowed: true, guarded: true, episodes: 0, breaches: 0 }; }
  try {
    let pendingBreach = null;
    const key = keyFor(callerId);
    /* The decision is recomputed from a fresh read on every attempt: a
     * conditional-write loss means another instance wrote first, and this
     * call must be judged against that newer document, not the stale one. */
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      pendingBreach = null;
      const prior = await readDoc(s, key);
      const doc = prior.doc || { episodes: [], lastCallAt: null, breaches: 0, lastBreachAt: null };
      doc.episodes = (doc.episodes || []).filter((at) => t - at < DB_AWAKE_GUARD.windowMs);
      const episodeStart = doc.episodes.length > 0 ? doc.episodes[doc.episodes.length - 1] : null;
      /* An episode is open only while calls keep arriving inside the gap AND
       * the episode itself is younger than maxEpisodeMs (T14-M11): a caller
       * just under the gap can no longer hold one episode open indefinitely,
       * resetting the database suspend timer without ever spending budget. */
      const inOpenEpisode = doc.lastCallAt !== null && doc.lastCallAt !== undefined && episodeStart !== null
        && t >= doc.lastCallAt && t - doc.lastCallAt < DB_AWAKE_GUARD.episodeGapMs
        && t - episodeStart < DB_AWAKE_GUARD.maxEpisodeMs;
      if (inOpenEpisode) {
        doc.lastCallAt = t;
        if (await writeDoc(s, key, doc, prior)) return { allowed: true, guarded: true, episodes: doc.episodes.length, breaches: doc.breaches || 0 };
        continue;
      }
      /* An episode that has run its full length closes the door behind it:
       * a new episode may start only after a full gap with no calls, so the
       * database gets the suspend window the ceiling's arithmetic promises.
       * Without this, a caller calling just inside the gap would roll
       * straight into a new episode at the length limit, episodes would
       * abut with no idle time between them, and the database would never
       * suspend however few starts were spent. A call inside the gap after
       * its episode ended is refused, as a budget refusal is. */
      const episodeRanOut = episodeStart !== null && doc.lastCallAt !== null && doc.lastCallAt !== undefined
        && t >= doc.lastCallAt && t - doc.lastCallAt < DB_AWAKE_GUARD.episodeGapMs
        && t - episodeStart >= DB_AWAKE_GUARD.maxEpisodeMs;
      /* The aggregate ceiling: a new episode also spends from the shared
       * all-callers list. The spend is keyed by this episode's start time, so
       * a conditional-write retry that finds its own start already recorded
       * does not spend twice. */
      const aggPrior = await readDoc(s, AGGREGATE_KEY);
      const aggDoc = aggPrior.doc || { episodes: [] };
      aggDoc.episodes = (aggDoc.episodes || []).filter((at) => t - at < DB_AWAKE_GUARD.windowMs);
      const aggCounted = aggDoc.episodes.includes(t);
      const overAggregate = !aggCounted && aggDoc.episodes.length >= DB_AWAKE_GUARD.maxEpisodesPerHourAllCallers;
      if (doc.episodes.length >= DB_AWAKE_GUARD.maxEpisodesPerHour || overAggregate || episodeRanOut) {
        doc.breaches = (doc.breaches || 0) + 1;
        doc.lastBreachAt = t;
        pendingBreach = { episodes: overAggregate ? aggDoc.episodes.length : doc.episodes.length, breaches: doc.breaches, aggregate: overAggregate };
        /* lastCallAt is not moved: a refusal opens no episode, so a caller that
         * keeps calling inside the gap is refused again, not waved through. */
        if (!(await writeDoc(s, key, doc, prior))) continue;
        /* The owner-visible alert: the Caller Log row (counted per refusal, shown in
         * Who Is Calling) plus the function's alert line. Blobs only, either way. */
        await recordCaller({ action: `${action}.guard-refused`, callerId, token: "", userAgent: "" });
        const alert = seam && seam.alert ? seam.alert : ({ callerId: c, action: a, episodes: e, breaches: b }) => console.error(`db-awake-guard: REFUSED ${c}/${a} — ${e} episodes in the last hour, refusal #${b}`);
        await alert({ callerId, action, episodes: doc.episodes.length, breaches: doc.breaches });
        return { allowed: false, guarded: true, episodes: doc.episodes.length, breaches: doc.breaches };
      }
      if (!aggCounted) {
        aggDoc.episodes.push(t);
        aggDoc.episodes.sort((a, b) => a - b);
        if (!(await writeDoc(s, AGGREGATE_KEY, aggDoc, aggPrior))) continue;
      }
      doc.episodes.push(t);
      doc.episodes.sort((a, b) => a - b);
      doc.lastCallAt = Math.max(doc.lastCallAt || t, t);
      if (await writeDoc(s, key, doc, prior)) return { allowed: true, guarded: true, episodes: doc.episodes.length, breaches: doc.breaches || 0 };
    }
    if (pendingBreach) {
      console.error(`db-awake-guard: write contention; refusing ${callerId}/${action} because its breach could not be recorded`);
      await recordCaller({ action: `${action}.guard-refused`, callerId, token: "", userAgent: "" });
      const alert = seam && seam.alert ? seam.alert : ({ callerId: c, action: a, episodes: e, breaches: b }) => console.error(`db-awake-guard: REFUSED ${c}/${a} — ${e} episodes in the last hour, refusal #${b}`);
      await alert({ callerId, action, episodes: pendingBreach.episodes, breaches: pendingBreach.breaches });
      return { allowed: false, guarded: true, episodes: pendingBreach.episodes, breaches: pendingBreach.breaches };
    }
    console.error(`db-awake-guard: write contention; allowing ${callerId}/${action} unchecked`);
    return { allowed: true, guarded: true, episodes: 0, breaches: 0 };
  } catch (e) {
    console.error(`db-awake-guard: Blobs failure; allowing ${callerId}/${action} unchecked (${e.message})`);
    return { allowed: true, guarded: true, episodes: 0, breaches: 0 };
  }
}

/* The kept aggregate state (episode starts across all guarded callers). */
export async function guardAggregateState() {
  const s = store();
  if (!s) return null;
  try { return (await s.get(AGGREGATE_KEY, { type: "json" })) || null; } catch { return null; }
}

/* The kept state for one caller, for the tests and any owner view that wants it. */
export async function guardState(callerId) {
  const s = store();
  if (!s) return null;
  try { return (await s.get(keyFor(callerId), { type: "json" })) || null; } catch { return null; }
}
