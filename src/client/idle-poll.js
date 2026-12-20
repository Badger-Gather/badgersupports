/* The one rhythm every polling page asks on (11 December 2026, Nicholas: "Can we
 * further reduce this? To guarantee low credit usage."). Three pages poll — the bus
 * page every thirty seconds, a form's state every minute, the events blocks every
 * five minutes — and round 2 stopped each after ten untouched minutes. This is the
 * stronger form, shared so the guarantee is one mechanism, not three copies:
 *
 *   - Two untouched minutes and the asking stops. Not slows — stops. A tab nobody
 *     has touched, keyed, wheeled or focused in for two minutes makes no further
 *     network ask of any kind until a person touches it or returns to it.
 *   - A hidden tab pauses at once: the pending ask is cancelled the moment the tab
 *     hides, not merely skipped when it falls due. Returning to the tab resumes —
 *     at once if an ask fell due while it was away, otherwise on the rhythm.
 *   - While the answer stands unchanged the interval doubles, up to four times the
 *     base; a changed answer, or any interaction, puts it back to the base. The
 *     caller hands back a fingerprint of its answer (the state and version, the
 *     blocks, the departures) and the comparison happens here.
 *
 * The caller makes the first ask itself, as it always did, and passes that answer's
 * fingerprint (or its promise) as initialAnswer; this schedules every ask after it.
 * An interaction after the base interval has elapsed asks at once, so a person who
 * comes back to a standing page reads a current answer, not the one from before
 * they left. Nothing here holds a word a person reads. */

export const IDLE_STOP_MS = 2 * 60_000;

const TOUCHES = ["pointerdown", "keydown", "touchstart", "wheel", "focusin"];

export function createIdlePoll({
  baseMs,
  maxMs = baseMs * 4,
  poll,
  initialAnswer = null,
  touches = [],
  alive = () => true,
  doc = document,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let lastTouch = now();
  let lastPoll = now();
  let interval = baseMs;
  let answer = null;      // the last answer's fingerprint; null until one is known
  let stopped = false;    // the two untouched minutes ran out
  let timer = null;
  let forcePending = false;
  let inFlight = false;
  let dead = false;
  let generation = 0;   // bumped by every touch: a poll begun before a touch must not recompute the interval over the touch's reset

  const visible = () => doc.visibilityState === "visible" && !doc.hidden;

  function schedule() {
    if (timer != null) { clearTimer(timer); timer = null; }
    if (dead || stopped || inFlight || !visible()) return;
    const nextAt = Math.min(lastPoll + interval, lastTouch + IDLE_STOP_MS);
    timer = setTimer(fire, Math.max(0, nextAt - now()));
  }

  function fire() {
    timer = null;
    if (dead || inFlight) return;
    if (!alive()) return stop();
    if (!visible()) return; // hidden: paused; visibilitychange resumes
    if (now() - lastTouch >= IDLE_STOP_MS) { stopped = true; return; }
    run();
  }

  async function run() {
    if (dead || inFlight || !visible()) return;
    if (!alive()) return stop();
    inFlight = true;
    lastPoll = now();
    const gen = generation;
    try {
      const fresh = await poll();
      /* A touch during the flight already reset the interval; this older poll's
         answer must not recompute it over that reset (Q-1400). The fingerprint
         still updates: the answer was read, and the next comparison needs it. */
      if (gen === generation) {
        if (fresh != null && fresh === answer) interval = Math.min(maxMs, interval * 2);
        else if (fresh != null) interval = baseMs;
        else interval = Math.min(maxMs, interval * 2); // no answer read: back off too
      }
      if (fresh != null) answer = fresh;
    } catch {
      if (gen === generation) interval = Math.min(maxMs, interval * 2);
    } finally {
      inFlight = false;
      /* A forced ask that arrived while this one was in flight goes now: the
         caller (a restored page) asked again on purpose, and the in-flight
         guard must not swallow it. It still expires at the idle boundary like
         any other ask: if the two untouched minutes ran out while this ask was
         in flight, the queued force does not run (Q-1400). */
      if (forcePending) {
        forcePending = false;
        if (!dead && visible()) {
          if (now() - lastTouch >= IDLE_STOP_MS) stopped = true;
          else { run(); return; }
        }
      }
      schedule();
    }
  }

  /* A person is here: the idle clock and the backoff both start again, and an ask
     that is due — or that the idle stop held back — goes now. */
  function touch(force) {
    if (dead) return;
    if (!alive()) return stop();
    lastTouch = now();
    interval = baseMs;
    generation++;
    if (!visible()) return;
    /* force === true only from a caller that names it (a page restored from the
       browser's keeping asks at once, due or not — the events page's standing
       contract); event listeners pass an event object, never true. */
    if (force === true && inFlight) { forcePending = true; return; }
    if (force === true || stopped || now() - lastPoll >= baseMs) { stopped = false; run(); }
    else schedule();
  }

  function onVisibility() {
    if (!visible()) {
      /* Pause immediately: cancel the pending ask the moment the tab hides. */
      if (timer != null) { clearTimer(timer); timer = null; }
      return;
    }
    touch(); // returning to the tab is an interaction
  }

  const names = [...new Set([...TOUCHES, ...touches])];
  for (const name of names) doc.addEventListener(name, touch, { passive: true });
  doc.addEventListener("visibilitychange", onVisibility);

  function stop() {
    dead = true;
    if (timer != null) { clearTimer(timer); timer = null; }
    for (const name of names) doc.removeEventListener(name, touch);
    doc.removeEventListener("visibilitychange", onVisibility);
  }

  if (initialAnswer != null) {
    Promise.resolve(initialAnswer).then((a) => { if (a != null && answer == null) answer = a; }, () => {});
  }
  schedule();

  return { touch, stop, get stopped() { return stopped; } };
}
