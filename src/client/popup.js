/* The page pop-up (src/render/blocks/popup.mjs draws it, at the end of the page): a notice one
   page shows its visitors, put there from the staff page's Sections panel. Like the Alumni
   pop-up (site.js) it is shown without showModal: nothing traps focus, and the Safety Exit
   pill stays pressable while it is up. It shows once per visitor per pop-up — closing it (its
   Close button, Escape, or a press outside it) is remembered on this device against the
   pop-up's stamp of what it says, so an edited pop-up shows again and an unchanged one does
   not nag. It never shows for a visitor who asked for reduced motion (the site's own setting
   or the system's), inside a frame, or while the page is being edited; if editing starts
   while it is up, it closes. A staff member previewing it asks by address — ?pop=<the
   pop-up's id> — with the staff hint cookie set, and sees it whatever the other answers are.
   Without a working dialog the pop-up simply never opens; the page reads the same. */

import { popKey, popShouldShow } from "./pop-state.mjs";

const pop = document.querySelector("[data-page-pop]");
if (pop && typeof pop.show === "function") {
  const id = pop.dataset.popId;
  const stamp = pop.dataset.popStamp;
  const key = popKey(id);
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const mark = () => { try { localStorage.setItem(key, stamp); } catch { /* storage off: it may show again */ } };
  const preview = new URLSearchParams(location.search).get("pop") === id && document.cookie.split("; ").includes("bss_staff_hint=1");
  const show = () => {
    const reduced = document.documentElement.classList.contains("a11y-motion") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const editing = document.documentElement.classList.contains("is-editing");
    if (!popShouldShow({ stamp, dismissedStamp: read(), reducedMotion: reduced, framed: window.self !== window.top, editing, preview })) return;
    pop.show();
    pop.querySelector("[data-pop-close]")?.focus();
  };
  pop.querySelector("[data-pop-close]")?.addEventListener("click", () => pop.close());
  pop.addEventListener("keydown", (e) => { if (e.key === "Escape") pop.close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pop.open) pop.close(); });
  document.addEventListener("pointerdown", (e) => { if (pop.open && !pop.contains(e.target)) pop.close(); });
  pop.addEventListener("close", mark);
  new MutationObserver(() => { if (pop.open && !preview && document.documentElement.classList.contains("is-editing")) pop.close(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true });
  else show();
}
