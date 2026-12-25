/* Turning an event source into dated rows.
 *
 * The source has two kinds of entry: recurring (a weekday and times) and dated (one day). The
 * homepage asks for "the next N days" and "the next K dated events after that". Everything is in
 * America/Chicago and kept as plain YYYY-MM-DD and HH:MM strings until it is printed, so no
 * machine time zone can move an event to the wrong day.
 *
 * Each row also carries ISO instants (with the Chicago offset of that day), which the browser
 * uses to grey out an event that has ended since the page was built — the page is static and may
 * be served for days before the next publish.
 */
import { eventState } from "../shared/event-state.mjs";
import { chicagoInstant } from "../shared/chicago-time.mjs";

import { TZ } from "./context.mjs";


export function addDays(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
export const weekday = (date) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

/* Day and month names come from the text registry (date.dow.*, date.mon.* …). */
export function dateParts(date, t) {
  const [y, m, d] = date.split("-").map(Number);
  const w = weekday(date);
  return { dow: t(`date.dow.${w}`), dowLong: t(`date.dowLong.${w}`), dom: d, mon: t(`date.mon.${m - 1}`), monLong: t(`date.monLong.${m - 1}`), year: y };
}

/* "-05:00" or "-06:00" for a Chicago calendar day (taken at noon, away from the switch hour). */
export const yearPart = (date, today) => (date && today && date.slice(0, 4) !== String(today).slice(0, 4) ? ', ' + date.slice(0, 4) : '');

export function chicagoOffset(date) {
  const [y, m, d] = date.split("-").map(Number);
  const noon = new Date(Date.UTC(y, m - 1, d, 17));
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).formatToParts(noon).find((p) => p.type === "timeZoneName").value;
  const off = name.replace("GMT", "");
  return off === "" ? "+00:00" : off;
}

/* The days an event over several days runs, short ("Fri Oct 23 – Sun Oct 25") and in full for a screen reader,
   or null for one day. Words from the text registry (events.days, events.daysLong). */
export function dayRange(r, t) {
  if (!r.until || !r.from || r.until === r.from) return null;
  const a = dateParts(r.from, t), b = dateParts(r.until, t);
  return {
    short: t("events.days", { from: `${a.dow} ${a.mon} ${a.dom}`, to: `${b.dow} ${b.mon} ${b.dom}` }),
    long: t("events.daysLong", { from: `${a.dowLong}, ${a.monLong} ${a.dom}`, to: `${b.dowLong}, ${b.monLong} ${b.dom}` }),
  };
}

/* Whether a row's event runs on `day`: its one day, or any day from its first to its last. */
export const runsOn = (r, day) => (r.from || r.date) <= day && day <= (r.until || r.date);

/* 5–6 PM · 5:30–7:30 PM · 11:30 AM–1 PM */
export function timeRange(start, end, t) {
  const fmt = (hm) => {
    const [h, m] = hm.split(":").map(Number);
    const h12 = ((h + 11) % 12) + 1;
    return { text: m ? `${h12}:${String(m).padStart(2, "0")}` : `${h12}`, ap: h < 12 ? t("time.am") : t("time.pm") };
  };
  // a no-break space keeps "PM" with its hour when a narrow date column wraps the line
  const a = fmt(start);
  if (!end) return `${a.text}\u00a0${a.ap}`;
  const b = fmt(end);
  return a.ap === b.ap ? `${a.text}–${b.text}\u00a0${b.ap}` : `${a.text}\u00a0${a.ap}–${b.text}\u00a0${b.ap}`;
}

/* The last day a dated event runs: its endDate when it runs over several days, otherwise its own day. */
export const lastDay = (e) => (e.endDate && e.endDate > e.date ? e.endDate : e.date);

function row(src, e, date, cancelled = false) {
  const place = src.places?.[e.place] || null;
  // a dated event's first and last day; a weekly one's row is its one day
  const dated = e.weekday === undefined;
  const last = dated ? lastDay(e) : date;
  return {
    id: `${e.id}@${date}`,
    program: e.program || "other",
    series: e.series || null,
    title: e.title,
    short: e.short || e.title,
    note: e.note || null,
    status: e.status || null,
    /* Cancelled is one fact with two sources: a session a series skips (the caller says so)
       and a dated event the feed itself marks cancelled. Every reader checks the row's
       cancelled, so both sources land on it. */
    cancelled: !!cancelled || e.status === "cancelled",
    recurring: !dated,
    weekday: dated ? null : e.weekday,
    seriesFrom: dated ? null : (e.from || null),
    seriesUntil: dated ? null : (e.until || null),
    skip: dated ? [] : [...(e.skip || [])],
    breaks: dated ? [] : [...(e.breaks || [])],
    date,
    from: dated ? e.date : date,
    until: last,
    start: e.start,
    end: e.end || null,
    startsAt: chicagoInstant(dated ? e.date : date, e.start, dated ? e.startUtc : null),
    endsAt: e.end ? chicagoInstant(last, e.end, dated ? e.endUtc : null) : null,
    place,
    placeId: e.place || null,
    signup: e.signup || "none",
    signupUrl: e.signupUrl || null,
    href: e.href || null,
    tagline: e.tagline || null,
    media: e.media || null,
    event: e.id,
  };
}

function chronological(a, b) {
  const start = Date.parse(a.startsAt), end = Date.parse(b.startsAt);
  return a.date.localeCompare(b.date) || (Number.isFinite(start) && Number.isFinite(end) ? start - end : Number.isFinite(start) ? -1 : Number.isFinite(end) ? 1 : a.start.localeCompare(b.start)) || a.event.localeCompare(b.event);
}

/* Rows from `from` (inclusive) for `days` days, recurring and dated together, in time order. */
export function rowsBetween(src, from, days, { includeSkipped = false } = {}) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const w = weekday(date);
    for (const e of src.recurring || []) {
      if (e.weekday !== w) continue;
      if (e.from && date < e.from) continue;
      if (e.until && date > e.until) continue;
      if (inBreak(e, date)) continue;
      if ((e.skip || []).includes(date)) {
        if (includeSkipped) out.push(row(src, e, date, true));
        continue;
      }
      out.push(row(src, e, date));
    }
    for (const e of src.dated || []) if (e.date <= date && date <= lastDay(e)) out.push(row(src, e, date));
  }
  return out.sort(chronological);
}

/* Which events a block asks for: `which` is a program, or { program, series }. A series (a page's own
   events, such as Dogs on Call; content/connect-feed.json) wins over the program; neither is every event. */
function wanted(which) {
  const w = which && typeof which === "object" ? which : { program: which };
  return (e) => (w.series ? e.series === w.series : !w.program || e.program === w.program);
}

/* The next `count` dated (one-off) events still running on or after `from`, optionally for one program or series.
   One that began before `from` and has not ended comes first. */
export function nextDated(src, from, count, which = null, now = null) {
  const keep = wanted(which);
  return (src.dated || [])
    .filter((e) => lastDay(e) >= from && keep(e))
    .map((e) => row(src, e, e.date))
    .sort(chronological)
    .filter(r => eventState(r, now) !== "ended")
    .slice(0, count);
}

/* The `count` most recent dated events over before `before`, newest first, optionally for one program or series. */
export function lastDated(src, before, count, which = null, now = null) {
  const keep = wanted(which);
  return (src.dated || [])
    .filter((e) => (lastDay(e) < before || eventState(row(src, e, e.date), now) === "ended") && keep(e))
    .map((e) => row(src, e, e.date))
    .sort((a, b) => chronological(b, a))
    .slice(0, count);
}

/* Whether `date` falls inside one of an entry's breaks (Q-1506). A break swallows the
   session whole — unlike a skipped date it never shows as a cancellation, because the
   group is not meeting at all, not meeting somewhere else. */
export const inBreak = (e, date) => (e.breaks || []).some((b) => b.from <= date && date <= b.until);

/* The break a source's recurring entries are in on `today`, and the day sessions start
   again (Q-1506): the earliest break covering today across the entries, with the first
   session date after it — each entry's own weekday, bounds, skipped dates and further
   breaks honoured, so the day named is a day a session really happens. For the winter
   instance that day is Monday 1 February 2027, the spring start. Null when no entry is
   on a break today. */
export function breakState(src, today, which = null) {
  const keep = wanted(which);
  const entries = (src.recurring || []).filter(keep);
  let cur = null;
  for (const e of entries) for (const b of e.breaks || []) {
    if (b.from <= today && today <= b.until && (!cur || b.from < cur.from)) cur = b;
  }
  if (!cur) return null;
  let back = null;
  for (const e of entries) {
    /* Each entry is searched from its own next possible session: the day after its own
       break covering today ends — not the shared break's end, which can be a later
       entry's break and would skip sessions this entry holds in between. An entry
       carrying no break today is searched from today. */
    const own = (e.breaks || []).filter((b) => b.from <= today && today <= b.until).sort((a, b) => a.from.localeCompare(b.from))[0];
    let d = own ? addDays(own.until, 1) : today;
    if (e.from && d < e.from) d = e.from;
    for (let guard = 0; guard < 370; guard++) {
      if (e.until && d > e.until) break;
      if (weekday(d) === e.weekday && !(e.skip || []).includes(d) && !inBreak(e, d)) { if (!back || d < back) back = d; break; }
      d = addDays(d, 1);
    }
  }
  return { label: cur.label || null, from: cur.from, until: cur.until, back };
}

export function groupByDate(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.date)) map.set(r.date, []);
    map.get(r.date).push(r);
  }
  return [...map.entries()].map(([date, items]) => ({ date, items }));
}
