/* The Accessibility settings panel (src/render/layout.mjs draws it on every page): the
   footer's Accessibility link and the floating button at the bottom left open it as a
   dialog; every choice applies at once, with no Save, and is kept on this device only,
   in localStorage under a versioned key — never sent anywhere, never measured (the
   panel carries data-analytics="off" like the other pop-ups). The head script in
   layout.mjs lays the saved choices on before first paint; this file keeps them in
   step from then on. Precedence, per the panel research: the site's accessible
   default, then the visitor's system preference, then an explicit choice here,
   which overrides only its own dimension. Reset takes the stored choices away and
   the page follows the system again. */

import { t } from "./text.js";

const KEY = "bss-a11y-v1";
const DEFAULTS = { text: 100, theme: "system", contrast: false, motion: "system", spacing: false, underline: false, focus: false };
const TEXT_SIZES = [100, 125, 150];
const THEMES = ["system", "light", "dark"];
const MOTIONS = ["system", "reduce"];

/* Stored values are never trusted: anything outside the allowed lists falls back to
   the default for that one choice. */
function clean(raw) {
  const s = { ...DEFAULTS };
  if (!raw || typeof raw !== "object") return s;
  if (TEXT_SIZES.includes(raw.text)) s.text = raw.text;
  if (THEMES.includes(raw.theme)) s.theme = raw.theme;
  if (MOTIONS.includes(raw.motion)) s.motion = raw.motion;
  for (const k of ["contrast", "spacing", "underline", "focus"]) if (typeof raw[k] === "boolean") s[k] = raw[k];
  return s;
}

function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY) || "null")); }
  catch { return { ...DEFAULTS }; }
}

/* False when the browser will not store (private mode, storage off): the choices
   still apply for the visit, and the panel says they are not being saved. */
function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
  catch { return false; }
}
/* True only when the record is gone when read back: a removal the store silently
   keeps would bring the stored choices back on the next visit, so the Reset line
   is earned by the read-back, the way save()'s line is earned by its result. */
function clear() {
  try { localStorage.removeItem(KEY); } catch { /* the read-back below decides */ }
  try { return localStorage.getItem(KEY) === null; } catch { return false; }
}

const root = document.documentElement;
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

/* The same laying-on the head script does, so a change here and a fresh page agree. */
export function applyA11y(state) {
  /* A change lands at once, never as a piecemeal cross-fade (Q-1259, the kit's
     switchTheme pattern): transitions stand down while the classes change and
     come back on the next frame — the class is removed in a finally-style
     double frame step, so it is never left on. */
  root.classList.add("theme-switching");
  if (state.text === 100) root.removeAttribute("data-a11y-text");
  else root.dataset.a11yText = String(state.text);
  root.classList.toggle("a11y-dark", state.theme === "dark" || (state.theme === "system" && darkQuery.matches));
  root.classList.toggle("a11y-contrast", state.contrast);
  root.classList.toggle("a11y-motion", state.motion === "reduce");
  root.classList.toggle("a11y-spacing", state.spacing);
  root.classList.toggle("a11y-underline", state.underline);
  root.classList.toggle("a11y-focus", state.focus);
  void root.offsetWidth; /* the suppression is laid on before the frame paints */
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
}

let state = load();
applyA11y(state);

const panel = document.querySelector("[data-a11y-panel]");
const openers = [...document.querySelectorAll("[data-a11y-open]")];
if (panel && openers.length && typeof panel.showModal === "function") {
  const status = panel.querySelector("[data-a11y-status]");
  const groups = {
    text: [...panel.querySelectorAll("[data-a11y-text-size]")],
    theme: [...panel.querySelectorAll("[data-a11y-theme]")],
    motion: [...panel.querySelectorAll("[data-a11y-motion]")],
  };
  const switches = {
    contrast: panel.querySelector("[data-a11y-contrast]"),
    spacing: panel.querySelector("[data-a11y-spacing]"),
    underline: panel.querySelector("[data-a11y-underline]"),
    focus: panel.querySelector("[data-a11y-focus]"),
  };
  let opener = null;

  const sync = () => {
    for (const input of groups.text) input.checked = Number(input.value) === state.text;
    for (const input of groups.theme) input.checked = input.value === state.theme;
    for (const input of groups.motion) input.checked = input.value === state.motion;
    for (const [k, input] of Object.entries(switches)) if (input) input.checked = state[k];
  };
  const note = (saved) => { if (status) status.textContent = t(saved ? "a11y.statusSaved" : "a11y.statusSession"); };
  const changed = () => { applyA11y(state); note(save(state)); };

  for (const input of groups.text) input.addEventListener("change", () => { if (input.checked) { state.text = Number(input.value); changed(); } });
  for (const input of groups.theme) input.addEventListener("change", () => { if (input.checked) { state.theme = input.value; changed(); } });
  for (const input of groups.motion) input.addEventListener("change", () => { if (input.checked) { state.motion = input.value; changed(); } });
  for (const [k, input] of Object.entries(switches)) input?.addEventListener("change", () => { state[k] = input.checked; changed(); });

  panel.querySelector("[data-a11y-reset]")?.addEventListener("click", () => {
    state = { ...DEFAULTS };
    const cleared = clear();
    applyA11y(state);
    sync();
    if (status) status.textContent = t(cleared ? "a11y.statusReset" : "a11y.statusResetFailed");
  });

  for (const el of openers) el.addEventListener("click", (e) => {
    e.preventDefault();
    if (panel.open) return;
    opener = el;
    sync();
    if (status) status.textContent = "";
    panel.showModal();
  });
  panel.querySelector("[data-a11y-close]")?.addEventListener("click", () => panel.close());
  /* A press on the scrim behind the card closes it, as the sign-in pop-up does. */
  panel.addEventListener("click", (e) => { if (e.target === panel) panel.close(); });
  /* Focus returns to what opened the panel (a native dialog also restores it; saying
     so keeps the promise whichever the browser does). */
  panel.addEventListener("close", () => { opener?.focus(); opener = null; });
  window.addEventListener("pageshow", (e) => { if (e.persisted && panel.open) panel.close(); });
  /* While the theme choice is "system", the page follows the system as it changes. */
  darkQuery.addEventListener?.("change", () => { if (state.theme === "system") applyA11y(state); });
}
