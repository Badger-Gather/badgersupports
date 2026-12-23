/* Every page: the phone Menu button, and sub-menus that close when another opens. Escape closes
   the innermost thing open — a sub-menu first, then the phone menu — and puts focus back on what
   opened it. A click or tap outside closes both; so does widening the window past the phone layout,
   and coming Back to a page the browser kept. Nothing traps focus: Tab leaves the menu as it would
   any list of links. Without this file the navigation still works (see layout.mjs). */

/* Email links copy their address and offer the mail program as a choice, never as a surprise. */
import "./email.js";

/* The Accessibility settings panel: the footer's link and the floating button open it, and
   its choices are kept on this device (the head script in layout.mjs laid the saved ones on
   before first paint; this module keeps them in step). */
import "./accessibility.js";

const toggle = document.querySelector("[data-menu-toggle]");
/* The initials stay visible until a portrait has loaded; a failed photo never blanks a profile. */
const teamPortraits = [...document.querySelectorAll("img[data-team-portrait]")];
let portraitObserver = null;
function activatePortrait(image, eager = true) {
  const source = image.getAttribute("data-src");
  if (!source) return;
  portraitObserver?.unobserve(image);
  image.removeAttribute("data-src");
  /* The width choices go on before the address, so the browser picks from them, not the fallback. */
  const srcset = image.getAttribute("data-srcset");
  if (srcset) { image.srcset = srcset; image.removeAttribute("data-srcset"); }
  if (eager) image.loading = "eager";
  image.src = source;
  if (image.complete) revealPortrait(image);
}
function revealPortrait(image) {
  image.closest("picture")?.classList.toggle("is-loaded", image.naturalWidth > 0);
}
for (const image of teamPortraits) {
  image.addEventListener("load", () => revealPortrait(image));
  image.addEventListener("error", () => revealPortrait(image));
  if (image.complete) revealPortrait(image);
}
/* Portraits start loading a little before they scroll into view, so a row is ready as it
   arrives rather than blank at first sight; rows further down still wait, so speculative rows
   never compete with the ones being read. */
const deferredPortraits = teamPortraits.filter(image => image.hasAttribute("data-src"));
if (deferredPortraits.length) {
  if (typeof IntersectionObserver === "function") {
    portraitObserver = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) activatePortrait(entry.target);
    }, { rootMargin: "600px 0px" });
    for (const image of deferredPortraits) portraitObserver.observe(image);
  } else for (const image of deferredPortraits) activatePortrait(image, false);
  document.addEventListener("focusin", event => {
    const image = event.target.closest?.(".person-link")?.querySelector("img[data-team-portrait][data-src]");
    if (image) activatePortrait(image);
  });
}
const nav = document.getElementById("site-nav");
const phone = matchMedia("(max-width: 860px)"); // the phone layout in layout.css
const menuOpen = () => !!toggle && toggle.getAttribute("aria-expanded") === "true";
/* Motion stands down for a visitor who asks for less of it, by system or by the
   Accessibility panel: entrances and exits alike land at once (Q-1259). */
const motionOff = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-motion");
function setMenu(open, refocus) {
  if (!toggle || !nav) return;
  toggle.setAttribute("aria-expanded", String(open));
  /* A close lands when it is requested (Q-1259 fix, 13 Dec 2026): the class
     comes off in the same task, so the menu is closed — not painted, not
     open — from that moment. An earlier build held .is-open for the exit's
     144ms under a .nav-exiting state; that hold kept the menu shown against
     Escape and outside-click closes and failed the menu contract. The kit
     exit motion still runs on the pop dialogs (data-motion-pop), whose
     drivers read their own state; menus enter with motion and close at once. */
  nav.classList.toggle("is-open", open);
  /* A closed menu leaves no submenu hanging open inside it (Q-1422): the
     reset paths — breakpoint change, a restored page, Escape, an outside
     press — all land here, so the submenus close here too. */
  if (!open) for (const d of menus) d.open = false;
  if (!open && refocus) toggle.focus();
}
if (toggle && nav) {
  toggle.addEventListener("click", () => setMenu(!menuOpen()));
  phone.addEventListener("change", () => { if (!phone.matches) setMenu(false); });
  window.addEventListener("pageshow", (e) => { if (e.persisted) setMenu(false); });
}

const menus = [...document.querySelectorAll("details[data-nav]")];
/* A sub-menu closes when the close is requested (Q-1259 fix, 13 Dec 2026):
   open comes off in the same task on every close path — summary press,
   Escape, focus-out, outside click, another menu opening. An earlier build
   held the menu open for the exit's 144ms under a .sub-exiting state; that
   hold broke the standing menu contract (Escape closes, focus returns) and
   swallowed the next Escape, which found this menu still open. The entrance
   still plays the kit dropdown motion; the exit motion runs on the pop
   dialogs, whose drivers read their own state. */
function closeMenu(d) {
  if (!d.open) return;
  d.open = false;
}
for (const d of menus) {
  d.addEventListener("toggle", () => {
    if (d.open) {
      for (const other of menus) if (other !== d) closeMenu(other);
    }
  });
  /* a press on an open summary is a close: hold the native toggle so every
     close goes through closeMenu, the one door */
  d.querySelector("summary")?.addEventListener("click", (e) => {
    if (d.open) { e.preventDefault(); closeMenu(d); }
  });
}
document.addEventListener("keydown", (e) => {
  // a dialog, or a control that already used the key, has its own Escape
  if (e.key !== "Escape" || e.defaultPrevented || e.target.closest?.("dialog")) return;
  const open = menus.find((d) => d.open);
  if (open) { closeMenu(open); open.querySelector("summary").focus(); }
  else if (menuOpen()) setMenu(false, true);
});
/* Focus leaving an open sub-menu closes it (WF89-70), matching the outside-click rule:
   a menu the visitor has tabbed past does not stay hanging over the page. */
document.addEventListener("focusout", (e) => {
  if (!e.relatedTarget) return;
  for (const d of menus) if (d.open && !d.contains(e.relatedTarget)) closeMenu(d);
});
document.addEventListener("click", (e) => {
  for (const d of menus) if (d.open && !d.contains(e.target)) closeMenu(d);
  if (menuOpen() && !nav.contains(e.target) && !toggle.contains(e.target)) setMenu(false);
});

/* The Safety Exit: one press of the pill, or Escape three times in quick succession, leaves at
   once — no confirmation, nothing asked first. The destination opens in a new tab, and this
   tab is replaced by it too, its entry in the history overwritten, so Back does not bring the
   site back; the script also tries to close this tab outright, which a browser only allows
   for a tab the page itself opened, so the replace is what guarantees the leaving. The pill
   is a plain link and still leaves without this file. Leaving is never measured: nothing
   here sends anything of its own, to anyone. */
const safetyExit = document.querySelector("a[data-safety-exit]");
/* Only the pill itself counts: an anchor, with an https destination. Any other element
   carrying the mark, or a destination that is not https, leaves by the default instead —
   a planted marker can never send the exit to nowhere or to a script. */
function safetyExitUrl() {
  try { const u = new URL(safetyExit?.href || ""); if (u.protocol === "https:") return u.href; } catch {}
  return "https://www.google.com/";
}
function leaveQuickly() {
  const url = safetyExitUrl();
  window.open(url, "_blank");
  window.location.replace(url);
  window.close();
}
if (safetyExit) {
  safetyExit.addEventListener("click", (e) => { e.preventDefault(); leaveQuickly(); });
}
let escapes = [];
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.repeat) return;
  const now = performance.now();
  escapes = escapes.filter((t) => now - t < 1000);
  escapes.push(now);
  if (escapes.length >= 3) { escapes = []; leaveQuickly(); }
});

/* Icons: every kind in MOVING has a move (motion.css) and keeps it — no icon loses its move.
   When a move may start is the owner's rule, restated 12 Nov 2026 (21:07): never on scroll
   into view, never on hover, never on focus — only on a click, and a click plays only the
   single icon closest to the click point (the listener below). The class comes off when
   every part has finished, so the next click can play it again. The plus is not in MOVING:
   it has no move — its turn into a minus is a transition, in motion.css. */
const MOVING = new Set(["arrow", "back", "down", "out", "pin", "mail", "calendar", "chat", "scissors", "bulb", "house", "badge", "question", "star", "check", "play", "pause", "jar", "pencil", "ribbon", "search", "account", "paw", "instagram", "tiktok", "linkedin", "win", "sliders", "close", "hand"]);
const turns = new WeakMap();
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
function playIcon(ic) {
  if (reduce.matches || !ic || !MOVING.has(ic.getAttribute("data-i"))) return;
  const turn = (turns.get(ic) || 0) + 1;
  turns.set(ic, turn);
  ic.classList.remove("i-press");
  void ic.getBoundingClientRect();
  ic.classList.add("i-press");
  const done = () => { if (turns.get(ic) === turn) ic.classList.remove("i-press"); };
  const moves = typeof ic.getAnimations === "function" ? ic.getAnimations({ subtree: true }) : [];
  if (moves.length) Promise.all(moves.map((a) => a.finished.catch(() => {}))).then(done);
  else setTimeout(done, 1200);
}
/* A click — anywhere — plays the one move whose icon sits closest to the click point, and
   no other: not the other icons of the button pressed, not every icon on the page. A click
   on an icon itself is distance zero, so the icon clicked is always the one that plays. */
document.addEventListener("click", (e) => {
  if (reduce.matches) return;
  let best = null, bestD = Infinity;
  for (const ic of document.querySelectorAll("[data-i]")) {
    if (!MOVING.has(ic.getAttribute("data-i")) || !ic.getClientRects().length) continue;
    const r = ic.getBoundingClientRect();
    const dx = e.clientX < r.left ? r.left - e.clientX : e.clientX > r.right ? e.clientX - r.right : 0;
    const dy = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = ic; }
  }
  if (best) playIcon(best);
}, { passive: true });

/* A link to a folded answer (#q-…) opens it. */
function openTarget() {
  let id;
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  const el = id ? document.getElementById(id) : null;
  if (el && el.tagName === "DETAILS") el.open = true;
}
window.addEventListener("hashchange", openTarget);
openTarget();

/* Someone signed in to the staff page on this browser: load the edit button. It is not published
   with the site's pages (source-exposure audit, F-1): the API serves it only to a signed-in staff
   session, so a browser whose session has ended simply gets nothing. It asks the server who that
   is, and draws nothing for anyone who may not change words (edit.js). */
if (/(?:^|;\s*)bss_staff_hint=1(?:;|$)/.test(document.cookie)) import("/api/staff/client/edit.js").catch(() => {});

/* The Director Sign-In pop-up (layout.mjs): pressing the footer's link opens it and starts the
   move to Connect on its own — the pop-up is the signing-in state, so there is no second press.
   A director Connect already knows is brought straight back to the staff page; anyone else
   lands on Connect's sign-in page. Closing the pop-up — its ×, Escape, or a press on the scrim
   behind it — calls the move off, and the link inside it goes to the same place at once if the
   automatic move stalls. Without a working dialog the link is left alone: it goes to the staff
   page, whose own button signs in as it always has. Coming Back to a page the browser kept
   closes a pop-up left open, so nobody returns to a move already made. */
const signinLink = document.querySelector("[data-signin-open]");
const signinPop = document.querySelector("[data-signin-pop]");
if (signinLink && signinPop && typeof signinPop.showModal === "function") {
  const START = "/api/auth/start?return=/staff/";
  /* The retry link points at the staff page in the markup; with the script running it goes
     straight to the sign-in start, like the staff page's own button. */
  const retry = signinPop.querySelector(".signin-pop-retry a");
  if (retry) retry.href = START;
  let timer = null;
  const callOff = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
  signinLink.addEventListener("click", (e) => {
    /* A press another control claimed, or a changed press (a modifier key, a
       button other than the main one), is left to the browser (P18-23), as
       the Alumni handler below already leaves it. */
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (signinPop.open) return;
    signinPop.showModal();
    timer = setTimeout(() => { timer = null; location.assign(START); }, 800);
  });
  signinPop.addEventListener("close", callOff);
  signinPop.querySelector("[data-signin-close]")?.addEventListener("click", () => signinPop.close());
  signinPop.addEventListener("click", (e) => { if (e.target === signinPop) signinPop.close(); });
  window.addEventListener("pageshow", (e) => { if (e.persisted && signinPop.open) signinPop.close(); });
}

/* The Alumni pop-up (layout.mjs draws it; its words are the Email List page's): pressing an
   Alumni link — in the navigation, the footer, or a page — opens the invite over the page
   the visitor is on, once per visit: this tab remembers in sessionStorage, so pressing
   Alumni again, or going back and forth, goes straight to the page. Closing the invite —
   its Close button or Escape — completes the press and lands on the Alumni page; pressing
   it while already there just closes. Its own button goes straight to the email list form
   and is left to navigate on its own. It is shown without showModal: nothing traps focus,
   and the Safety Exit pill stays pressable while it is up. Not inside a frame (the staff page's previews frame pages). Without a working dialog
   the links are left alone: they go to the Alumni page as they always have. */
const alumniPop = document.querySelector("[data-alumni-pop]");
if (alumniPop && window.self === window.top && typeof alumniPop.show === "function") {
  const KEY = "bss-alumni-pop";
  const seen = () => { try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; } };
  const mark = () => { try { sessionStorage.setItem(KEY, "1"); } catch { /* storage off: it may show again */ } };
  const isAlumni = (url) => url.pathname.replace(/\/$/, "") === "/join/alumni";
  let dest = null, viaCta = false;
  for (const a of document.querySelectorAll("a[href]")) {
    if (a.target && a.target !== "_self") continue;
    let url;
    try { url = new URL(a.href); } catch { continue; }
    if (url.origin !== location.origin || !isAlumni(url)) continue;
    a.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || seen() || alumniPop.open) return;
      e.preventDefault();
      mark();
      dest = a.href;
      alumniPop.show();
      alumniPop.querySelector("[data-alumni-close]")?.focus();
    });
  }
  alumniPop.querySelector("[data-alumni-cta]")?.addEventListener("click", () => { viaCta = true; });
  alumniPop.querySelector("[data-alumni-close]")?.addEventListener("click", () => alumniPop.close());
  alumniPop.addEventListener("keydown", (e) => { if (e.key === "Escape") alumniPop.close(); });
  alumniPop.addEventListener("close", () => {
    const go = dest;
    dest = null;
    const here = location.pathname.replace(/\/$/, "");
    if (!viaCta && go && new URL(go).pathname.replace(/\/$/, "") !== here) location.assign(go);
    viaCta = false;
  });
  window.addEventListener("pageshow", (e) => { if (e.persisted && alumniPop.open) { viaCta = true; alumniPop.close(); } });
}

/* The Associated Students of Madison pop-up (layout.mjs): pressing the Students' name in the
   footer's funding line opens the small card holding their logo, and the logo links on to
   the Students' own site. Closing the pop-up — its Close button, Escape, or a press on the
   scrim behind it — just closes it; nothing else follows from it. Without a working dialog
   the link is left alone: it goes to the Students' site, as it should. Coming Back to a page
   the browser kept closes a pop-up left open. */
const asmLink = document.querySelector("[data-asm-open]");
const asmPopEl = document.querySelector("[data-asm-pop]");
if (asmLink && asmPopEl && typeof asmPopEl.showModal === "function") {
  asmLink.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (asmPopEl.open) return;
    asmPopEl.showModal();
  });
  asmPopEl.querySelector("[data-asm-close]")?.addEventListener("click", () => asmPopEl.close());
  asmPopEl.addEventListener("click", (e) => { if (e.target === asmPopEl) asmPopEl.close(); });
  window.addEventListener("pageshow", (e) => { if (e.persisted && asmPopEl.open) asmPopEl.close(); });
}

/* Pop surfaces: the kit's entrance+exit primitive on the site's dialogs
   (Q-1259, kit v1.5.0 motion-overlay adopted). Every dialog the site opens —
   the Accessibility panel, the sign-in, Alumni and Students pop-ups, the
   email pop-up, the resource and ribbon dialogs — grows from the control
   that opened it and exits back toward it about 20% shorter, driven by the
   data-motion-state rules in motion.css. The shim wraps the native methods
   once, here, so no dialog's own driver changes: an entrance is marked when
   the dialog opens, a close first plays the exit and then really closes,
   and Escape (the dialog's cancel event) is routed through the same exit.
   Reopening inside an exit cancels it. Reduced motion — the system's or the
   panel's — skips every delay and lands at once, as it does today. */
const POP_CLASSES = ["a11y-panel", "signin-pop", "alumni-pop", "asm-pop", "email-pop", "res-dialog", "ribbon-dialog"];
const isPop = (d) => d instanceof HTMLDialogElement && POP_CLASSES.some((c) => d.classList.contains(c));
const motionMs = (d, name, fallback) => {
  const v = parseFloat(getComputedStyle(d).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
};
const rawShowModal = HTMLDialogElement.prototype.showModal;
const rawShow = HTMLDialogElement.prototype.show;
const rawClose = HTMLDialogElement.prototype.close;
function popEnter(d) {
  if (d._popExitTimer) { clearTimeout(d._popExitTimer); d._popExitTimer = null; }
  const trigger = document.activeElement;
  d.setAttribute("data-motion-pop", "");
  try {
    const dr = d.getBoundingClientRect();
    const tr = trigger && trigger !== d && trigger.getBoundingClientRect ? trigger.getBoundingClientRect() : null;
    if (tr && dr.width && dr.height) d.style.setProperty("--motion-origin", `${(((tr.left + tr.width / 2 - dr.left) / dr.width) * 100).toFixed(1)}% ${(((tr.top + tr.height / 2 - dr.top) / dr.height) * 100).toFixed(1)}%`);
  } catch { /* an origin is a refinement; the entrance plays without it */ }
  if (!d._popArmed) {
    d._popArmed = true;
    d.addEventListener("cancel", (e) => { e.preventDefault(); d.close(); });
  }
  if (motionOff()) { d.removeAttribute("data-motion-state"); return; }
  d.dataset.motionState = "entering";
  const enter = motionMs(d, "--motion-enter", 200);
  d._popEnterTimer = setTimeout(() => { if (d.dataset.motionState === "entering") d.removeAttribute("data-motion-state"); }, enter + 40);
}
HTMLDialogElement.prototype.showModal = function (...args) {
  const was = this.open;
  const r = rawShowModal.apply(this, args);
  if (!was && this.open && isPop(this)) popEnter(this);
  return r;
};
HTMLDialogElement.prototype.show = function (...args) {
  const was = this.open;
  const r = rawShow.apply(this, args);
  if (!was && this.open && isPop(this)) popEnter(this);
  return r;
};
HTMLDialogElement.prototype.close = function (...args) {
  if (!isPop(this) || !this.open || this.dataset.motionState === "exiting") return rawClose.apply(this, args);
  const exit = motionOff() ? 0 : motionMs(this, "--motion-exit", 160);
  if (!exit) { this.removeAttribute("data-motion-state"); return rawClose.apply(this, args); }
  if (this._popEnterTimer) { clearTimeout(this._popEnterTimer); this._popEnterTimer = null; }
  this.dataset.motionState = "exiting";
  const d = this;
  d._popExitTimer = setTimeout(() => {
    d._popExitTimer = null;
    d.removeAttribute("data-motion-state");
    rawClose.apply(d, args);
  }, exit);
};
