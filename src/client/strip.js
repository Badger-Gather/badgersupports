/* Previous / next buttons and position dots for a photo strip — the same controls the week's
   carousel carries (consistency H-10, 3 Dec 2026). The strip is an ordinary scrollable list
   without this file; nothing moves on its own. */

import { t } from "./text.js";

for (const strip of document.querySelectorAll("[data-strip]")) {
  const track = strip.querySelector(".strip-track");
  const prev = strip.querySelector("[data-strip-prev]");
  const next = strip.querySelector("[data-strip-next]");
  const count = strip.querySelector("[data-strip-count]");
  const dots = [...strip.querySelectorAll("[data-strip-dot]")];
  const items = [...track.children];
  const current = () => {
    const left = track.getBoundingClientRect().left;
    let best = 0, dist = Infinity;
    items.forEach((li, i) => { const d = Math.abs(li.getBoundingClientRect().left - left); if (d < dist) { dist = d; best = i; } });
    return best;
  };
  const update = () => {
    const i = current();
    prev.disabled = i === 0;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    dots.forEach((d, j) => { if (j === i) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
    count.textContent = t("strip.count", { n: i + 1, total: items.length });
  };
  const goTo = (i) => {
    const j = Math.max(0, Math.min(items.length - 1, i));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left: items[j].offsetLeft - track.offsetLeft, behavior: reduce ? "auto" : "smooth" });
  };
  const go = (dir) => goTo(current() + dir);
  prev.addEventListener("click", () => go(-1));
  next.addEventListener("click", () => go(1));
  dots.forEach((d, j) => d.addEventListener("click", () => goTo(j)));
  track.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
  update();
}
