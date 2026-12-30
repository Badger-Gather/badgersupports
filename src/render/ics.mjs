/* One calendar file per dated event, at /calendar/<event id>.ics, so "Add to calendar" works in
 * any calendar app with no account and no script. A dated event is written in UTC from the
 * row's Chicago instants, which is exact for a single occurrence. A recurring event is
 * anchored to Chicago wall time instead (a VTIMEZONE plus TZID start/end): a weekly rule
 * pinned to a UTC instant would drift an hour in Chicago whenever DST turns. Lines are
 * escaped and folded as RFC 5545 asks.
 */

import { chicagoInstant } from "../shared/chicago-time.mjs";

const esc = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utc = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/* Fold at 75 octets: continuation lines start with one space. */
function fold(line) {
  const out = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ""; }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export const icsPath = (eventId) => `/calendar/${eventId}.ics`;

/* Where a card's calendar button goes. A site built from Connect's list points it at the API, which
   writes the file from Connect's current list (netlify/lib/live-events.mjs), so an event moved or
   added since the last publish gets the right time; a site built from the fixture keeps the files
   the build wrote. */
export const calendarHref = (ctx, eventId) => (ctx.liveEvents ? `/api/calendar/${eventId}.ics` : icsPath(eventId));

export function hasCalendarTimes(row) {
  const start = Date.parse(row.startsAt), end = Date.parse(row.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

export const timeUnconfirmed = row => !Number.isFinite(Date.parse(row.startsAt)) || !!(row.end && !hasCalendarTimes(row));

/* row: from src/render/events.mjs. place: the room record or null. origin: the site's origin. */
/* The America/Chicago rules a calendar app needs to expand a TZID-anchored weekly rule:
 * CDT from the second Sunday of March, CST from the first Sunday of November (the rules in
 * force since 2007). */
const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:America/Chicago",
  "BEGIN:DAYLIGHT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0600", "TZOFFSETTO:-0500", "TZNAME:CDT", "END:DAYLIGHT",
  "BEGIN:STANDARD", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0600", "TZNAME:CST", "END:STANDARD",
  "END:VTIMEZONE",
];

/* A Chicago wall time as RFC 5545 local time: the row's date and its "HH:MM" start/end. */
const local = (date, time) => {
  const [h, m] = String(time).split(":");
  return `${String(date).replace(/-/g, "")}T${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
};

/* The dates a recurring series does not meet: its skipped dates and every session date inside its breaks, as EXDATE instants at the session's start time. */
function excludedInstants(row) {
  if (!row.recurring || !row.start) return [];
  const dates = new Set(row.skip || []);
  const step = (d) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  for (const b of row.breaks || []) {
    if (!b.from || !b.until) continue;
    for (let d = b.from; d <= b.until; d = step(d)) {
      if (new Date(`${d}T12:00:00Z`).getUTCDay() === row.weekday) dates.add(d);
      if (d === b.until) break;
    }
  }
  return [...dates]
    .filter((d) => (!row.seriesFrom || d >= row.seriesFrom) && (!row.seriesUntil || d <= row.seriesUntil))
    .sort()
    .map((d) => local(d, row.start));
}

export function eventIcs(row, { place, origin, stamp }) {
  if (!hasCalendarTimes(row)) throw new Error("An event calendar needs confirmed start and end times");
  const where = place ? [place.name, place.building, place.address].filter(Boolean).join(", ") : "";
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Badger Supports//Public site//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    ...(row.recurring ? VTIMEZONE : []),
    "BEGIN:VEVENT",
    `UID:${row.event}@badgersupports.org`,
    `DTSTAMP:${stamp}`,
    ...(row.recurring
      ? [`DTSTART;TZID=America/Chicago:${local(row.date, row.start)}`, `DTEND;TZID=America/Chicago:${local(row.date, row.end)}`]
      : [`DTSTART:${utc(row.startsAt)}`, `DTEND:${utc(row.endsAt)}`]),
    ...(row.recurring ? [`RRULE:FREQ=WEEKLY;BYDAY=${['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][row.weekday]}${row.seriesUntil && row.end ? ';UNTIL=' + utc(chicagoInstant(row.seriesUntil, row.end)) : ''}`] : []),
    ...(row.recurring && excludedInstants(row).length ? [`EXDATE;TZID=America/Chicago:${excludedInstants(row).join(",")}`] : []),
    `SUMMARY:${esc(row.title)}`,
    ...(where ? [`LOCATION:${esc(where)}`] : []),
    ...(row.note || row.tagline ? [`DESCRIPTION:${esc([row.tagline, row.note].filter(Boolean).join(" "))}`] : []),
    ...(row.href ? [`URL:${row.href.startsWith("http") ? row.href : origin + row.href}`] : []),
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}
