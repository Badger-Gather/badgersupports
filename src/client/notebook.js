/* The Craft Nights notebook (the event hero's notebook variant): the sheet opens showing the
   first three nights; its Show more button opens it to every coming night and folds it back,
   keeping the student's place on the page when it folds. Selecting a night opens its details
   in the sheet's dialog — shown without showModal, like the site's other pop-ups, so nothing
   traps focus and the Safety Exit stays pressable while it is up. The page behind the dialog
   is dimmed by a plain layer of its own, under the dialog and under the floating controls;
   it follows the dialog exactly, and pressing it closes the dialog like any other way out.
   Without this script the rows are details elements and the same details open in place.

   schedule.js swaps the sheet between publishes (it is the block's data-live part). The open
   state is kept here, by block, and put back on the fresh sheet when it lands, so a refresh
   never folds a sheet a student has opened, and the rows' Today and Ended marks are kept the
   way schedule.js keeps the event cards': from the rows' own instants, on the real clock. */

import { t } from "./text.js";
import { eventState } from "./event-state.mjs";

const SHOWN = 3;
const expanded = new Map(); // block id -> whether its sheet stands open
let opener = null;

const blockId = (root) => root.closest("[data-block]")?.dataset.block || "cnb";

function apply(root) {
  const open = expanded.get(blockId(root)) === true;
  const rows = [...root.querySelectorAll(".cnb-item")];
  rows.forEach((li, i) => { li.hidden = !open && i >= SHOWN; });
  const btn = root.querySelector("[data-cnb-more]");
  if (btn) {
    btn.setAttribute("aria-expanded", String(open));
    const label = btn.querySelector("[data-cnb-more-label]");
    if (label) label.textContent = open ? t("events.showFewer") : t("events.showMore.craft");
    btn.querySelector(".cnb-more-chev")?.classList.toggle("is-up", open);
  }
}

function mark(root) {
  const now = Date.now();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  for (const li of root.querySelectorAll(".cnb-item")) {
    const state = eventState({ startsAt: li.dataset.starts, endsAt: li.dataset.ends }, now);
    li.classList.toggle("is-past", state === "ended");
    li.classList.toggle("is-happening", state === "happening");
    const isToday = li.dataset.until ? li.dataset.date <= today && today <= li.dataset.until : li.dataset.date === today;
    let tag = li.querySelector(".today-tag");
    if (tag && !isToday) tag.remove();
    if (!tag && isToday) {
      const meta = li.querySelector(".cnb-meta");
      if (meta) meta.append(document.createTextNode(" "), Object.assign(document.createElement("span"), { className: "today-tag", textContent: t("schedule.today") }));
    }
  }
}

function toggle(root, btn) {
  /* Folding the sheet shortens the page: keep the button where it was on the screen, so the
     student's place — and the button under their finger — does not move. */
  const before = btn.getBoundingClientRect().top;
  expanded.set(blockId(root), !(expanded.get(blockId(root)) === true));
  apply(root);
  const after = btn.getBoundingClientRect().top;
  if (after !== before) window.scrollBy(0, after - before);
}

function openDialog(section, summary) {
  const dialog = section.querySelector("[data-cnb-dialog]");
  const body = dialog?.querySelector("[data-cnb-dialog-body]");
  const item = summary.closest(".cnb-item");
  const detail = item?.querySelector(".cnb-detail");
  if (!dialog || !body || !detail) return;
  body.replaceChildren(...[...detail.childNodes].map((n) => n.cloneNode(true)));
  body.classList.toggle("is-past", item.classList.contains("is-past"));
  body.classList.toggle("is-happening", item.classList.contains("is-happening"));
  dialog.setAttribute("aria-label", detail.querySelector(".cnb-d-title")?.textContent || "");
  opener = summary;
  if (!dialog.open) dialog.show();
  const scrim = section.querySelector("[data-cnb-scrim]");
  if (scrim) scrim.hidden = false;
  dialog.querySelector("[data-cnb-close]")?.focus();
}

function wireDialog(section) {
  const dialog = section.querySelector("[data-cnb-dialog]");
  if (!dialog || dialog.dataset.cnbWired) return;
  dialog.dataset.cnbWired = "1";
  const scrim = section.querySelector("[data-cnb-scrim]");
  dialog.addEventListener("close", () => { opener?.focus(); opener = null; if (scrim) scrim.hidden = true; });
  dialog.addEventListener("keydown", (e) => { if (e.key === "Escape") dialog.close(); });
  dialog.querySelector("[data-cnb-close]")?.addEventListener("click", () => dialog.close());
  scrim?.addEventListener("click", () => dialog.close());
}

const ready = new WeakSet();
function init(root) {
  ready.add(root);
  apply(root);
  mark(root);
  wireDialog(root.closest("section") || document);
}
document.querySelectorAll("[data-cnb]").forEach(init);
new MutationObserver(() => {
  document.querySelectorAll("[data-cnb]").forEach((root) => { if (!ready.has(root)) init(root); });
}).observe(document.body, { childList: true, subtree: true });

document.addEventListener("click", (e) => {
  const more = e.target.closest("[data-cnb-more]");
  if (more) { const root = more.closest("[data-cnb]"); if (root) toggle(root, more); return; }
  const summary = e.target.closest("summary[data-cnb-open]");
  if (summary) {
    e.preventDefault();
    openDialog(summary.closest("section") || document, summary);
  }
});

const remark = () => document.querySelectorAll("[data-cnb]").forEach(mark);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") remark(); });
window.addEventListener("pageshow", (e) => { if (e.persisted) remark(); });
setInterval(() => { if (document.visibilityState === "visible") remark(); }, 30_000);
