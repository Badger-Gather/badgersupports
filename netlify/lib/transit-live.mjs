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
 * Times: the timetable's seconds are elapsed seconds from the service day's
 * GTFS origin and may pass 24:00 (a 25:10 trip is 1:10 AM on the next civil
 * day, on the same service day), so departures are gathered for yesterday's,
 * today's and tomorrow's service days — tomorrow's, because a departure in
 * the first hours of the next service day can sit inside the look-ahead
 * window before that day begins (Q-3297) — and placed by the origin instant
 * of each. */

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

/* The UTC instant of a Chicago wall-clock time on one date: read the zone's
 * offset at the day's UTC reading of that time and step back by it. */
function chicagoWallMs(dateStr, hour) {
  const guess = Date.parse(`${dateStr}T${String(hour).padStart(2, "0")}:00:00Z`);
  const as = {};
  for (const p of partsFmt.formatToParts(new Date(guess))) as[p.type] = p.value;
  const localAsUtc = Date.UTC(+as.year, +as.month - 1, +as.day, (+as.hour) % 24, +as.minute, +as.second);
  return guess - (localAsUtc - guess);
}

/* The UTC instant of a GTFS service-day time: the timetable's seconds are
 * elapsed seconds from the service day's origin, and the origin is the day's
 * local noon minus twelve elapsed hours. Measuring from noon keeps the
 * origin clear of the DST transitions, which happen in the small hours, and
 * elapsed seconds past 24:00 stay on the same service day. */
const dayOriginCache = new Map();
export function serviceDayMs(dateStr, sec) {
  let origin = dayOriginCache.get(dateStr);
  if (origin == null) {
    origin = chicagoWallMs(dateStr, 12) - 12 * 3_600_000;
    if (dayOriginCache.size > 64) dayOriginCache.clear();
    dayOriginCache.set(dateStr, origin);
  }
  return origin + sec * 1000;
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

/* The merged outcome of every visit of one trip on one service day, keyed
 * by stop index, scheduled second and sequence. Visits are walked in
 * pattern order because the feed's stop updates pair and propagate in that
 * order:
 * - an update is paired with one visit only — first by its stop sequence,
 *   otherwise by stop id in visit order — and is never reused for another
 *   visit; a visit whose own update is absent stays unmatched;
 * - a stop update's delay carries to the visits after it until a later
 *   update changes it or a NO_DATA update ends it, and only then does the
 *   trip-level delay apply;
 * - a NO_DATA update keeps its visit on the scheduled time, not live, and
 *   ends delay propagation there. */
function tripOutcomes(index, trip, date, tu) {
  const p = index.schedule.patterns[trip.pattern] || {};
  const stops = nums(p.stops);
  const offsets = nums(p.offsets);
  const seqs = p.seqs != null ? nums(p.seqs) : [];
  const updates = tu?.stops || [];
  /* Every visit's sequence in this trip, so the stop-id fallback can tell an
     update recorded for another visit of this trip from one whose sequence
     names no visit here (Q-3116). */
  const tripSeqs = new Set(stops.map((_, j) => seqs[j] ?? j + 1));
  const used = new Set();
  const out = new Map();
  let carriedDelay = null;
  let ended = false;
  stops.forEach((si, i) => {
    const sec = trip.start + (offsets[i] ?? 0);
    const seq = seqs[i] ?? i + 1;
    const schedMs = serviceDayMs(date, sec);
    let ms = schedMs, live = false, delaySec = null, cancelled = false;
    if (tu) {
      if (tu.relationship === 3) cancelled = true;
      let stuIdx = updates.findIndex((s, ui) => !used.has(ui) && s.seq != null && s.seq === seq);
      if (stuIdx < 0) {
        const stopId = index.schedule.stops[si];
        /* The stop-id fallback never takes an update recorded for a
           different visit of this trip (Q-3116): on a loop route — one stop
           at sequences 10 and 30 — the sequence-30 update is not applied to
           the sequence-10 visit. An update whose sequence names no visit of
           this trip (or none at all) still falls back by stop, as Q-3025
           settled: its sequence matches nothing, so the stop it names is
           the only pairing it can make. (The narrower formulation of the
           same rule — refuse any update whose sequence names a visit of this
           trip — differs only for an update carrying this visit's own
           sequence, which the sequence match above has already claimed or
           consumed, so the two agree on every reachable state; this one is
           kept because it states the rule directly.) */
        stuIdx = updates.findIndex((s, ui) => !used.has(ui) && s.stopId === stopId && (s.seq == null || s.seq === seq || !tripSeqs.has(s.seq)));
      }
      const stu = stuIdx >= 0 ? updates[stuIdx] : null;
      if (stu) used.add(stuIdx);
      if (stu && stu.relationship === 2) {
        carriedDelay = null;
        ended = true;
      } else if (stu && stu.relationship === 1) {
        cancelled = true;
        const abs = stu.departureTime ?? stu.arrivalTime;
        const delay = stu.departureDelay ?? stu.arrivalDelay;
        if (abs != null) { carriedDelay = Math.round((abs * 1000 - schedMs) / 1000); ended = false; }
        else if (delay != null) { carriedDelay = delay; ended = false; }
      } else {
        const abs = stu ? stu.departureTime ?? stu.arrivalTime : null;
        const delay = stu ? stu.departureDelay ?? stu.arrivalDelay : null;
        if (abs != null) { ms = abs * 1000; delaySec = Math.round((ms - schedMs) / 1000); live = true; carriedDelay = delaySec; ended = false; }
        else if (delay != null) { ms = schedMs + delay * 1000; delaySec = delay; live = true; carriedDelay = delay; ended = false; }
        else if (!ended && carriedDelay != null) { ms = schedMs + carriedDelay * 1000; delaySec = carriedDelay; live = true; }
        else if (!stu && !ended && tu.delay != null) { ms = schedMs + tu.delay * 1000; delaySec = tu.delay; live = true; }
      }
    }
    out.set(`${si}|${sec}|${seq}`, { ms, schedMs, live, delaySec, cancelled });
  });
  return out;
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
  const outcomeCache = new Map();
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
        /* The update that belongs to this service day: an update naming a
           start date applies only to that day's run of the trip; one naming
           none applies as before. The trip's visits are merged once, in
           pattern order, and every stop this trip serves reads its own
           visit's outcome from that merge. */
        const serviceDay = date.replaceAll("-", "");
        const cacheKey = `${date}|${e.trip}`;
        if (!outcomeCache.has(cacheKey)) {
          const tu = (byTrip.get(trip.id) || []).find((u) => !u.startDate || u.startDate === serviceDay) || null;
          outcomeCache.set(cacheKey, tripOutcomes(index, trip, date, tu));
        }
        const { ms, schedMs, live, delaySec, cancelled } = outcomeCache.get(cacheKey).get(`${si}|${e.sec}|${e.seq}`) || { ms: serviceDayMs(date, e.sec), schedMs: serviceDayMs(date, e.sec), live: false, delaySec: null, cancelled: false };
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
 * routes or stops, and ones naming nothing (they are for everyone). An
 * alert carrying active periods stands only while one of them covers the
 * request time (`now`, in milliseconds); an alert with no periods is
 * unrestricted. A period bound the feed did not send is open on that side. */
export function alertsFor(alerts, { routes = new Set(), stops = new Set(), now = null } = {}) {
  return (alerts || []).filter((a) => {
    if (now != null && a.periods?.length) {
      const active = a.periods.some((p) => (p.start == null || p.start * 1000 <= now) && (p.end == null || now <= p.end * 1000));
      if (!active) return false;
    }
    const named = (a.routes?.length || 0) + (a.stops?.length || 0) > 0;
    if (!named) return true;
    return (a.routes || []).some((r) => routes.has(r)) || (a.stops || []).some((s) => stops.has(s));
  }).map((a) => ({ header: a.header, description: a.description, url: a.url, routes: a.routes || [], periods: a.periods || [] }));
}

/* One feed, read at most once per freshness window; a failed read serves the
 * last good copy inside its stale window, and nothing outside it. The failure
 * itself is held for the freshness window too: without that, a Metro outage
 * turned every poll into a fresh upstream read, and the sharing this module
 * promises held only while Metro answered. The held copy's own clock is not
 * reset by a failure, so stale serving still ends at its window. */
const rtHeld = { trips: null, vehicles: null, alerts: null };
const rtFailedAt = { trips: 0, vehicles: 0, alerts: 0 };
/* One read per kind in flight at a time: requests that arrive while a feed is
   being fetched and decoded share that read instead of each starting their
   own upstream fetch. */
const rtPending = { trips: null, vehicles: null, alerts: null };
export function forgetRt() { for (const k of Object.keys(rtHeld)) { rtHeld[k] = null; rtFailedAt[k] = 0; rtPending[k] = null; } }
async function rtFeed(kind, fetchImpl) {
  const now = Date.now();
  const held = rtHeld[kind];
  if (held && now - held.at < FRESH_MS[kind]) return held.data;
  if (now - rtFailedAt[kind] < FRESH_MS[kind]) {
    return held && now - held.at < STALE_OK_MS ? held.data : null;
  }
  if (rtPending[kind]) return rtPending[kind];
  rtPending[kind] = (async () => {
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
    } finally {
      rtPending[kind] = null;
    }
  })();
  return rtPending[kind];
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
    alerts: alertsFor(al?.alerts, { routes: routeSet, stops: new Set(wanted), now }),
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
