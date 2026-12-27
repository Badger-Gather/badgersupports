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
