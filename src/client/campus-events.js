/* The Campus Events Explorer's filters, calendar and refresh (src/render/blocks/exploreevents.mjs).
 * The page arrives with the build's read of the feeds rendered as the first cards; the same data
 * rides in a file beside the page (events-data.json, named by the section's data-ce-data), fetched
 * the first time the visitor opens, searches or filters the explorer — the site search's way of
 * working. Only then does this ask /api/campus-events for the current read (the feeds are re-read
 * there at most every few minutes; a failed read there keeps the last good list) and filter in the
 * browser. Until the file lands, the controls hold their state and the rendered cards stand; if it
 * does not arrive, the count line says so and offers Try Again. Nothing typed is sent anywhere:
 * the only requests are the reads themselves. Cards are built with textContent, so feed text can
 * never become markup.
 *
 * The list is revealed in steps, the way the Resources list is: the first PAGE matches show and
 * Show More reveals the next PAGE of the same filtered set; any change to the filters starts the
 * reveal again. The Badger Supports toggle beside the source menu is the same filter as that
 * menu's Badger Supports choice — it sets the menu, and the menu sets it — limiting the list to
 * the events the Connect feed marks as Badger Supports' own (badger: true).
 *
 * The redesign's window (15 Nov 2026) stands in front of every other filter: Tonight (today,
 * not all-day, not yet over, running at or across 5 PM), Today, This Weekend, or All Dates,
 * chosen by the chips over the interests. The list groups what survives: Badger Supports' own
 * programs in the window first under their own heading, then the rest under the window's name.
 * Typing a date range or opening the calendar sets the window aside — the chips all read
 * unpressed — and Clear Filters brings Tonight back. */

import { t } from "./text.js";
import { CLIENT_TYPES } from "./error-reference.mjs";
import { deadline } from "./fetch-timeout.js";

const TZ = "America/Chicago";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayName = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
const dayLong = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
const monthName = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short" });
const monthLong = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "long", year: "numeric" });
const clock = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const hmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const updatedFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const dayOf = (iso) => dayKey.format(new Date(iso));
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

for (const box of document.querySelectorAll("[data-campus-events]")) {
  let data = { events: [], interests: [], updated: null, stale: false, today: dayKey.format(new Date()) };
  /* False until the data file beside the page has landed: until then render() leaves the
     rendered first cards standing and the controls only hold their state. */
  let loaded = false;
  const tools = box.querySelector("[data-ce-tools]");
  const q = box.querySelector("[data-ce-q]");
  const cat = box.querySelector("[data-ce-cat]");
  const src = box.querySelector("[data-ce-src]");
  const from = box.querySelector("[data-ce-from]");
  const to = box.querySelector("[data-ce-to]");
  const chips = [...box.querySelectorAll("[data-ce-interest]")];
  const winChips = [...box.querySelectorAll("[data-ce-window]")];
  const views = [...box.querySelectorAll("[data-ce-view]")];
  const reset = box.querySelector("[data-ce-reset]");
  const count = box.querySelector("[data-ce-count]");
  const updated = box.querySelector("[data-ce-updated]");
  const staleEl = box.querySelector("[data-ce-stale]");
  const partialEl = box.querySelector("[data-ce-partial]");
  const retryRow = box.querySelector("[data-ce-retry]");
  const list = box.querySelector("[data-ce-list]");
  const cal = box.querySelector("[data-ce-cal]");
  const none = box.querySelector("[data-ce-none]");
  const moreRow = box.querySelector("[data-ce-more-row]");
  const moreBtn = box.querySelector("[data-ce-more]");
  const badgerBtn = box.querySelector("[data-ce-badger]");
  const foldBtn = box.querySelector("[data-ce-foldbtn]");
  const panel = box.querySelector("[data-ce-panel]");
  const foldCount = box.querySelector("[data-ce-foldcount]");
  const PAGE = 12;
  const state = { interests: new Set(), view: "list", month: null, limit: PAGE, sig: null, window: "tonight" };

  const interestOf = (id) => (data.interests || []).find((i) => i.id === id);
  /* The window, with the real clock: an event is in when it intersects the window's days
   * and has not yet ended. Tonight also asks that it run at or across 5 PM and not be an
   * all-day listing. This Weekend is the coming Saturday and Sunday — or, on the weekend
   * itself, today through Sunday: on Sunday that is Sunday alone, so a Saturday-only
   * event is not carried into it (Q-2546). */
  function inWindow(e) {
    const w = state.window;
    if (!w || w === "all") return true;
    const now = Date.now();
    const endMs = e.end ? Date.parse(e.end) : Date.parse(e.start);
    if (!e.allDay && endMs <= now) return false;
    const today = dayKey.format(new Date());
    const d = dayOf(e.start), dEnd = dayOf(e.end || e.start);
    const intersects = (day) => d <= day && dEnd >= day;
    if (w === "today") return intersects(today);
    if (w === "tonight") {
      if (e.allDay || !intersects(today)) return false;
      if (d < today && dEnd > today) return true;
      const en = hmFmt.format(new Date(e.end || e.start));
      return dEnd > today || en > "17:00";
    }
    if (w === "weekend") {
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
      const add = (n) => { const x = new Date(`${today}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const days = dow === 0 ? [today] : dow === 6 ? [today, add(1)] : [add(6 - dow), add(7 - dow)];
      return days.some(intersects);
    }
    return true;
  }
  function setWindow(w) {
    state.window = w;
    for (const c of winChips) c.setAttribute("aria-pressed", String(c.dataset.ceWindow === w));
  }
  function matches(e) {
    if (!inWindow(e)) return false;
    /* The typed range meets the event's whole span, not just its first day: a
       multi-day event is in the range on every day it runs (Q-1402). */
    const day = dayOf(e.start), lastDay = dayOf(e.end || e.start);
    if (from.value && lastDay < from.value) return false;
    if (to.value && day > to.value) return false;
    if (cat.value && !e.categories.includes(cat.value)) return false;
    if (src.value && !e.sources.some((s) => s.source === src.value)) return false;
    if (state.interests.size) {
      const tags = new Set(e.tags.map((x) => x.toLowerCase()));
      const cats = new Set(e.categories.map((x) => x.toLowerCase()));
      const hit = [...state.interests].some((id) => { const i = interestOf(id); return i && (i.tags.some((x) => tags.has(x.toLowerCase())) || i.categories.some((x) => cats.has(x.toLowerCase()))); });
      if (!hit) return false;
    }
    if (q.value.trim()) {
      const hay = norm(`${e.title} ${e.place || ""} ${e.organizer || ""} ${e.blurb || ""}`);
      if (!norm(q.value).split(" ").every((w) => hay.includes(w))) return false;
    }
    return true;
  }
  const filtered = () => data.events.filter(matches);

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  /* A source's address comes from the events feed, so it becomes a link only when
     it is a web address; anything else the feed carries is not a link (Q-1402). */
  const webAddress = (u) => {
    try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:" ? u : null; } catch { return null; }
  };
  function card(e) {
    const li = el("li", `cecard${e.badger ? " is-badger" : ""}`);
    const date = el("div", "cecard-date"); date.setAttribute("aria-hidden", "true");
    const start = new Date(e.start);
    date.append(el("span", "dow", dayName.format(start)), document.createTextNode(" "), el("span", "dom", String(Number(dayOf(e.start).slice(8)))), document.createTextNode(" "), el("span", "mon", monthName.format(start)));
    if (dayOf(e.start).slice(0, 4) !== String(data.today).slice(0, 4)) date.append(document.createTextNode(" "), el("span", "yr", dayOf(e.start).slice(0, 4)));
    const isToday = dayOf(e.start) === data.today;
    if (isToday) date.classList.add("is-today");
    const body = el("div", "cecard-body");
    const h = el("h3");
    const first = e.sources[0];
    const firstUrl = first?.url ? webAddress(first.url) : null;
    if (firstUrl) { const a = el("a", null, e.title); a.href = firstUrl; h.append(a); } else h.textContent = e.title;
    body.append(h);
    if (e.badger) body.append(el("p", "cecard-program", t("explore.events.program")));
    const multi = !e.allDay && !!e.end && dayOf(e.end) > dayOf(e.start);
    const when = e.allDay ? t("explore.events.allDay") : multi ? `${clock.format(start)} – ${dayName.format(new Date(e.end))} ${monthName.format(new Date(e.end))} ${Number(dayOf(e.end).slice(8))}, ${clock.format(new Date(e.end))}` : `${clock.format(start)}${e.end ? `–${clock.format(new Date(e.end))}` : ""}`;
    const meta = el("p", "cecard-meta");
    const sr = el("span", "sr-only", `${dayLong.format(start)}${multi ? ` – ${dayLong.format(new Date(e.end))}` : ""}${dayOf(e.start).slice(0, 4) !== String(data.today).slice(0, 4) ? `, ${dayOf(e.start).slice(0, 4)}` : ""}, `); meta.append(sr); if (isToday) meta.append(el("span", "cecard-today", t("schedule.today")), document.createTextNode(" ")); meta.append(document.createTextNode(when + (e.place ? ` · ${e.place}` : "")));
    body.append(meta);
    if (e.organizer) body.append(el("p", "cecard-org", e.organizer));
    if (e.blurb) body.append(el("p", "cecard-blurb", e.blurb));
    if (e.cost) body.append(el("p", "cecard-cost", e.cost));
    if (e.status === "soldOut") body.append(el("p", "cecard-status", t("explore.events.soldOut")));
    const source = el("p", "cecard-source");
    e.sources.forEach((s, i) => {
      if (i) source.append(document.createTextNode(" · "));
      source.append(document.createTextNode(t("explore.events.sourceLine", { name: s.name })));
      const sUrl = s.url ? webAddress(s.url) : null;
      if (sUrl) { const a = el("a", null, t("explore.events.official")); a.href = sUrl; source.append(document.createTextNode(" — "), a); }
    });
    body.append(source);
    li.append(date, body);
    return li;
  }

  function renderCalendar(events) {
    cal.replaceChildren();
    /* With no month chosen, the calendar opens on Chicago's current month —
       the month data.today names — not the UTC month, which runs ahead of
       Chicago near a month boundary. */
    const base = state.month ? new Date(`${state.month}-15T12:00:00Z`) : new Date(`${dayKey.format(new Date())}T12:00:00Z`);
    const first = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
    const head = el("div", "cecal-head");
    /* The heading names the month the grid shows: it is read from the grid's own
       month at midday UTC, not from the first's midnight — midnight UTC on the 1st
       is still the previous month in Chicago, and monthLong reads in Chicago time,
       so the heading named the month before the grid's (Q-1402). */
    const title = el("h3", "cecal-title", monthLong.format(new Date(`${first.toISOString().slice(0, 7)}-15T12:00:00Z`)));
    const prev = el("button", "cecal-nav", t("explore.events.prevMonth")); prev.type = "button";
    const next = el("button", "cecal-nav", t("explore.events.nextMonth")); next.type = "button";
    /* render() rebuilds the calendar, button included: focus goes to the
       replacement button of the same name, or the reader is left nowhere
       (Q-2546). */
    prev.addEventListener("click", () => { state.month = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1)).toISOString().slice(0, 7); render(); cal.querySelectorAll(".cecal-nav")[0]?.focus(); });
    next.addEventListener("click", () => { state.month = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)).toISOString().slice(0, 7); render(); cal.querySelectorAll(".cecal-nav")[1]?.focus(); });
    head.append(prev, title, next);
    cal.append(head);
    const grid = el("div", "cecal-grid");
    grid.setAttribute("role", "grid");
    for (let d = 0; d < 7; d++) grid.append(el("span", "cecal-dow", t(`date.dow.${d}`)));
    const startPad = first.getUTCDay();
    for (let i = 0; i < startPad; i++) grid.append(el("span", "cecal-pad"));
    const daysIn = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const byDay = new Map();
    const addDay = (ds, n) => { const x = new Date(`${ds}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    for (const e of events) {
      const last = dayOf(e.end || e.start);
      let k = dayOf(e.start), guard = 0;
      while (k <= last && guard++ < 62) { byDay.set(k, [...(byDay.get(k) || []), e]); k = addDay(k, 1); }
    }
    for (let d = 1; d <= daysIn; d++) {
      const key = `${first.toISOString().slice(0, 8)}${String(d).padStart(2, "0")}`;
      const todays = byDay.get(key) || [];
      const cell = el("div", "cecal-day");
      if (key === data.today) cell.classList.add("is-today");
      cell.append(el("span", "cecal-dom", String(d)));
      for (const e of todays.slice(0, 3)) {
        const b = el("button", "cecal-ev", e.title); b.type = "button";
        b.setAttribute("aria-label", `${e.title}, ${dayLong.format(new Date(e.start))}`);
        b.addEventListener("click", () => { from.value = key; to.value = key; setWindow(null); setView("list"); render(); count.focus({ preventScroll: true }); });
        cell.append(b);
      }
      if (todays.length > 3) cell.append(el("span", "cecal-more", t("explore.events.more", { n: todays.length - 3 })));
      grid.append(cell);
    }
    cal.append(grid);
  }

  function setView(v) {
    state.view = v;
    if (v === "calendar" && state.window) setWindow(null);
    for (const b of views) b.setAttribute("aria-pressed", String(b.dataset.ceView === v));
    if (!loaded) { poke(); return; }
    list.hidden = v !== "list";
    cal.hidden = v !== "calendar";
  }

  function renderList(events) {
    list.replaceChildren();
    const own = events.filter((e) => e.badger);
    const rest = events.filter((e) => !e.badger);
    const winLabel = state.window ? t(`explore.events.window.${state.window}`) : null;
    if (own.length) {
      const g = el("div", "ce-group");
      g.append(el("h3", "ce-grouphead", winLabel && state.window !== "all" ? `${t("explore.events.name.badger")} ${winLabel}` : t("explore.events.name.badger")));
      const ol = el("ol", "cecards");
      ol.append(...own.slice(0, state.limit).map(card));
      g.append(ol);
      list.append(g);
    }
    if (rest.length) {
      const g = el("div", "ce-group");
      if (winLabel) g.append(el("h3", "ce-grouphead", state.window !== "all" ? `${t("explore.events.name.others")} ${winLabel}` : t("explore.events.name.others")));
      const ol = el("ol", "cecards");
      ol.append(...rest.slice(0, state.limit).map(card));
      g.append(ol);
      list.append(g);
    }
  }

  function renderNone() {
    const otherFilters = q.value.trim() || cat.value || src.value || from.value || to.value || state.interests.size;
    none.replaceChildren();
    if (!otherFilters && state.window === "tonight") {
      none.append(el("h3", null, t("explore.events.noneTonight.title")), el("p", null, t("explore.events.noneTonight.body")));
      const row = el("p", "ce-none-actions");
      for (const w of ["today", "all"]) {
        const b = el("button", "btn btn--quiet", t(`explore.events.window.${w}`));
        b.type = "button";
        b.dataset.ceGoto = w;
        row.append(b, document.createTextNode(" "));
      }
      none.append(row);
    } else {
      none.append(el("h3", null, t("explore.events.none.title")), el("p", null, t("explore.events.none.body")));
    }
  }

  function render() {
    if (!loaded) return;
    list.hidden = state.view !== "list";
    cal.hidden = state.view !== "calendar";
    const events = filtered();
    /* The reveal counts the filtered set: when the filters change, the first PAGE shows again. */
    const sig = [q.value, cat.value, src.value, from.value, to.value, state.window || "", [...state.interests].sort().join(",")].join("§");
    if (sig !== state.sig) { state.sig = sig; state.limit = PAGE; }
    if (badgerBtn) badgerBtn.setAttribute("aria-pressed", String(src.value === "badger"));
    const ownCount = events.filter((e) => e.badger).length;
    let line = events.length ? t(events.length === 1 ? "explore.events.count.one" : "explore.events.count.other", { n: events.length }) : t("explore.events.count.none");
    if (state.window && events.length) line += ` · ${t(`explore.events.window.${state.window}`)}`;
    if (ownCount) line += ` · ${t("explore.events.countOurs", { n: ownCount })}`;
    count.textContent = line;
    if (updated) updated.textContent = data.updated ? t("explore.events.updated", { when: updatedFmt.format(new Date(data.updated)) }) : "";
    if (staleEl) { staleEl.hidden = !data.stale; staleEl.textContent = data.stale ? t("explore.events.stale") : ""; }
    if (partialEl) { partialEl.hidden = !data.partial; partialEl.textContent = data.partial ? t("explore.events.partial") : ""; }
    /* The failure state replaces the empty state, never accompanies it: while a failed
       read stands (the Try Again row is showing), the no-events heading stays hidden. */
    none.hidden = events.length > 0 || failed;
    if (!events.length && !failed) renderNone();
    const shown = Math.min(ownCount, state.limit) + Math.min(events.length - ownCount, state.limit);
    if (moreRow) moreRow.hidden = !(state.view === "list" && events.length > shown);
    if (state.view === "calendar") { list.replaceChildren(); renderCalendar(events); }
    else { cal.replaceChildren(); renderList(events); }
  }

  /* The build's read, fetched once, the first time the explorer is used: what the page used to
     carry in a JSON island. When it lands, whatever state the controls already hold is
     rendered, and the live read (refresh) follows as it always has. */
  let asking = null;
  /* True while a failed read is the standing state: set by either read's failure,
     cleared by either read's success. render() reads it to keep the empty state
     hidden under the failure state. */
  let failed = false;
  /* Both reads here carry the shared deadline (fetch-timeout.js): a hang becomes the
     failure state each read already has, instead of its loading line standing forever. */
  async function load() {
    count.textContent = t("explore.events.loading");
    const limit = deadline();
    try {
      const res = await fetch(box.dataset.ceData, { headers: { accept: "application/json" }, signal: limit.signal });
      if (!res.ok) throw new Error("bad answer");
      const got = await res.json();
      if (!got || !Array.isArray(got.events)) throw new Error("bad answer");
      data = { events: got.events, interests: got.interests || [], updated: got.updated || null, stale: !!got.stale, partial: !!got.partial, today: got.today || data.today };
      loaded = true;
      failed = false;
      retryRow.hidden = true;
      render();
      refresh();
    } catch {
      failed = true;
      retryRow.hidden = false;
      if (none) none.hidden = true;
      count.textContent = `${t("explore.events.failed")} ${t("error.reference", { id: CLIENT_TYPES.load })}`;    } finally { asking = null; limit.clear(); }
  }
  const poke = () => { if (!loaded && !asking) asking = load(); };

  async function refresh() {
    const limit = deadline();
    let reference = null;
    try {
      const res = await fetch("/api/campus-events", { headers: { accept: "application/json" }, signal: limit.signal });
      if (!res.ok) { reference = (await res.json().catch(() => null))?.reference || null; throw new Error("bad answer"); }
      const got = await res.json();
      if (!got.ok || !Array.isArray(got.events)) throw new Error("bad answer");
      data = { events: got.events, interests: got.interests || data.interests, updated: got.updated || null, stale: !!got.stale, partial: !!got.partial, today: got.today || data.today };
      failed = false;
      retryRow.hidden = true;
      render();
    } catch {
      failed = true;
      retryRow.hidden = false;
      if (none) none.hidden = true;
      if (!data.events.length) count.textContent = `${t("explore.events.failed")} ${t("error.reference", { id: reference || CLIENT_TYPES.load })}`;    } finally { limit.clear(); }
  }

  /* The fold: one button opens the panel holding the interests and the rest of the filters.
     The button carries the count of chosen interests, so a closed fold still says when it is
     narrowing the list. Closing the fold never clears a choice. */
  function syncFold() {
    if (!foldCount) return;
    const n = state.interests.size;
    foldCount.textContent = n ? `(${n})` : "";
    foldCount.hidden = !n;
    foldBtn?.classList.toggle("has-sel", !!n);
  }
  foldBtn?.addEventListener("click", () => {
    poke();
    const open = foldBtn.getAttribute("aria-expanded") === "true";
    foldBtn.setAttribute("aria-expanded", String(!open));
    if (panel) panel.hidden = open;
  });

  for (const chip of chips) chip.addEventListener("click", () => {
    poke();
    const id = chip.dataset.ceInterest;
    if (state.interests.has(id)) { state.interests.delete(id); chip.setAttribute("aria-pressed", "false"); }
    else { state.interests.add(id); chip.setAttribute("aria-pressed", "true"); }
    syncFold();
    render();
  });
  for (const chip of winChips) chip.addEventListener("click", () => {
    poke();
    setWindow(chip.dataset.ceWindow);
    render();
  });
  for (const b of views) b.addEventListener("click", () => { setView(b.dataset.ceView); render(); });
  moreBtn?.addEventListener("click", () => {
    poke();
    state.limit += PAGE;
    render();
    // The last reveal retires the button; keep the reader's place by moving focus to the count.
    if (moreRow?.hidden) count.focus({ preventScroll: true });
  });
  badgerBtn?.addEventListener("click", () => {
    poke();
    src.value = src.value === "badger" ? "" : "badger";
    render();
  });
  reset.addEventListener("click", () => {
    poke();
    q.value = ""; cat.value = ""; src.value = ""; from.value = ""; to.value = "";
    state.interests.clear();
    for (const chip of chips) chip.setAttribute("aria-pressed", "false");
    syncFold();
    setWindow("tonight");
    setView("list"); render();
  });
  box.querySelector("[data-ce-retrybtn]")?.addEventListener("click", () => { if (!loaded) poke(); else refresh(); });
  none.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ce-goto]");
    if (!b) return;
    poke();
    setWindow(b.dataset.ceGoto);
    render();
  });
  /* The server-rendered window buttons work only through the handler above,
     so they stand hidden until this script wires them: without the script
     they are not presented as actions that do nothing. */
  const serverActions = none.querySelector("[data-ce-actions]");
  if (serverActions) serverActions.hidden = false;
  for (const input of [q, cat, src]) input.addEventListener("input", () => { poke(); render(); });
  for (const input of [from, to]) input.addEventListener("input", () => { poke(); if (state.window) setWindow(null); render(); });
  if (tools) tools.hidden = false;
  /* A plain arrival leaves the rendered first cards standing until a first use — a press, a
     keystroke, the explorer scrolling into view. */
  box.addEventListener("pointerdown", poke);
  box.addEventListener("focusin", poke);
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); poke(); } }, { rootMargin: "600px" });
    io.observe(box);
  }
}
