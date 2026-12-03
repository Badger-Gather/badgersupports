/* Section navigation (src/render/secnav.mjs): mark the segment for the section in view
 * (WF89-69), so the bar works as a position indicator as well as a jump list. The segment
 * whose hash target is nearest above the middle of the screen is current; on arrival and
 * on a segment press the address hash names the section until scrolling says otherwise.
 * Segments pointing at another page are never marked. Without this file every segment
 * still works as a link; nothing is marked. */

for (const nav of document.querySelectorAll("[data-secnav]")) {
  const links = [...nav.querySelectorAll("a.secnav-item")].filter((a) => a.getAttribute("href")?.startsWith("#"));
  const targets = links.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  if (!links.length || !targets.length) continue;
  const mark = (current) => {
    for (const a of links) {
      if (a === current) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
  };
  const fromHash = () => {
    const hit = links.find((a) => a.getAttribute("href") === location.hash);
    if (hit) mark(hit);
    return !!hit;
  };
  const fromScroll = () => {
    const mid = window.scrollY + window.innerHeight * 0.4;
    let current = null;
    for (const a of links) {
      const el = document.querySelector(a.getAttribute("href"));
      if (el && el.getBoundingClientRect().top + window.scrollY <= mid) current = a;
    }
    mark(current || links[0]);
  };
  let ticking = false;
  addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; fromScroll(); });
  }, { passive: true });
  addEventListener("hashchange", fromHash);
  for (const a of links) a.addEventListener("click", () => mark(a));
  if (!fromHash()) fromScroll();
}
