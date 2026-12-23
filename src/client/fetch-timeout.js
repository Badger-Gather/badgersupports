/* One deadline for the browser's reads and sends, shared by the modules that used to await
 * fetch with no limit at all (blank-screen audit, 4 December 2026). A request that hangs — a
 * stalled function, a waking database, a network that never answers and never refuses — is
 * aborted when the deadline passes, so the caller's own failure state takes over instead of
 * its loading line standing forever. A failure was always handled; only the endless wait was
 * not, and this is the one mechanism that turns the second into the first.
 *
 * The deadline covers the answer's body as well as its arrival: the signal stays armed until
 * the caller clears it, and every caller clears it once it has read the answer (or failed
 * trying) — a body that stalls mid-read is the same hang wearing a second coat. Clearing
 * after the answer is in is a no-op, and aborting a settled request changes nothing.
 *
 * Nothing here holds a word of its own: every line a person reads on the far side of a
 * deadline comes from the caller's own text table, as it always has. */

export function deadline(ms = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return { signal: ctl.signal, clear: () => clearTimeout(timer) };
}

/* One signal that aborts when any of its sources aborts. AbortSignal.any carries
 * this where the browser has it (Safari 17.4 and later); where it does not, a
 * controller forwards each source's abort instead (Q-3028) — evaluating
 * AbortSignal.any unguarded threw before the request was even built on those
 * browsers, so every attempt failed identically. A source already aborted
 * aborts the combined signal at once. */
export function combineSignals(signals) {
  if (typeof AbortSignal.any === "function") return AbortSignal.any(signals);
  const ctl = new AbortController();
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) { ctl.abort(s.reason); break; }
    s.addEventListener("abort", () => ctl.abort(s.reason), { once: true });
  }
  return ctl.signal;
}

/* Q-2113 — the two action guards that sit beside the deadline, following the
 * same shared-helper shape. Nothing here holds a word of its own: the words a
 * person reads still come from the caller's own text table. */

/* The result-reporting guard: an action reports success only when its call
 * actually succeeded. runAction takes the call (a promise, or a function
 * returning one) and routes its settled outcome: a rejection is a failure; a
 * settled value carrying a boolean `ok` that is false — a fetch Response, or
 * one of this site's JSON answers, which carry the same field — is a failure;
 * anything else is a success. The success path runs only on success, so a
 * caller cannot show its saved/sent words for a call that failed. The returned
 * promise never rejects: it settles to { ok: true, value } or
 * { ok: false, error } (error is the rejection reason, or the failed value). */
export async function runAction(action, { onSuccess, onFailure } = {}) {
  let value;
  try {
    value = typeof action === "function" ? await action() : await action;
  } catch (error) {
    if (onFailure) onFailure(error);
    return { ok: false, error };
  }
  if (value && typeof value.ok === "boolean" && !value.ok) {
    if (onFailure) onFailure(value);
    return { ok: false, error: value };
  }
  if (onSuccess) onSuccess(value);
  return { ok: true, value };
}

/* The latest-wins guard: a load that is started again supersedes the earlier
 * attempt, and only the newest attempt may paint its answer. begin() hands
 * out the token for a new attempt; isCurrent(token) is false from the moment
 * a newer attempt begins, so a slow earlier answer arriving late is dropped
 * instead of overwriting the newer one. run(action, apply) wraps the pair:
 * apply(value) runs only if the attempt is still the latest when the call
 * settles, and a rejection reaches apply only the same way, as
 * apply(undefined, error). */
export function createLatestWins() {
  let current = 0;
  return {
    begin() { return ++current; },
    isCurrent(token) { return token === current; },
    async run(action, apply) {
      const token = ++current;
      let value, error, failed = false;
      try { value = typeof action === "function" ? await action() : await action; }
      catch (e) { failed = true; error = e; }
      if (token !== current) return { applied: false };
      apply(failed ? undefined : value, failed ? error : undefined);
      return { applied: true };
    },
  };
}
