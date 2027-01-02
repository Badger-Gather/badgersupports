/* The Get Involved page's two moving parts (src/render/blocks/gihero.mjs, gilife.mjs).
 *
 * The hero gallery: arrows only — it never advances on its own, so there is nothing to
 * pause. The slides stand stacked in the page; this shows one at a time and speaks its
 * caption through the strip's live region. The arrows stay hidden until this file wires
 * them, so nobody is offered a control that does nothing.
 *
 * Why join: the open item's photo stands beside the list. Every item's photo is in the
 * page, stacked; opening an item shows its photo. In a browser without named <details>
 * exclusivity more than one item can stand open — the photo follows the one opened last,
 * which is the item the reader just chose. */

for (const root of document.querySelectorAll("[data-gi-gallery]")) {
  const slides = [...root.querySelectorAll("[data-gi-slide]")];
  const caption = root.querySelector("[data-gi-caption]");
  const prev = root.querySelector("[data-gi-prev]");
  const next = root.querySelector("[data-gi-next]");
  if (slides.length < 2 || !caption || !prev || !next) continue;
  let index = 0;
  const show = (i) => {
    index = (i + slides.length) % slides.length;
    slides.forEach((s, j) => { s.hidden = j !== index; });
    caption.textContent = slides[index].dataset.caption || "";
  };
  prev.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  prev.hidden = false;
  next.hidden = false;
}

for (const root of document.querySelectorAll("[data-gi-life]")) {
  const section = root.closest("section");
  const photos = section ? [...section.querySelectorAll("[data-gi-life-photo]")] : [];
  const items = [...root.querySelectorAll("details[data-gi-life-item]")];
  if (!photos.length || photos.length !== items.length) continue;
  items.forEach((d, i) => d.addEventListener("toggle", () => {
    if (d.open) photos.forEach((p, j) => { p.hidden = j !== i; });
    /* With every item closed the first photo stands again, so the photo beside the
       list never belongs to an item the reader has just shut. */
    else if (!items.some((x) => x.open)) photos.forEach((p, j) => { p.hidden = j !== 0; });
  }));
}
