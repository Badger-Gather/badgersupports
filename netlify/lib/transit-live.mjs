/* The bus page's live half: Madison Metro's static timetable (content/transit/
 * schedule.json, carried in .build/server.json) merged with Metro's own GTFS-RT
 * feeds (netlify/lib/gtfsrt.mjs) — Trip Updates for the times, Vehicle Positions
 * for the map's buses, Alerts for the notices that ride with the departures.
 *
 * The merge rule is the redesign's (15 Nov 2026): a departure the live feed
 * speaks for shows its predicted time and says so; one it does not speak for
 * keeps its scheduled time, labelled Scheduled by the page; a trip or stop the
 * feed marks cancelled shows as cancelled, never silently dropped. A feed that
 * cannot be read leaves the schedule standing alone — the page says live times
 * are off rather than pretending. Each feed is read at most once per freshness
 * window per warm function (25 seconds for trips and vehicles, a minute for
 * alerts), and a failed read falls back to the last good copy for five
 * minutes; the browser keeps no answer (no-store) and the CDN holds each one
 * twenty seconds (router.mjs), inside this freshness window, so the sharing
 * happens here and at the edge — never in a database, which neither answer
 * touches.
 *
 * Times: the timetable's seconds run from a service day's Chicago midnight and
 * may pass 24:00 (a 25:10 trip is 1:10 AM on the next civil day, on the same
 * service day), so departures are gathered for yesterday's, today's and
 * tomorrow's service days — tomorrow's, because a departure in the first
 * hours of the next service day can sit inside the look-ahead window before
 * that day begins (Q-3297) — and placed by the Chicago-midnight instant of
 * each. */

import { serverContent } from "./content.mjs";
import { decodeFeed } from "./gtfsrt.mjs";

export const RT_URLS = {
  trips: "https://metromap.cityofmadison.com/gtfsrt/trips",
  vehicles: "https://metromap.cityofmadison.com/gtfsrt/vehicles",
  alerts: "https://metromap.cityofmadison.com/gtfsrt/alerts",
};
const FRESH_MS = { trips: 25_000, vehicles: 25_000, alerts: 60_000 };
const STALE_OK_MS = 5 * 60_000;
const AHEAD_MS = 3 * 60 * 60_000;
const BEHIND_MS = 45 * 60_000;
const PER_STOP = 10;

const TZ = "America/Chicago";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const partsFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const chicagoDayOf = (ms) => dayFmt.format(new Date(ms));
export const addDays = (dateStr, n) => { const d = new Date(`${dateStr}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* The UTC instant of a Chicago midnight: read the zone's offset at the day's
 * UTC midnight and step back by it. One reading is enough — an offset change
 * inside the step happens only on the two DST mornings, and the live merge
 * dominates the error there. */
export function chicagoMidnightMs(dateStr) {
  const guess = Date.parse(`${dateStr}T00:00:00Z`);
  const as = {};
  for (const p of partsFmt.formatToParts(new Date(guess))) as[p.type] = p.value;
  const localAsUtc = Date.UTC(+as.year, +as.month - 1, +as.day, (+as.hour) % 24, +as.minute, +as.second);
  return guess - (localAsUtc - guess);
}

/* The UTC instant of a GTFS service-day time (Q-3282): the timetable's seconds
 * are wall-clock seconds from the service day's Chicago midnight, not elapsed
 * seconds, so on a DST transition day the civil day has 23 or 25 elapsed hours
 * and adding the seconds to the midnight instant lands an hour off after the
 * transition. The day's elapsed length, read from its two midnights, gives the
 * correction: on the spring day, wall times at or after 03:00 sit one hour
 * earlier in elapsed time (wall times inside the skipped 02:00 hour read as
 * the hour after it); on the fall day, wall times at or after 02:00 sit one
 * hour later, and the repeated 01:00 hour reads as its first occurrence.
 * Times past 24:00 belong to the next civil day and convert there. */
const dayOriginCache = new Map();
export function serviceDayMs(dateStr, sec) {
  if (sec >= 86400) return serviceDayMs(addDays(dateStr, 1), sec - 86400);
  let origin = dayOriginCache.get(dateStr);
  if (!origin) {
    const start = chicagoMidnightMs(dateStr);
    origin = { start, len: chicagoMidnightMs(addDays(dateStr, 1)) - start };
    if (dayOriginCache.size > 64) dayOriginCache.clear();
    dayOriginCache.set(dateStr, origin);
  }
  let adjust = 0;
  if (origin.len < 86_400_000) adjust = sec < 10_800 ? 0 : -3_600_000;
  else if (origin.len > 86_400_000) adjust = sec < 7_200 ? 0 : 3_600_000;
  return origin.start + sec * 1000 + adjust;
}

/* A pattern's stops and offsets ride in the schedule file as slash-joined
 * strings (the builder's note in ops/transit.mjs says why); an array is taken
 * as it stands, so a schedule written either way reads the same. */
const nums = (v) => (Array.isArray(v) ? v : String(v ?? "").split("/").filter((x) => x !== "").map(Number));

/* The schedule with its lookups built once: every trip expanded onto its
 * pattern's stops, each stop holding its departures in time order. */
let heldIndex = null;
let heldSchedule = null;
export function scheduleIndex(schedule) {
  if (heldIndex && heldSchedule === schedule) return heldIndex;
  const routeById = new Map((schedule.routes || []).map((r, i) => [r.id, i]));
  const trips = (schedule.trips || []).map((t) => {
    const p = (schedule.patterns || [])[t.pattern];
    if (!p) return null;
    return { id: t.id, service: t.service, start: t.start, route: routeById.get(p.route), dir: p.dir, headsign: (schedule.headsigns || [])[p.headsign] || "", pattern: t.pattern };
  }).filter(Boolean);
  const byStop = new Map();
  trips.forEach((trip, ti) => {
    const p = schedule.patterns[trip.pattern];
    const stops = nums(p.stops);
    const offsets = nums(p.offsets);
    /* The feed's real stop_sequence for each visit, when the schedule carries it
       (Q-3025): GTFS requires only that stop_sequence increase, so a feed may number
       its stops in steps or from another base, and an invented index + 1 sequence
       matches nothing in its Trip Updates. Schedules built before the sequence was
       carried have no seqs and fall back to index + 1, as before. */
    const seqs = p.seqs != null ? nums(p.seqs) : [];
    stops.forEach((stopIdx, i) => {
      const list = byStop.get(stopIdx) || [];
      /* The stop's sequence in its trip, as the feed numbers it: a trip that
         visits one stop twice is told apart by sequence, not by stop alone (P19-32). */
      list.push({ trip: ti, sec: trip.start + offsets[i], seq: seqs[i] ?? i + 1 });
      byStop.set(stopIdx, list);
    });
  });
  for (const list of byStop.values()) list.sort((a, b) => a.sec - b.sec);
  heldIndex = {
    schedule, trips, byStop,
    stopIdToIdx: new Map((schedule.stops || []).map((id, i) => [id, i])),
    routeById,
  };
  heldSchedule = schedule;
  return heldIndex;
}

/* The services running on one Chicago date: the weekly pattern, with the
 * day's dated exceptions laid over it (1 adds, 2 removes). */
export function activeServices(schedule, dateStr) {
  const dow = (new Date(`${dateStr}T12:00:00Z`).getUTCDay() + 6) % 7;
  const on = new Set();
  (schedule.services || []).forEach((s, i) => { if (s.start <= dateStr && dateStr <= s.end && s.days[dow]) on.add(i); });
  for (const [si, type] of schedule.exceptions?.[dateStr] || []) { if (type === 1) on.add(si); else if (type === 2) on.delete(si); }
  return on;
}

/* How many times the trip's pattern visits stop index `si` before the visit
 * numbered `seq`: the pairing key for sequence-less updates at a repeated
 * stop (Q-3297). Patterns are read once per trip and held for the merge. */
const patternVisits = new Map();
let patternVisitsFor = null;
function visitOccurrence(index, trip, si, seq) {
  if (patternVisitsFor !== index.schedule) { patternVisits.clear(); patternVisitsFor = index.schedule; }
  let visits = patternVisits.get(trip.pattern);
  if (!visits) {
    const p = index.schedule.patterns[trip.pattern] || {};
    const stops = nums(p.stops);
    const seqs = p.seqs != null ? nums(p.seqs) : [];
    visits = stops.map((stopIdx, i) => ({ stopIdx, seq: seqs[i] ?? i + 1 }));
    if (patternVisits.size > 512) patternVisits.clear();
    patternVisits.set(trip.pattern, visits);
  }
  let n = 0;
  for (const v of visits) {
    if (v.seq === seq) return v.stopIdx === si ? n : 0;
    if (v.stopIdx === si) n++;
  }
  return 0;
}

/* Departures at the given stop indices, merged. `rt` is a decoded Trip Updates
 * feed or null. Returns a Map from stop index to its departures, soonest first,
 * each { route, headsign, dir, stop, time, scheduled, live, delaySec, cancelled, trip }
 * with times as ISO strings. `stop` is the GTFS stop id the departure leaves
 * from, so a row drawn from several merged stops can name its own stop. */
export function mergedDepartures(index, stopIdxs, { now = Date.now(), rt = null, routeName = null } = {}) {
  const byTrip = new Map();
  if (rt) for (const tu of rt.tripUpdates || []) if (tu.tripId) { const list = byTrip.get(tu.tripId) || []; list.push(tu); byTrip.set(tu.tripId, list); }
  const today = chicagoDayOf(now);
  const out = new Map(stopIdxs.map((si) => [si, []]));
  const seen = new Set();
  for (const dayOffset of [-1, 0, 1]) {
    const date = addDays(today, dayOffset);
    const active = activeServices(index.schedule, date);
    if (!active.size) continue;
    for (const si of stopIdxs) {
      const gtfsStopId = index.schedule.stops[si];
      for (const e of index.byStop.get(si) || []) {
        const trip = index.trips[e.trip];
        if (!active.has(trip.service)) continue;
        const route = index.schedule.routes[trip.route];
        if (!route) continue;
        if (routeName && route.name !== routeName && route.id !== routeName) continue;
        const schedMs = serviceDayMs(date, e.sec);
        let ms = schedMs, live = false, delaySec = null, cancelled = false;
        /* The update that belongs to this service day (P19-31): an update naming a
           start date applies only to that day's run of the trip; one naming none
           applies as before. */
        const serviceDay = date.replaceAll("-", "");
        const tu = (byTrip.get(trip.id) || []).find((u) => !u.startDate || u.startDate === serviceDay);
        if (tu) {
          if (tu.relationship === 3) cancelled = true;
          /* The stop update for this visit (P19-32): matched first by the stop's
             sequence in the trip — a trip visiting one stop twice has two updates
             for it — and otherwise by stop id (Q-3025): the fallback is not limited
             to updates carrying no sequence, because a live feed whose numbering
             differs from the static pattern's must still land its update on the
             stop it names rather than lose it. */
          /* The by-stop fallback takes the update for this visit, not the first
             visit's (Q-3297): when a trip visits one stop more than once and the
             updates carry no usable sequence, the visits and the updates are
             paired in order — the second visit takes the second update naming
             its stop. */
          const byStop = (tu.stops || []).filter((s) => s.stopId === gtfsStopId);
          const stu = (tu.stops || []).find((s) => s.seq != null && s.seq === e.seq)
            || byStop[Math.min(visitOccurrence(index, trip, si, e.seq), Math.max(0, byStop.length - 1))];
          if (stu) {
            if (stu.relationship === 1) cancelled = true;
            const abs = stu.departureTime ?? stu.arrivalTime;
            const delay = stu.departureDelay ?? stu.arrivalDelay ?? tu.delay;
            if (abs != null) { ms = abs * 1000; delaySec = Math.round((ms - schedMs) / 1000); live = true; }
            else if (delay != null) { ms = schedMs + delay * 1000; delaySec = delay; live = true; }
          } else if (tu.delay != null) {
            ms = schedMs + tu.delay * 1000; delaySec = tu.delay; live = true;
          }
        }
        /* The window is judged on the time the bus is now expected, not the
         * scheduled time: a prediction has no upper bound, so a bus more than
         * BEHIND_MS late is still upcoming once its delay is laid over the
         * schedule. A cancelled trip keeps its scheduled time for the window,
         * as before. */
        const winMs = cancelled ? schedMs : ms;
        if (winMs < now - BEHIND_MS || winMs > now + AHEAD_MS) continue;
        if (!cancelled && ms < now - 60_000) continue;
        /* A trip evaluated on both service days is one bus, not two — at one stop:
           the duplicate key names the stop too (P19-33), so the same bus leaving
           two asked-for stops at one instant is a departure at each. */
        const key = `${si}|${trip.id}|${ms}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.get(si).push({
          route: route.name, headsign: trip.headsign, dir: trip.dir, stop: gtfsStopId,
          time: new Date(ms).toISOString(), scheduled: new Date(schedMs).toISOString(),
          live, delaySec, cancelled, trip: trip.id,
        });
      }
    }
  }
  for (const [si, list] of out) out.set(si, list.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).slice(0, PER_STOP));
  return out;
}

/* The alerts that belong with a set of departures: ones naming one of its
 * routes or stops, and ones naming nothing (they are for everyone). */
export function alertsFor(alerts, { routes = new Set(), stops = new Set() } = {}) {
  return (alerts || []).filter((a) => {
    const named = (a.routes?.length || 0) + (a.stops?.length || 0) > 0;
    if (!named) return true;
    return (a.routes || []).some((r) => routes.has(r)) || (a.stops || []).some((s) => stops.has(s));
  }).map((a) => ({ header: a.header, description: a.description, url: a.url, routes: a.routes || [] }));
}

/* One feed, read at most once per freshness window; a failed read serves the
 * last good copy inside its stale window, and nothing outside it. The failure
 * itself is held for the freshness window too: without that, a Metro outage
 * turned every poll into a fresh upstream read, and the sharing this module
 * promises held only while Metro answered. The held copy's own clock is not
 * reset by a failure, so stale serving still ends at its window. */
const rtHeld = { trips: null, vehicles: null, alerts: null };
const rtFailedAt = { trips: 0, vehicles: 0, alerts: 0 };
export function forgetRt() { for (const k of Object.keys(rtHeld)) { rtHeld[k] = null; rtFailedAt[k] = 0; } }
async function rtFeed(kind, fetchImpl) {
  const now = Date.now();
  const held = rtHeld[kind];
  if (held && now - held.at < FRESH_MS[kind]) return held.data;
  if (now - rtFailedAt[kind] < FRESH_MS[kind]) {
    return held && now - held.at < STALE_OK_MS ? held.data : null;
  }
  try {
    const res = await fetchImpl(RT_URLS[kind], { signal: AbortSignal.timeout(8_000), headers: { "user-agent": "BadgerSupportsWebsite/1.0" } });
    if (!res.ok) throw new Error(`the ${kind} feed answered ${res.status}`);
    const data = decodeFeed(Buffer.from(await res.arrayBuffer()));
    rtHeld[kind] = { at: now, data };
    rtFailedAt[kind] = 0;
    return data;
  } catch {
    rtFailedAt[kind] = now;
    if (held && now - held.at < STALE_OK_MS) return held.data;
    return null;
  }
}

const stopList = (param) => [...new Set(String(param || "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 48);

/* The timetable's last service day: the feed's own end where it names one, every service's
   end, and every date a dated exception adds a service on (type 1 in schedule.exceptions —
   a bus runs that day even when it falls past the feed and service ends) — the latest of
   them is the last day a bus runs on this timetable. */
export const timetableEnd = (schedule) => [schedule?.feed?.end, schedule?.feed?.to, ...(schedule?.services || []).map((s) => s.end),
  ...Object.entries(schedule?.exceptions || {}).filter(([, list]) => (list || []).some(([, type]) => type === 1)).map(([d]) => d)]
  .filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().at(-1) || null;

/* Whether the timetable has truly ended at `now` (Q-3297): the last service
 * day's trips run past its midnight — a 25:10 trip ends at 1:10 AM the next
 * civil day — so the timetable is not lapsed until the latest trip time on
 * that last day has passed, not at the day's own end. The tail is the
 * schedule's latest trip end (start plus its pattern's last offset); it is
 * computed once per schedule object. */
const tailSecCache = new WeakMap();
export function timetableLapsed(schedule, now) {
  const feedEnd = timetableEnd(schedule);
  if (!feedEnd) return false;
  if (chicagoDayOf(now) <= feedEnd) return false;
  let tailSec = tailSecCache.get(schedule);
  if (tailSec == null) {
    tailSec = 0;
    const patterns = schedule.patterns || [];
    for (const t of schedule.trips || []) {
      const offs = patterns[t.pattern] ? nums(patterns[t.pattern].offsets) : [];
      const end = (t.start || 0) + (offs.length ? Math.max(...offs) : 0);
      if (end > tailSec) tailSec = end;
    }
    tailSecCache.set(schedule, tailSec);
  }
  return now >= serviceDayMs(feedEnd, tailSec);
}

/* GET /api/transit/departures?stops=<gtfs ids>&route=<name> */
export async function transitDepartures(searchParams, { fetchImpl = fetch, now = Date.now() } = {}) {
  const schedule = serverContent().transit?.schedule;
  if (!schedule) return { ok: true, live: false, generatedAt: new Date(now).toISOString(), feed: null, lapsed: false, feedEnd: null, updated: null, stops: {}, alerts: [] };
  const index = scheduleIndex(schedule);
  const wanted = stopList(searchParams.get("stops"));
  const idxs = wanted.map((id) => index.stopIdToIdx.get(id)).filter((i) => i != null);
  const routeName = searchParams.get("route") || null;
  /* No stop this timetable knows: nothing to merge, so Metro's feeds are not read for it
     (burn hunt round 3). The answer keeps the shape, with live off and no stops. */
  if (!idxs.length) {
    const feedEnd = timetableEnd(schedule);
    return { ok: true, live: false, generatedAt: new Date(now).toISOString(), feed: schedule.feed, lapsed: timetableLapsed(schedule, now), feedEnd, updated: schedule.downloaded || null, stops: {}, alerts: [] };
  }
  const [tu, al] = await Promise.all([rtFeed("trips", fetchImpl), rtFeed("alerts", fetchImpl)]);
  const merged = mergedDepartures(index, idxs, { now, rt: tu, routeName });
  const stops = {};
  const routeSet = new Set(routeName ? [routeName] : []);
  for (const [si, list] of merged) {
    stops[schedule.stops[si]] = list;
    for (const d of list) routeSet.add(d.route);
  }
  /* Alerts name routes by their GTFS id, which need not equal the name the
   * departures carry: every route in the set contributes both spellings, so
   * an alert for one of these routes is not missed on the difference. */
  for (const r of schedule.routes || []) if (routeSet.has(r.name) || routeSet.has(r.id)) { routeSet.add(r.name); routeSet.add(r.id); }
  /* Past the timetable's last service day the answer says so (workflow audit PF-6): the lists
     below are empty then because the timetable has ended, and the page says that — with the day
     it ended and when the timetable was last updated — instead of leaving an empty list to be
     read as a fault. The rebuild at the next service change is then a refresh, not a rescue. */
  const feedEnd = timetableEnd(schedule);
  return {
    ok: true, live: !!tu, generatedAt: new Date(now).toISOString(), feed: schedule.feed,
    lapsed: timetableLapsed(schedule, now), feedEnd, updated: schedule.downloaded || null,
    stops,
    alerts: alertsFor(al?.alerts, { routes: routeSet, stops: new Set(wanted) }),
  };
}

/* GET /api/transit/vehicles?route=<name> */
export async function transitVehicles(searchParams, { fetchImpl = fetch } = {}) {
  const routeName = searchParams.get("route") || null;
  /* A route this timetable does not carry has no vehicles to show; the feed is not read
     for it (burn hunt round 3). With no timetable the check cannot be made and the feed
     answers as before. */
  const schedule = serverContent().transit?.schedule;
  const routeRec = routeName && schedule?.routes?.length
    ? schedule.routes.find((r) => r.name === routeName || r.id === routeName) : null;
  if (routeName && schedule?.routes?.length && !routeRec) {
    return { ok: true, live: false, generatedAt: new Date().toISOString(), vehicles: [] };
  }
  /* The feed names vehicles by GTFS route id, the page asks by the route's
   * name or id: both spellings of the resolved route match. */
  const routeIds = new Set(routeName ? [routeName, routeRec?.id].filter(Boolean) : []);
  const veh = await rtFeed("vehicles", fetchImpl);
  const vehicles = (veh?.vehicles || [])
    .filter((v) => v.lat != null && v.lon != null && (!routeName || routeIds.has(v.routeId)))
    .map((v) => ({ route: v.routeId, trip: v.tripId, lat: v.lat, lon: v.lon, bearing: v.bearing }));
  return { ok: true, live: !!veh, generatedAt: new Date().toISOString(), vehicles };
}
