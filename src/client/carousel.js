/* The Drop In This Week photo carousel (src/render/blocks/schedule.mjs). The track is an
   ordinary scrollable list — touch and sideways scrolling work without this file — and this
   adds the previous / next buttons, the dots and the arrow keys.
 *
 * It advances on its own every few seconds only while nobody is using it: reduced motion
 * turns the advance off entirely, hovering or focusing pauses it, and the first touch,
 * scroll or press stops it for good. The timetable above it is re-rendered live by
 * schedule.js, which replaces the whole section, so a carousel that arrives with that
 * replacement is picked up and set going too. */

import { t } from "./text.js";

const ADVANCE_MS = 7000;

function init(root) {
  if (root.dataset.carouselReady) return;
  root.dataset.carouselReady = "1";
  const track = root.querySelector("[data-carousel-track]");
  const prev = root.querySelector("[data-carousel-prev]");
  const next = root.querySelector("[data-carousel-next]");
  const dots = [...root.querySelectorAll("[data-carousel-dot]")];
  const pauseBtn = root.querySelector("[data-carousel-pause]");
  const status = root.querySelector("[data-carousel-status]");
  const items = [...track.children];
  if (items.length < 2) return;
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-motion");
  const current = () => {
    const left = track.getBoundingClientRect().left;
    let best = 0, dist = Infinity;
    items.forEach((li, i) => { const d = Math.abs(li.getBoundingClientRect().left - left); if (d < dist) { dist = d; best = i; } });
    return best;
  };
  const update = () => {
    const i = current();
    dots.forEach((d, j) => { if (j === i) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
    status.textContent = t("carousel.count", { n: i + 1, total: items.length });
  };
  const go = (i) => {
    const j = (i + items.length) % items.length;
    track.scrollTo({ left: items[j].offsetLeft - track.offsetLeft, behavior: reduce() ? "auto" : "smooth" });
  };
  let timer = null, stopped = false, userPaused = false;
  /* The two advance holds (Q-1424), declared with the rest of the state so
     play() can read them: the pointer resting on the carousel, and focus
     anywhere inside it. */
  let hovering = false, focusing = false;
  const stop = () => { stopped = true; if (timer) { clearTimeout(timer); timer = null; } syncPauseBtn(); };
  const tick = () => {
    timer = null;
    /* A carousel whose section was replaced is gone (Q-2547): it schedules
       nothing further and its document listener removes itself below. */
    if (!root.isConnected) return;
    /* Reduced motion is re-checked at every advance (Q-1424): enabling it
       after the advance was scheduled stops the next one, not just the
       smooth scroll. */
    if (stopped || reduce()) return;
    go(current() + 1);
    timer = setTimeout(tick, ADVANCE_MS);
  };
  const play = () => { if (!userPaused && !stopped && !timer && !reduce() && !document.hidden && !hovering && !focusing) timer = setTimeout(tick, ADVANCE_MS); };
  /* The control's state is whether the advance is held, by a pause or by the
     stop (Q-1424): either way it reads pressed and offers Play. */
  const syncPauseBtn = () => {
    if (!pauseBtn) return;
    const held = userPaused || stopped;
    pauseBtn.setAttribute("aria-pressed", String(held));
    pauseBtn.setAttribute("aria-label", t(held ? "carousel.play" : "carousel.pause"));
  };
  /* Navigating ends a visitor's pause and the advance resumes; with no pause in force,
     the first interaction still stops the advance for good, as before. */
  const navigate = (fn) => {
    if (userPaused) { userPaused = false; syncPauseBtn(); pause(); fn(); play(); }
    else { stop(); fn(); }
  };
  const pause = () => { if (timer) { clearTimeout(timer); timer = null; } };
  prev.addEventListener("click", () => navigate(() => go(current() - 1)));
  next.addEventListener("click", () => navigate(() => go(current() + 1)));
  dots.forEach((d, j) => d.addEventListener("click", () => navigate(() => go(j))));
  pauseBtn?.addEventListener("click", () => {
    if (userPaused || stopped) { userPaused = false; stopped = false; syncPauseBtn(); play(); }
    else { userPaused = true; syncPauseBtn(); pause(); }
  });
  root.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    navigate(() => go(current() + (e.key === "ArrowRight" ? 1 : -1)));
    e.preventDefault();
  });
  track.addEventListener("pointerdown", () => { userPaused = false; syncPauseBtn(); stop(); });
  track.addEventListener("wheel", () => { userPaused = false; syncPauseBtn(); stop(); }, { passive: true });
  /* The advance stays paused while either pause condition holds (Q-1424):
     the pointer resting on the carousel, or focus anywhere inside it.
     Leaving one while the other still holds does not resume it. */
  root.addEventListener("pointerenter", () => { hovering = true; pause(); });
  root.addEventListener("pointerleave", () => { hovering = false; if (!focusing) play(); });
  root.addEventListener("focusin", () => { focusing = true; pause(); });
  root.addEventListener("focusout", (e) => {
    if (e.relatedTarget && root.contains(e.relatedTarget)) return;
    focusing = false;
    if (!hovering) play();
  });
  /* The visibility listener is the carousel's one document-level hold:
     when its section has been replaced it removes itself and clears the
     timer, so a detached carousel neither advances nor accumulates
     (Q-2547). */
  const onVisibility = () => {
    if (!root.isConnected) { document.removeEventListener("visibilitychange", onVisibility); pause(); return; }
    if (document.hidden) pause(); else play();
  };
  document.addEventListener("visibilitychange", onVisibility);
  /* Detach cleanup removes the document listener immediately when the
     carousel leaves the document, not only when a visibility change
     happens to fire afterwards. */
  const dispose = () => { document.removeEventListener("visibilitychange", onVisibility); pause(); };
  disposers.set(root, dispose);
  track.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
  update();
  syncPauseBtn();
  play();
}

const disposers = new WeakMap();
for (const el of document.querySelectorAll("[data-carousel]")) init(el);
new MutationObserver((muts) => {
  for (const m of muts) {
    for (const n of m.removedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches?.("[data-carousel]")) disposers.get(n)?.();
      n.querySelectorAll?.("[data-carousel]").forEach((el) => disposers.get(el)?.());
    }
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches?.("[data-carousel]")) init(n);
      n.querySelectorAll?.("[data-carousel]").forEach(init);
    }
  }
}).observe(document.body, { childList: true, subtree: true });
