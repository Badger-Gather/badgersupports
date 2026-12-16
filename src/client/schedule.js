/* The page is static and may be served for days after it was built. This marks events that
   have ended as ended, and moves the "Today" mark to the real today. It reads the week's rows
   (.ev, .day) and the event cards (.evcard), which carry their own date.

   On a page built from Connect's events (body data-refresh="events", src/render/layout.mjs) it
   then asks for the page's event blocks again (/api/events/<page id>, netlify/lib/live-events.mjs),
   rendered by the build's own renderer from Connect's list now, so an event added, moved or taken
   off in Connect shows without a publish. A block with data-live parts has only those swapped, and
   only the ones that changed, so its photos stay; any other block's section is replaced when its
   answer differs from the page; an empty answer hides it. A block the page was published without
   cannot be added, which is why a list that found nothing still publishes an empty hidden section.
   If the asking fails in any way, the page stays as it was published.

   A page the server has just drawn carries the draw's time (body data-drawn, src/render/
   layout.mjs). A draw younger than the five minutes the CDN holds an answer for already shows
   Connect's list as of the draw, so the page's own blocks stand as the rhythm's first answer
   and nothing is asked at load; the asking then falls on the rhythm like any later ask. A page
   with no stamp, a stamp five minutes old or more, or a stamp ahead of this clock — a clock
   that disagrees with the draw proves nothing — asks at once, exactly as it always has.

   Back or Forward to a page the browser kept, or a tab come back to after a while, marks again and
   asks again; only the newest answer is used, and a section the person is in (focus inside it)
   waits for them to leave it. */

import { t } from "./text.js";
import { eventState } from "./event-state.mjs";
import { createIdlePoll } from "./idle-poll.js";
import { deadline } from "./fetch-timeout.js";

const waitingMarks = new WeakSet();
function markEvent(ev, now) {
  const state = eventState({ startsAt: ev.dataset.starts, endsAt: ev.dataset.ends }, now);
  const ended = state === "ended", happening = state === "happening";
  if (ended === ev.classList.contains("is-past") && happening === ev.classList.contains("is-happening")) return;
  // Hiding an ended event's action waits until the person has left its row.
  if (ev.contains(document.activeElement)) {
    if (waitingMarks.has(ev)) return;
    waitingMarks.add(ev);
    const left = () => setTimeout(() => {
      if (ev.contains(document.activeElement)) return;
      ev.removeEventListener("focusout", left);
      waitingMarks.delete(ev);
      markEvent(ev, Date.now());
    });
    ev.addEventListener("focusout", left);
    return;
  }
  ev.classList.toggle("is-past", ended);
  ev.classList.toggle("is-happening", happening);
  if (happening && !ev.querySelector(".ongoing-tag")) {
    const target = ev.querySelector(".feature-actions") || ev.querySelector(".evcard-row") || ev.querySelector(".ev-sign") || ev.querySelector(".ev-time");
    target?.append(document.createTextNode(" "), Object.assign(document.createElement("span"), { className: "ongoing-tag", textContent: t("schedule.happening") }));
  }
}

function mark() {
  const now = Date.now();
  for (const ev of document.querySelectorAll(".ev[data-ends], .evcard[data-ends]")) {
    markEvent(ev, now);
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  for (const day of document.querySelectorAll(".day[data-date], .evcard[data-date]")) {
    // an event over several days is today on any day from its first to its last (data-until)
    const isToday = day.dataset.until ? day.dataset.date <= today && today <= day.dataset.until : day.dataset.date === today;
    day.classList.toggle("is-today", isToday);
    const block = day.querySelector(".dateblock, .evcard-date");
    const tag = day.querySelector(".today-tag");
    if (tag && !isToday) tag.remove();
    if (!tag && isToday && block) block.append(document.createTextNode(" "), Object.assign(document.createElement("span"), { className: "today-tag", textContent: t("schedule.today") }));
  }
  // The week-of-groups day cards carry the same marks in bigger type: today named on its card,
  // and the soonest day after today named next up. The marks follow the real date, so a card is
  // never labelled today on a day it does not run.
  const cards = [...document.querySelectorAll(".cards--days .card[data-date]")];
  if (cards.length) {
    const nextDate = cards.map((c) => c.dataset.date).sort().find((d) => d > today);
    for (const card of cards) {
      const isToday = card.dataset.date === today, isNext = !isToday && card.dataset.date === nextDate;
      card.classList.toggle("is-today", isToday);
      card.classList.toggle("is-next", isNext);
      const slot = card.querySelector(".day-tags");
      if (!slot) continue;
      const want = isToday ? ["today-tag", "schedule.today"] : isNext ? ["next-tag", "schedule.nextUp"] : null;
      let tag = slot.querySelector(".today-tag, .next-tag");
      if (tag && (!want || !tag.classList.contains(want[0]))) { tag.remove(); tag = null; }
      if (!tag && want) slot.append(Object.assign(document.createElement("span"), { className: want[0], textContent: t(want[1]) }));
    }
  }
  // The next-group card says today too, when its session runs today.
  for (const visit of document.querySelectorAll(".visit-event[data-date]")) {
    const slot = visit.querySelector(".visit-tags");
    if (!slot) continue;
    const isToday = visit.dataset.date === today;
    let tag = slot.querySelector(".today-tag");
    if (tag && !isToday) { tag.remove(); if (slot.previousElementSibling?.classList.contains("visit-sep")) slot.previousElementSibling.remove(); }
    if (!tag && isToday) { slot.before(Object.assign(document.createElement("span"), { className: "sr-only visit-sep", textContent: ", " })); slot.append(Object.assign(document.createElement("span"), { className: "today-tag", textContent: t("schedule.today") })); }
  }
}

/* The page's event sections as published, read before mark() changes their classes. A swap writes
   down what it put in, so the next answer is compared with what the page shows. */
const sections = new Map();
for (const s of document.querySelectorAll("main [data-block]")) {
  sections.set(s.dataset.block, { el: s, html: s.outerHTML, live: [...s.querySelectorAll("[data-live]")].map((p) => p.outerHTML) });
}

mark();

/* The answer is the build's renderer's own markup, every word from text.json; parsed in a document
   of its own, where nothing loads or runs until it is placed. */
const parse = (markup) => new DOMParser().parseFromString(markup, "text/html").body.firstElementChild;
const keys = (parts) => parts.map((p) => p.dataset.live).join(" ");

/* Compared as the browser writes them out, on both sides, so quoting and entities never count as a
   change. A section with live parts only ever has those parts swapped: what is around them is the
   block's own words and photos, which change only with a publish, and other scripts (strip.js) may
   have touched it. */
function put(id, markup) {
  /* An answer applied directly retires any older answer still held for the section:
     the held one's watcher would otherwise put the stale markup over this newer
     one the next time focus leaves (Q-1399). The watcher's own call here finds
     nothing held — it takes its answer out before it calls. */
  held.delete(id);
  const was = sections.get(id);
  if (!was || !was.el.isConnected) return;
  if (!markup) { was.el.hidden = true; was.html = ""; was.live = []; return; }
  const fresh = parse(markup);
  if (!fresh || fresh.dataset.block !== id) return;
  const parts = [...was.el.querySelectorAll("[data-live]")];
  const freshParts = [...fresh.querySelectorAll("[data-live]")];
  if (parts.length && parts.length === was.live.length && keys(parts) === keys(freshParts)) {
    parts.forEach((p, i) => {
      const html = freshParts[i].outerHTML;
      if (was.live[i] !== html) { p.replaceWith(freshParts[i]); was.live[i] = html; }
    });
    return;
  }
  const html = fresh.outerHTML;
  if (html !== was.html) {
    was.el.replaceWith(fresh);
    sections.set(id, { el: fresh, html, live: freshParts.map((p) => p.outerHTML) });
  }
}

/* A section with focus inside it (a keyboard user on its link) is not taken from under them: its
   newest answer waits, and goes in once focus has left the section. */
const held = new Map(); // block id -> the newest answer not yet put in
function swap(id, markup) {
  const el = sections.get(id)?.el;
  if (!el || !el.contains(document.activeElement)) { put(id, markup); return; }
  const waiting = held.has(id);
  held.set(id, markup);
  if (waiting) return;
  const left = () => setTimeout(() => {
    if (!held.has(id) || el.contains(document.activeElement)) return;
    el.removeEventListener("focusout", left);
    const next = held.get(id);
    held.delete(id);
    put(id, next);
    mark();
  });
  el.addEventListener("focusout", left);
}

const refreshing = document.body.dataset.refresh === "events" && sections.size > 0;
const AGAIN_MS = 5 * 60 * 1000; // the CDN holds an answer five minutes (netlify/lib/router.mjs)
let asked = 0;   // the newest ask; an answer to an older one is dropped

/* The blocks themselves are the fingerprint the idle rhythm compares
   (idle-poll.js): an unchanged page backs the asking off. */
function ask() {
  const mine = ++asked;
  /* The ask runs under the shared deadline: the idle rhythm waits for the poll's
     answer before it schedules the next one, so a refresh that hangs without a
     limit would block every later poll behind it (Q-1399). */
  const limit = deadline();
  return fetch(`/api/events/${encodeURIComponent(document.body.dataset.page)}`, { headers: { accept: "application/json" }, credentials: "omit", signal: limit.signal })
    .then((r) => (r.ok ? r.json() : null))
    .then((reply) => {
      if (mine !== asked || !reply?.ok || !reply.blocks || typeof reply.blocks !== "object") return null;
      for (const [id, markup] of Object.entries(reply.blocks)) if (typeof markup === "string") swap(id, markup);
      mark();
      return JSON.stringify(reply.blocks);
    })
    .catch(() => null)
    .finally(() => limit.clear());
}

/* The page's own blocks as the rhythm's first answer, fingerprinted the way ask()
   fingerprints an answer: the sections as published, from the snapshot taken before
   mark() changed their classes. Only a just-drawn page (the header) may stand on it;
   any other page's first answer is an ask, as it always was. */
function drawnAnswer() {
  const blocks = {};
  for (const [id, s] of sections) blocks[id] = s.html;
  return JSON.stringify(blocks);
}

/* The asking runs on the shared idle rhythm: five minutes is the base, an
   unchanged answer backs it off, a hidden tab pauses at once, and two untouched
   minutes stop it outright — a page left open asked for its event blocks every
   five minutes for ever. The first touch, key, wheel or return to the tab asks
   at once. The labels below still turn locally, which costs no ask. */
let idle = null;
if (refreshing) {
  const drawn = Number(document.body.dataset.drawn);
  const justDrawn = Number.isFinite(drawn) && drawn <= Date.now() && Date.now() - drawn < AGAIN_MS;
  idle = createIdlePoll({ baseMs: AGAIN_MS, poll: ask, initialAnswer: justDrawn ? drawnAnswer() : ask() });
}

window.addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  mark();
  idle?.touch(true); // back from the browser's keeping: a restore asks at once, due or not
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") mark();
});

// A visible page keeps its time labels current without requiring another navigation.
setInterval(() => {
  if (document.visibilityState === "visible") mark();
}, 30_000);
