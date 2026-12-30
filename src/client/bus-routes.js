/* The Bus Routes page's script (Explore redesign, approved 15 Nov 2026).
 *
 * Three jobs, in the page's own order. Next Buses: the three stop panels are
 * filled from /api/transit/departures — the site's function merges Metro's
 * static timetable with Metro's live GTFS-RT — and re-read every half minute;
 * a departure the live feed speaks for counts down, one it does not keeps its
 * clock time and says Scheduled, and the line over the panels says which state
 * the page is in, so a dead feed is announced, never hidden. One Route at a
 * Time: the chosen route's variants, its stop strip, the next departures at the
 * chosen stop, and its true shape on a Leaflet map (loaded only when the map
 * is first drawn) with the route's buses from the Vehicle Positions feed.
 * From Your Address: each address is placed by /api/geocode — looked up, never
 * kept — and the stops within a short walk are read from the timetable data the
 * page already holds, with their next departures from the same live answer.
 *
 * Nothing here writes a word of its own: every label comes from the page's
 * text table, and rows are built node by node. */

import { t } from "./text.js";
import { deadline, createLatestWins } from "./fetch-timeout.js";
import { createIdlePoll } from "./idle-poll.js";

const root = document.querySelector("[data-bus-routes]");
if (root) {
  const data = JSON.parse(document.getElementById(`${root.getAttribute("data-block")}-data`).textContent);
  /* A variant's stops ride slash-joined in the data file (the builder's note
     in ops/transit.mjs says why); the page reads them as numbers from here. */
  for (const list of data.variants || []) for (const v of list) v.stops = String(v.stops ?? "").split("/").filter((x) => x !== "").map(Number);
  const routeByName = new Map((data.routes || []).map((r) => [r.name, r]));
  /* Departure times are the transit service's, not the visitor's: the
     formatter is pinned to Metro's zone (P18-31), so a visitor elsewhere
     sees Madison clock times, matching the timetable. */
  const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
  const REFRESH_MS = 30_000;
  const WALK_M = 500, WALK_PER_MIN = 80;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const fmtTime = (iso) => timeFmt.format(new Date(iso));
  const dayFmt = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const dayWords = (iso) => (iso ? dayFmt.format(new Date(`${iso}T12:00:00Z`)) : "");
  /* The timetable has ended (the answer's lapsed state, PF-6): the words the panels and the
     route rows stand in place of their lists, matching the ones the page was drawn with. */
  const endedText = (body) => t("explore.bus.ended", { end: dayWords(body.feedEnd), updated: dayWords(body.updated || body.feedEnd) });
  const badgeEl = (name) => el("span", `bus-badge bus-badge--r${name}`, name);
  const freeEl = () => el("span", "bus-free", t("explore.bus.free"));

  function bigText(d) {
    if (!d.live) return fmtTime(d.time);
    const mins = Math.round((Date.parse(d.time) - Date.now()) / 60_000);
    if (mins <= 0) return t("explore.bus.due");
    if (mins < 60) return t("explore.bus.min", { n: mins });
    return fmtTime(d.time);
  }
  function delayText(d) {
    if (d.delaySec == null || Math.abs(d.delaySec) < 60) return "";
    const n = Math.round(Math.abs(d.delaySec) / 60);
    return d.delaySec > 0 ? t("explore.bus.late", { n }) : t("explore.bus.early", { n });
  }
  function depRow(d, next, showStop = false) {
    const row = el("div", "bus-row");
    row.append(badgeEl(d.route));
    const mid = el("span", "bus-dir", `${t("explore.bus.to")} ${d.headsign}`);
    const route = routeByName.get(d.route);
    if (route && route.free) mid.append(freeEl());
    /* A panel merges several stops: the row names the stop this bus leaves
       from, so a visitor at a multi-platform corner knows which sign to
       stand at (WF89-5). Single-stop rows already name their stop above. */
    if (showStop && d.stop) {
      const s = (data.stops || []).find((x) => x.id === d.stop);
      if (s) mid.append(el("span", "bus-walk", t("explore.bus.fromStop", { stop: s.name })));
    }
    row.append(mid);
    const eta = el("span", "bus-eta");
    if (d.cancelled) {
      eta.append(el("span", "bus-big bus-cancelled", t("explore.bus.cancelled")));
    } else {
      eta.append(el("span", "bus-big", bigText(d)));
      const bits = [];
      if (next && next.length) bits.push(`${t("explore.bus.then")} ${next.map((x) => fmtTime(x.time)).join(" · ")}`);
      const delay = delayText(d);
      if (delay) bits.push(delay);
      if (!d.live) bits.push(t("explore.bus.scheduledTag"));
      if (bits.length) eta.append(el("span", "bus-more", bits.join(" · ")));
    }
    row.append(eta);
    return row;
  }
  /* One stop set's departures, one row per route and direction: the soonest
   * bus is the row, the two after it ride along as "then" times. A trip that
   * serves two stops of the set counts once, at its earliest time. */
  function groupsFor(body, stopIds) {
    const byTrip = new Map();
    for (const gid of stopIds) for (const d of body.stops?.[gid] || []) {
      /* A live prediction whose moment has passed is stale, not "Due": the countdown
         re-renders the held answer between reads, and without this a bus that never
         came stands at Due until a later answer lands. Two minutes of grace covers
         a bus standing at the stop (Q-1396). */
      if (d.live && Date.parse(d.time) < Date.now() - 120_000) continue;
      /* A held scheduled departure expires the same way (Q-3301): between
         reads the countdown re-renders the held answer, and a scheduled time
         now past would otherwise stand showing a clock time already gone.
         The merge drops a scheduled departure a minute past its time, so the
         held answer drops it on the same terms. A cancelled departure keeps
         its scheduled time, as the merge keeps it. */
      if (!d.live && !d.cancelled && Date.parse(d.time) < Date.now() - 60_000) continue;
      const cur = byTrip.get(d.trip);
      if (!cur || d.time < cur.time) byTrip.set(d.trip, d);
    }
    const groups = new Map();
    for (const d of byTrip.values()) {
      const key = `${d.route}|${d.headsign}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    return [...groups.values()]
      .map((list) => list.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)))
      .sort((a, b) => Date.parse(a[0].time) - Date.parse(b[0].time));
  }
  /* Every departures read carries the shared deadline (fetch-timeout.js): the panels,
     the route view and the address results all wait on this one read, and a hang becomes
     the failure state each caller already has — the load-failed line with its retry —
     instead of the loading line standing forever. */
  /* One read in flight per question: a touch that resumes the asking and the click
     that follows it must not pay for the same answer twice. */
  const depsInFlight = new Map();
  function fetchDeps(stopIds, routeName) {
    const q = new URLSearchParams({ stops: stopIds.join(",") });
    if (routeName) q.set("route", routeName);
    const key = String(q);
    if (!depsInFlight.has(key)) {
      depsInFlight.set(key, (async () => {
        const limit = deadline();
        try {
          const res = await fetch(`/api/transit/departures?${q}`, { headers: { accept: "application/json" }, signal: limit.signal });
          if (!res.ok) throw new Error("departures");
          return await res.json();
        } finally { limit.clear(); depsInFlight.delete(key); }
      })());
    }
    return depsInFlight.get(key);
  }
  /* An answer's fingerprint for the idle rhythm (idle-poll.js): everything but the
     moment it was generated, which moves even when no bus has. */
  const fingerprint = (body) => JSON.stringify({ ...body, generatedAt: undefined });
  /* A failed refresh keeps the last answer standing, but its predictions are
     no longer live (P18-32): the held departures are re-labelled scheduled,
     so rows show clock times with the Scheduled tag instead of counting
     down stale predictions. The next successful read replaces the body. */
  function markStale(body) {
    if (!body) return;
    body.live = false;
    /* The departure's own time goes back to its scheduled time too (Q-3301):
       clearing live alone left the stale predicted time standing, labelled
       Scheduled, so the row showed a prediction as if it were the timetable.
       The delay leaves with the prediction it belonged to. */
    for (const list of Object.values(body.stops || {})) for (const d of list) {
      d.live = false;
      if (d.scheduled) d.time = d.scheduled;
      d.delaySec = null;
    }
  }
  function retryButton(onClick) {
    const p = el("p", "bus-retryline");
    const btn = el("button", "btn btn--quiet", t("explore.bus.retry"));
    btn.type = "button";
    btn.addEventListener("click", onClick);
    p.append(btn);
    return p;
  }

  /* — the panels — */
  const statusLine = root.querySelector("[data-bus-status]");
  const alertsBox = root.querySelector("[data-bus-alerts]");
  const panelRows = [...root.querySelectorAll("[data-bus-panel-rows]")];
  let panelBody = null;
  /* An alert's address comes from the transit feed, so it is used as a link only
     when it is a web address: anything else the feed carries — a javascript:
     address above all — is not a link at all, and the header stands as text
     (Q-1398). */
  const webAddress = (u) => {
    try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:" ? u : null; } catch { return null; }
  };
  function renderAlerts(alerts, box = alertsBox) {
    box.replaceChildren();
    if (!alerts || !alerts.length) { box.hidden = true; return; }
    for (const a of alerts) {
      const boxEl = el("div", "bus-alert");
      const head = el("p", "bus-alert-head");
      const url = a.url ? webAddress(a.url) : null;
      if (url) { const link = el("a", "", a.header || ""); link.href = url; head.append(link); }
      else head.textContent = a.header || "";
      boxEl.append(head);
      if (a.description) boxEl.append(el("p", "bus-alert-body", a.description));
      box.append(boxEl);
    }
    box.hidden = false;
  }
  function renderPanels() {
    if (!panelBody) return;
    if (panelBody.lapsed) {
      data.panels.forEach((panel, i) => {
        const box = panelRows[i];
        if (box) box.replaceChildren(el("p", "bus-none", endedText(panelBody)));
      });
      renderAlerts([]);
      return;
    }
    data.panels.forEach((panel, i) => {
      const box = panelRows[i];
      if (!box) return;
      box.replaceChildren();
      const groups = groupsFor(panelBody, panel.stops).slice(0, 8);
      if (!groups.length) { box.append(el("p", "bus-none", t("explore.bus.noneToday"))); return; }
      for (const list of groups) box.append(depRow(list[0], list.slice(1, 3), true));
    });
    renderAlerts(panelBody.alerts);
  }
  async function loadPanels() {
    const stopIds = [...new Set(data.panels.flatMap((p) => p.stops))];
    try {
      panelBody = await fetchDeps(stopIds);
      statusLine.textContent = panelBody.lapsed ? endedText(panelBody) : panelBody.live ? t("explore.bus.statusLive") : t("explore.bus.statusScheduled");
      renderPanels();
      return fingerprint(panelBody);
    } catch {
      /* A failed refresh after a success keeps the last times standing, but
         the status line stops calling them live (WF89-48). */
      if (panelBody) { markStale(panelBody); statusLine.textContent = t("explore.bus.statusScheduled"); renderPanels(); return "panels-standing"; }
      statusLine.textContent = t("explore.bus.statusDown");
      panelRows.forEach((box) => {
        box.replaceChildren(el("p", "bus-none", t("explore.bus.loadFailed")));
        box.append(retryButton(() => { box.replaceChildren(el("p", "bus-loading", t("explore.bus.loading"))); loadPanels(); }));
      });
      return "panels-down";
    }
  }

  /* — one route at a time — */
  const state = { route: data.home || 0, variant: data.homeVariant || 0, stop: null };
  const chips = [...root.querySelectorAll("[data-bus-chip]")];
  const variantSel = root.querySelector("[data-bus-variant]");
  const routeRows = root.querySelector("[data-bus-route-rows]");
  const fromLine = root.querySelector("[data-bus-from]");
  const strip = root.querySelector("[data-bus-strip]");
  const routeHead = root.querySelector(".bus-routehead");
  const mapNote = root.querySelector("[data-bus-mapnote]");
  const routeAlerts = root.querySelector("[data-bus-route-alerts]");
  const variant = () => (data.variants?.[state.route] || [])[state.variant] || null;
  let routeBody = null;
  /* The stop the route view opens on: the first of the variant's stops that
     stands in the East Campus Mall panel set, when the variant serves one —
     most visitors reading this page are standing there (WF89-52). */
  const campusStopIds = new Set((data.panels.find((p) => p.id === "east-campus-mall") || data.panels[0] || {}).stops || []);
  function defaultStop(v) {
    if (!v) return null;
    for (const si of v.stops) if (campusStopIds.has(data.stops[si]?.id)) return si;
    return v.stops[0];
  }

  function selectStop(si) {
    state.stop = si;
    /* The previous stop's departures leave with it (P18-2): the chip and
       variant handlers already clear the held answer and show the loading
       line; without the same here, the old stop's rows stood under the new
       stop's name, and a failed read re-rendered them as its answer. The
       alerts go with them, as they do on a route change: they were the
       previous read's, and a failed read would leave them standing as
       though they were this stop's. */
    routeBody = null; renderRouteRows();
    if (routeAlerts) renderAlerts([], routeAlerts);
    renderStrip(); renderFrom(); loadRouteDeps(); drawRoute();
  }
  function renderStrip() {
    const v = variant();
    const route = data.routes[state.route];
    strip.className = `bus-strip bus-strip--r${route.name}`;
    strip.replaceChildren();
    if (!v) return;
    if (state.stop == null || !v.stops.includes(state.stop)) state.stop = defaultStop(v);
    v.stops.forEach((si, i) => {
      const li = el("li", i === 0 || i === v.stops.length - 1 ? "key" : "");
      const btn = el("button", `bus-stopbtn${si === state.stop ? " is-here" : ""}`, data.stops[si]?.name || "");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(si === state.stop));
      btn.addEventListener("click", () => selectStop(si));
      li.append(btn);
      strip.append(li);
    });
  }
  function renderFrom() {
    const s = data.stops[state.stop];
    fromLine.textContent = s ? t("explore.bus.fromStop", { stop: s.name }) : "";
  }
  function renderRouteHead() {
    const route = data.routes[state.route];
    const big = badgeEl(route.name);
    big.classList.add("bus-badge--big");
    routeHead.querySelector(".bus-badge")?.replaceWith(big);
    const name = routeHead.querySelector(".bus-routename");
    name.replaceChildren(document.createTextNode(route.long));
    if (route.free) name.append(freeEl());
    variantSel.replaceChildren();
    (data.variants?.[state.route] || []).forEach((v, i) => {
      const opt = el("option", "", `${t("explore.bus.to")} ${v.headsign}`);
      opt.value = String(i);
      opt.selected = i === state.variant;
      variantSel.append(opt);
    });
  }
  function renderRouteRows() {
    routeRows.replaceChildren();
    if (!routeBody) { routeRows.append(el("p", "bus-loading", t("explore.bus.loading"))); return; }
    if (routeBody.lapsed) { routeRows.append(el("p", "bus-none", endedText(routeBody))); return; }
    const s = data.stops[state.stop];
    const groups = s ? groupsFor(routeBody, [s.id]) : [];
    if (!groups.length) { routeRows.append(el("p", "bus-none", t("explore.bus.noneToday"))); return; }
    for (const list of groups.slice(0, 4)) routeRows.append(depRow(list[0], list.slice(1, 3)));
  }
  async function loadRouteDeps() {
    const s = data.stops[state.stop];
    if (!s) return "route-none";
    /* The selection this read is for, named before the wait: the answer is applied
       only if that selection still stands when it lands — a superseded answer would
       draw one stop's times under another stop's name (Q-1396). */
    const stopId = s.id;
    const routeName = data.routes[state.route].name;
    const superseded = () => data.stops[state.stop]?.id !== stopId || data.routes[state.route].name !== routeName;
    try {
      const body = await fetchDeps([stopId], routeName);
      if (superseded()) return "route-superseded";
      routeBody = body;
      /* The route answer carries this route's service alerts; they stand in
         the route panel, not only above the panels (WF89-47). */
      if (routeAlerts) renderAlerts(routeBody.alerts, routeAlerts);
      renderRouteRows();
      return fingerprint(routeBody);
    } catch {
      if (superseded()) return "route-superseded";
      if (routeBody) { markStale(routeBody); renderRouteRows(); return "route-standing"; }
      routeRows.replaceChildren(el("p", "bus-none", t("explore.bus.loadFailed")));
      routeRows.append(retryButton(() => { routeBody = null; renderRouteRows(); loadRouteDeps(); }));
      return "route-down";
    }
  }
  chips.forEach((chip) => chip.addEventListener("click", () => {
    state.route = Number(chip.getAttribute("data-bus-chip"));
    state.variant = 0;
    const vs = data.variants?.[state.route] || [];
    vs.forEach((v, i) => { if (v.trips > (vs[state.variant]?.trips || 0)) state.variant = i; });
    state.stop = null;
    chips.forEach((c) => { const on = c === chip; c.classList.toggle("is-on", on); c.setAttribute("aria-pressed", String(on)); });
    renderRouteHead(); renderStrip(); renderFrom(); routeBody = null; if (routeAlerts) renderAlerts([], routeAlerts); renderRouteRows(); loadRouteDeps(); drawRoute();
  }));
  variantSel.addEventListener("change", () => {
    state.variant = Number(variantSel.value);
    state.stop = null;
    renderStrip(); renderFrom(); routeBody = null; if (routeAlerts) renderAlerts([], routeAlerts); renderRouteRows(); loadRouteDeps(); drawRoute();
  });

  /* — the map: Leaflet, loaded on first draw; the route's shape and stops,
   * then its buses. A map that cannot load leaves a note, never a hole. — */
  let L = null, map = null, routeLayer = null, busLayer = null;
  async function ensureMap() {
    if (map) return true;
    if (!data.vendorJs) { mapNote.textContent = t("explore.bus.mapFailed"); return false; }
    try { await import(data.vendorJs); } catch { mapNote.textContent = t("explore.bus.mapFailed"); return false; }
    L = window.L;
    if (!L) { mapNote.textContent = t("explore.bus.mapFailed"); return false; }
    /* keyboard: false — the map's own pane is not a keyboard stop (the page's
       controls all are), which also keeps the zoom buttons out of a nested
       focusable container for the accessibility check. */
    map = L.map(root.querySelector("[data-bus-map]"), { scrollWheelZoom: false, keyboard: false });
    /* The tiles are Esri's World Street Map service: a proper tile provider,
       no key, OpenStreetMap among its credited sources. CARTO's basemaps —
       the first choice — now answer keyless requests with an "API KEY
       REQUIRED" tile (checked 16 Nov 2026), which would ship a watermarked
       map; Esri's service answers with the map itself. */
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Esri, HERE, Garmin, and the GIS user community',
      maxZoom: 18,
    }).addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    busLayer = L.layerGroup().addTo(map);
    mapNote.hidden = true;
    return true;
  }
  async function drawRoute() {
    if (!await ensureMap()) return;
    const v = variant();
    const route = data.routes[state.route];
    routeLayer.clearLayers();
    /* The previous route's vehicle markers leave with its shape (P18-33):
       readBuses clears busLayer only on its success path, so without this a
       failed vehicle read left the old route's buses on the new route. */
    if (busLayer) busLayer.clearLayers();
    if (!v) return;
    const pts = (data.shapes?.[v.shape] || []).map(([la, lo]) => [la, lo]);
    if (pts.length) L.polyline(pts, { color: `#${route.color}`, weight: 5, opacity: 0.9 }).addTo(routeLayer);
    for (const si of v.stops) {
      const s = data.stops[si];
      if (!s) continue;
      const sel = si === state.stop;
      /* The stop's name reaches the tooltip as a text node, never as a string:
         Leaflet reads string content as markup, and a stop name comes from the
         feed, so markup in a name would be drawn as markup (Q-1398). */
      L.circleMarker([s.lat, s.lon], { radius: sel ? 8 : 5, color: `#${route.color}`, weight: 3, fillColor: sel ? `#${route.color}` : "#FFFFFF", fillOpacity: 1 })
        .addTo(routeLayer).bindTooltip(document.createTextNode(s.name));
    }
    if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.05));
    loadBuses();
  }
  /* One vehicle read in flight per route: a read still travelling for one
     route never stands in for another route's read, so a route change
     starts its own read instead of waiting for a later poll. */
  const busesInFlight = new Map();
  function loadBuses() {
    if (!map) return Promise.resolve("buses-no-map");
    const routeName = data.routes[state.route].name;
    if (!busesInFlight.has(routeName)) {
      busesInFlight.set(routeName, readBuses().finally(() => { busesInFlight.delete(routeName); }));
    }
    return busesInFlight.get(routeName);
  }
  async function readBuses() {
    /* The map note says which empty map this is: no buses reporting on the
       route, or the Vehicle Positions feed could not be read (WF89-49). */
    const noteBuses = (text) => { mapNote.textContent = text; mapNote.hidden = false; };
    /* The route this read is for, named before the wait: if the visitor has moved
       to another route while it travelled, its markers and its note are not applied
       over the new route's map (Q-1396). */
    const routeName = data.routes[state.route].name;
    const superseded = () => data.routes[state.route].name !== routeName;
    /* The vehicle read runs under the shared deadline: loadBuses holds one read in
       flight and the refresh rhythm waits on it, so a hung read without a limit
       would stall every later refresh, departures included (Q-1397). */
    const limit = deadline();
    try {
      const res = await fetch(`/api/transit/vehicles?route=${encodeURIComponent(routeName)}`, { headers: { accept: "application/json" }, signal: limit.signal });
      if (superseded()) return "buses-superseded";
      /* A failed read clears the markers with the note: vehicles from an
         earlier read left standing under "could not be read" would read as
         current positions the feed no longer stands behind. */
      if (!res.ok) { busLayer.clearLayers(); noteBuses(t("explore.bus.busesUnavailable")); return "buses-down"; }
      const body = await res.json();
      if (superseded()) return "buses-superseded";
      if (!body.live) { busLayer.clearLayers(); noteBuses(t("explore.bus.busesUnavailable")); return "buses-down"; }
      busLayer.clearLayers();
      if (!(body.vehicles || []).length) { noteBuses(t("explore.bus.noBusesMap")); return fingerprint(body); }
      mapNote.hidden = true;
      for (const veh of body.vehicles || []) {
        /* A bus dot is a sighting, not a control: interactive: false keeps it
           out of the pointer's way, and keyboard: false keeps Leaflet from
           stamping tabindex and role="button" on it (the marker's own keyboard
           option does that, not the map's), so it stays off the accessibility
           tree's list of unnamed buttons. The departures carry the same news
           in words. */
        L.marker([veh.lat, veh.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: "bus-vehwrap", html: '<span class="bus-veh"></span>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(busLayer);
      }
      return fingerprint(body);
    } catch { if (!superseded()) { busLayer.clearLayers(); mapNote.textContent = t("explore.bus.busesUnavailable"); mapNote.hidden = false; } return "buses-down"; }
    finally { limit.clear(); }
  }

  /* — from your address — */
  const form = root.querySelector("[data-bus-form]");
  const rowsBox = root.querySelector("[data-bus-addresses]");
  const addBtn = root.querySelector("[data-bus-add]");
  const addrStatus = root.querySelector("[data-bus-addr-status]");
  const addrLive = root.querySelector("[data-bus-addr-live]");
  const addrResults = root.querySelector("[data-bus-address-results]");
  const MAX = 5;
  const rows = () => [...rowsBox.querySelectorAll("[data-bus-row]")];
  /* The renderer pairs each field with its label by id ("<block>-addr-<n>"); the stem is
     read off the first drawn row, and renumber() re-stamps every row, so a row the visitor
     adds is labelled like a drawn one (audit PUB-01, 30 November 2026). */
  const addrStem = (rows()[0]?.querySelector("[data-bus-address]")?.id || "").replace(/-\d+$/, "");
  function renumber() {
    rows().forEach((row, i) => {
      const input = row.querySelector("[data-bus-address]");
      input.id = `${addrStem}-${i + 1}`;
      const label = row.querySelector("label");
      label.htmlFor = input.id;
      label.textContent = t("explore.bus.address", { n: i + 1 });
      row.querySelector("[data-bus-remove]").setAttribute("aria-label", t("explore.bus.remove", { n: i + 1 }));
    });
    addBtn.hidden = rows().length >= MAX;
  }
  function wireRow(row) {
    row.querySelector("[data-bus-remove]").addEventListener("click", () => {
      /* The pressed button leaves the page with its row; with no new home the keyboard
         falls back to <body> and the next Tab starts again from the top (audit PUB-02,
         30 November 2026). It goes to the row that takes this one's place, to the last
         row when this one was last, or to Add another address when no rows are left. */
      const at = rows().indexOf(row);
      row.remove();
      renumber();
      const rest = rows();
      const neighbour = rest[Math.min(at, rest.length - 1)];
      (neighbour ? neighbour.querySelector("[data-bus-remove]") : addBtn).focus();
    });
  }
  rows().forEach(wireRow);
  /* A row to clone from, kept from the drawn rows: after the last row is removed
     there is nothing standing to clone, and Add must still work (Q-1397). */
  const rowTemplate = rows()[0]?.cloneNode(true) || null;
  addBtn.addEventListener("click", () => {
    if (rows().length >= MAX) return;
    const first = rows()[0] || rowTemplate;
    if (!first) return;
    const row = first.cloneNode(true);
    const input = row.querySelector("[data-bus-address]");
    input.value = "";
    rowsBox.append(row);
    wireRow(row);
    renumber();
    row.querySelector("[data-bus-address]").focus();
  });
  const haversineM = (la1, lo1, la2, lo2) => {
    const R = 6_371_000, rad = Math.PI / 180;
    const dla = (la2 - la1) * rad, dlo = (lo2 - lo1) * rad;
    const a = Math.sin(dla / 2) ** 2 + Math.cos(la1 * rad) * Math.cos(la2 * rad) * Math.sin(dlo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  };
  /* Each lookup runs under the shared deadline, like the departures read: the
     submissions work through the addresses one at a time, so one stalled lookup
     without a limit would hold every address after it (Q-1397). */
  async function geocode(q) {
    const limit = deadline();
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { headers: { accept: "application/json" }, signal: limit.signal });
      if (!res.ok) throw new Error("geocode");
      const body = await res.json();
      return body.results || { ok: false };
    } finally { limit.clear(); }
  }
  /* The wait's skeleton: the answer's own shapes, drawn in bars — one card per address
     typed, its heading a bar, and three departure rows in the row's own layout (a block
     in the badge's shape, a bar for the direction, bars for the time and what follows
     it). It is built only when the wait passes 300ms (a fast answer never flashes it),
     stands in the results box, and the answer's own rendering replaces it. aria-hidden:
     the status line above already says, in words, that the lookup is running; the
     region carries aria-busy. */
  const bar = (w) => { const b = el("span", "skel-bar"); b.style.width = w; return b; };
  function skeletonCard() {
    const card = el("div", "bus-panel bus-addrcard bus-skel-card");
    card.setAttribute("aria-hidden", "true");
    const head = el("h3");
    head.append(bar("45%"));
    card.append(head);
    for (let r = 0; r < 3; r++) {
      const row = el("div", "bus-row");
      row.append(el("span", "skel-badge"));
      const dir = el("span", "bus-dir");
      dir.append(bar("70%"));
      row.append(dir);
      const eta = el("span", "bus-eta");
      const big = el("span", "bus-big");
      big.append(bar("85%"));
      eta.append(big);
      const more = el("span", "bus-more");
      more.append(bar("60%"));
      eta.append(more);
      row.append(eta);
      card.append(row);
    }
    return card;
  }
  /* The skeleton state belongs to the submission that armed it (Q-1397): two
     submissions in flight at once — a second press while the first still works —
     must not clear each other's timer or mistake each other's cards for their own. */
  function armSkeleton(run, inputs, token) {
    run.timer = setTimeout(() => {
      /* A superseded submission draws nothing: its timer can fire after a
         newer submission has already finished, and its cards would stand
         over the newer answer. */
      if (!submitSeq.isCurrent(token)) return;
      run.timer = null; run.shown = true;
      /* The cards this run drew are recorded on the run itself (P18-53):
         cleanup removes only its own, never a newer submission's. */
      run.cards = inputs.map(() => { const card = skeletonCard(); addrResults.append(card); return card; });
      addrResults.setAttribute("aria-busy", "true");
    }, 300);
  }
  function endLoad(run) {
    if (run.timer) { clearTimeout(run.timer); run.timer = null; }
    if (run.shown) { (run.cards || []).forEach((n) => n.remove()); run.cards = []; }
    run.shown = false;
    if (!addrResults.querySelector(".bus-skel-card")) addrResults.removeAttribute("aria-busy");
  }
  const submitSeq = createLatestWins();
  /* The last address answer, held so the refresh rhythm and the countdown
     interval can re-render its cards like the panels' and the route view's
     (P18-1): without this the address cards were drawn once at submit and
     their countdowns stood frozen while every other list moved. */
  let addrState = null;
  function renderAddressResults() {
    if (!addrState) return;
    const { outcomes, near, body } = addrState;
    addrResults.replaceChildren();
    let placedAt = 0;
    outcomes.forEach((p) => {
      const card = el("div", "bus-panel bus-addrcard");
      card.append(el("h3", "", p.label));
      if (p.error) { card.append(el("p", "bus-none", p.error)); addrResults.append(card); return; }
      const list = near[placedAt++];
      if (!list.length) { card.append(el("p", "bus-none", t("explore.bus.noStop"))); addrResults.append(card); return; }
      if (!body) { card.append(el("p", "bus-none", t("explore.bus.addressTimesFailed"))); addrResults.append(card); return; }
      /* An expired timetable is its own answer (P18-35): the panels and the
         route view render the ended text for it; the address cards showed
         "none today" instead. */
      if (body.lapsed) { card.append(el("p", "bus-none", endedText(body))); addrResults.append(card); return; }
      let shown = 0;
      for (const { si, m } of list) {
        const s = data.stops[si];
        const groups = groupsFor(body, [s.id]);
        for (const g of groups) {
          if (shown >= 6) break;
          const row = depRow(g[0], g.slice(1, 3));
          const walk = el("span", "bus-walk", t("explore.bus.walkMin", { stop: s.name, n: Math.max(1, Math.round(m / WALK_PER_MIN)) }));
          row.querySelector(".bus-dir").append(walk);
          card.append(row);
          shown++;
        }
        if (shown >= 6) break;
      }
      if (!shown) card.append(el("p", "bus-none", t("explore.bus.noneToday")));
      addrResults.append(card);
    });
  }
  async function loadAddressDeps() {
    if (!addrState) return "addr-none";
    /* The state this refresh started for: a new submission replaces
       addrState while the read travels, and the completion then belongs to
       the replaced state — it writes nothing and renders nothing. */
    const mine = addrState;
    const allIds = [...new Set(mine.near.flatMap((list) => list.map((x) => data.stops[x.si].id)))];
    if (!allIds.length) return "addr-none";
    try {
      mine.body = await fetchDeps(allIds);
      if (addrState !== mine) return "addr-superseded";
      renderAddressResults();
      return fingerprint(mine.body);
    } catch {
      if (addrState !== mine) return "addr-superseded";
      /* The address rows are re-labelled like every other list's (Q-3301):
         without markStale they kept counting down stale predictions while
         the panels and the route view had already gone back to Scheduled. */
      if (mine.body) { markStale(mine.body); renderAddressResults(); return "addr-standing"; }
      return "addr-down";
    }
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    /* This submission's own number and loading state: a later submission
       supersedes this one, which then stops quietly instead of writing its
       outcomes into the newer one's results (Q-1397). */
    const mySeq = submitSeq.begin();
    const run = { timer: null, shown: false, cards: [] };
    const inputs = rows().map((r) => r.querySelector("[data-bus-address]")).filter((i) => i.value.trim());
    addrResults.replaceChildren();
    /* The held address answer is invalidated with the DOM (Q-3301): it was
       replaced only when the new answer landed, so until then the countdown
       and refresh rhythms re-rendered the previous address's results into
       the cleared box. */
    addrState = null;
    if (!inputs.length) { addrStatus.textContent = t("explore.bus.needAddress"); return; }
    armSkeleton(run, inputs, mySeq);
    /* Each address keeps its own outcome (WF89-50): one that cannot be
       placed gets its own error card, and the ones that placed still get
       their results. */
    const outcomes = [];
    for (let i = 0; i < inputs.length; i++) {
      const q = inputs[i].value.trim();
      addrStatus.textContent = inputs.length > 1 ? t("explore.bus.lookingCount", { n: i + 1, total: inputs.length }) : t("explore.bus.looking");
      let r;
      /* The supersession check runs on the failure path too (P18-34): the
         continue in a bare catch skipped it, so a superseded failed lookup
         still wrote its outcome and the submission proceeded. */
      try { r = await geocode(q); } catch { if (!submitSeq.isCurrent(mySeq)) { endLoad(run); return; } outcomes.push({ label: q, error: t("explore.bus.lookupFailed", { q }) }); continue; }
      if (!submitSeq.isCurrent(mySeq)) { endLoad(run); return; }
      if (!r.ok || typeof r.lat !== "number") { outcomes.push({ label: q, error: t("explore.bus.notFound", { q }) }); continue; }
      if (r.state && r.state !== "WI") { outcomes.push({ label: q, error: t("explore.bus.outsideArea", { q, place: r.label || q }) }); continue; }
      if (r.city && !/madison/i.test(r.city)) { outcomes.push({ label: q, error: t("explore.bus.elsewhere", { city: r.city }) }); continue; }
      if (r.lat < 42.9 || r.lat > 43.25 || r.lon < -89.75 || r.lon > -89.15) { outcomes.push({ label: q, error: t("explore.bus.outsideArea", { q, place: r.label || q }) }); continue; }
      outcomes.push({ label: r.label || q, lat: r.lat, lon: r.lon });
    }
    const placed = outcomes.filter((o) => !o.error);
    /* The stops within a short walk of each address, from the page's own
     * timetable data; their departures come from the one live answer. */
    const near = placed.map((p) => {
      const list = [];
      (data.stops || []).forEach((s, si) => {
        const m = haversineM(p.lat, p.lon, s.lat, s.lon);
        if (m <= WALK_M) list.push({ si, m });
      });
      return list.sort((a, b) => a.m - b.m).slice(0, 6);
    });
    const allIds = [...new Set(near.flatMap((list) => list.map((x) => data.stops[x.si].id)))];
    addrStatus.textContent = t("explore.bus.working");
    let body = null;
    try { body = await fetchDeps(allIds); } catch { body = null; }
    if (!submitSeq.isCurrent(mySeq)) { endLoad(run); return; }
    addrStatus.textContent = "";
    endLoad(run);
    /* Stops were found but their times could not be loaded: that is a
       failed read, not a fact about the address (WF89-4) — the held state
       carries body null and the renderer says so. */
    addrState = { outcomes, near, body };
    renderAddressResults();
    /* The completion announcement (screen-reader audit HIGH-1, Q-1509): the visible
       status line above is cleared, as it always was, so nothing on screen changes;
       the sr-only live line beside it says the results have arrived, and how many of
       the addresses were placed, the way the site's other dynamic surfaces announce
       their results. It is set after the cards stand, so a reader who moves to the
       results finds them there. */
    if (addrLive) {
      const failed = outcomes.filter((o) => o.error).length;
      const placedCount = outcomes.length - failed;
      addrLive.textContent = !placedCount
        ? (outcomes.length === 1 ? t("explore.bus.doneNoneOne") : t("explore.bus.doneNone", { total: outcomes.length }))
        : failed
          ? t("explore.bus.doneSome", { placed: placedCount, total: outcomes.length })
          : (outcomes.length === 1 ? t("explore.bus.doneOne") : t("explore.bus.doneAll", { n: outcomes.length }));
    }
    addrResults.scrollIntoView({ block: "nearest" });
  });

  /* — start, and keep the times honest — */
  if (state.stop == null) { const v = variant(); if (v) state.stop = defaultStop(v); }
  strip.querySelectorAll("[data-bus-stop]").forEach((btn) => btn.addEventListener("click", () => selectStop(Number(btn.getAttribute("data-bus-stop")))));
  renderFrom();
  /* The asking rhythm is the shared one (idle-poll.js): thirty seconds while the
     answer moves, backing off while it stands, paused the moment the tab hides,
     and stopped outright after two untouched minutes — this page asked three
     answers every thirty seconds for as long as it stood visible, 8,640 function
     calls a day from one left-open tab. The first touch, key, wheel or return to
     the tab asks at once. The countdown interval below is local and stays. */
  const refreshAll = async () => (await Promise.all([loadPanels(), loadRouteDeps(), loadBuses(), loadAddressDeps()])).join("\n");
  const initial = refreshAll();
  drawRoute();
  createIdlePoll({ baseMs: REFRESH_MS, poll: refreshAll, initialAnswer: initial });
  /* Countdowns are recomputed from the held answers between fetches, so a
     displayed "5 min" does not stand for the whole refresh window (WF89-48). */
  setInterval(() => {
    if (document.hidden) return;
    if (panelBody && !panelBody.lapsed) renderPanels();
    if (routeBody && !routeBody.lapsed) renderRouteRows();
    if (addrState && addrState.body && !addrState.body.lapsed) renderAddressResults();
  }, 15_000);
}
