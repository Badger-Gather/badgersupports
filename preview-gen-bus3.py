#!/usr/bin/env python3
"""Bus explorer preview v3 — preview 2 plus campus buildings as reference
points on the Route 80 line diagram. Building footprints are the real UW
campus-map polygons (the OSM-derived footprints file Connect's campus map
builder uses, docs/sources/campus-map/footprints-20260801.json + extra),
projected with the SAME projection as the route line. Ground stays plain:
no tiles, no streets, no other routes.
Run inside the design worktree on the Mac. Writes dist/preview/bus3.html."""
import json, math, os, re

ROOT = os.getcwd()
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(DIST, "preview")
os.makedirs(OUT, exist_ok=True)

frame = open(os.path.join(DIST, "explore/index.html")).read()
head = frame.split('<main id="main" tabindex="-1">')[0]
tail = frame.split('</main>')[1]

BANNER = ('<section class="band" style="background:var(--paper-deep)"><div class="wrap">'
          '<p style="margin:0;padding:.45rem 0;font-size:.85rem"><strong>Redesign preview 3</strong> — '
          'built with the site\u2019s real design for Nicholas\u2019s approval. Not published.</p></div></section>')

data = json.load(open("/tmp/bus2_data.json"))
FREE = {"80", "81", "82", "84"}
TRACKER = "https://metromap.cityofmadison.com/bustime/wireless/html/home.jsp"
OUT_IC = ('<svg class="ic go-ic" data-i="out" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
          '<path d="M13.5 4.5h6v6"/><path d="m19.5 4.5-8 8"/>'
          '<path d="M17.5 14v4.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1H10"/></svg>')

CSS = """<style>
.pv-quiet{color:var(--muted);font-size:.92rem}
.pv-badge{display:inline-block;flex:none;min-width:2rem;text-align:center;border-radius:8px;color:#fff;font-weight:800;
 padding:.14rem .45rem;font-size:.95rem}
.pv-panel{background:var(--paper);border:2px solid var(--line);border-radius:20px;padding:1.1rem 1.2rem}
.pv-panel h3{margin-top:0}
.pv-sub{margin:1.6rem 0 .6rem}
.b2-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.2rem}
@media (max-width:1000px){.b2-grid3{grid-template-columns:1fr}}
.b2-grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1.2rem}
@media (max-width:760px){.b2-grid2{grid-template-columns:minmax(0,1fr)}}
.b2-row{display:flex;align-items:center;gap:.7rem;padding:.5rem 0;border-bottom:1px solid var(--line)}
.b2-row:last-of-type{border-bottom:none}
.b2-dir{font-weight:600;line-height:1.25;min-width:0}
.b2-eta{margin-left:auto;text-align:right;white-space:nowrap;flex:none}
.b2-eta .big{font-size:1.5rem;font-weight:800}
.b2-eta .b2-more{display:block;color:var(--muted);font-size:.88rem;font-weight:600}
.b2-free{display:inline-block;border:2px solid var(--ink);border-radius:999px;padding:.02rem .5rem;
 font-size:.75rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;vertical-align:.18em}
.b2-live{margin:.7rem 0 0;font-size:.92rem}
.b2-live a{font-weight:600}
.b2-routehead{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}
.b2-badge-lg{display:inline-block;flex:none;min-width:3.4rem;text-align:center;border-radius:12px;color:#fff;
 font-weight:800;padding:.3rem .6rem;font-size:1.6rem}
.b2-next{margin-left:auto;text-align:right}
.b2-next .big{font-size:2.1rem;font-weight:800;line-height:1}
.b2-next .b2-more{color:var(--muted);font-weight:600}
.b2-routegrid{display:grid;grid-template-columns:minmax(240px,340px) 1fr;gap:1.6rem;margin-top:1.1rem}
@media (max-width:760px){.b2-routegrid{grid-template-columns:1fr}}
.b2-strip{list-style:none;margin:0;padding:0;position:relative}
.b2-strip::before{content:"";position:absolute;left:7px;top:10px;bottom:10px;width:5px;border-radius:3px;background:#2272B5}
.b2-strip li{position:relative;padding:.16rem 0 .16rem 1.7rem;font-size:.95rem}
.b2-strip li::before{content:"";position:absolute;left:2px;top:.52em;width:9px;height:9px;border-radius:50%;
 background:var(--paper);border:3.5px solid #2272B5}
.b2-strip li.key{font-weight:800}
.b2-strip li.key::before{background:#2272B5}
.b2-diagram{background:var(--paper-deep);border-radius:16px;padding:.6rem}
.b2-form{display:flex;flex-wrap:wrap;gap:.7rem;margin:.4rem 0 1.1rem}
.b2-form input{flex:1 1 220px;font:inherit;padding:.6rem .9rem;border:2px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink)}
.b2-form button{font:inherit;font-weight:700;padding:.6rem 1.2rem;border-radius:999px;border:2px solid var(--red);
 background:var(--red);color:#fff;cursor:pointer}
</style>"""

def badge(route, color):
    return f'<span class="pv-badge" style="background:{color}">{route}</span>'

def board_row(r):
    free = ' <span class="b2-free">Free</span>' if r["route"] in FREE else ""
    times = r["times"]
    more = " · ".join(times[1:]) if len(times) > 1 else ""
    more_html = f'<span class="b2-more">then {more}</span>' if more else ""
    return (f'<div class="b2-row">{badge(r["route"], r["color"])}'
            f'<span class="b2-dir">To {r["to"]}{free}</span>'
            f'<span class="b2-eta"><span class="big">{times[0]}</span>{more_html}</span></div>')

def board_panel(name, rows, cap=7):
    body = "".join(board_row(r) for r in rows[:cap])
    return (f'<div class="pv-panel"><h3>{name}</h3>{body}'
            f'<p class="b2-live"><a href="{TRACKER}">Live times at Metro Bus Tracker</a> {OUT_IC}</p></div>')

board = data["board"]
panels = (board_panel("East Campus Mall", board["East Campus Mall"])
          + board_panel("Langdon &amp; N Park", board["Langdon & N Park"])
          + board_panel("Observatory &amp; Walnut · UW Hospital", board["Observatory & Walnut · UW Hospital"]))

# ---------------- route 80 diagram (simplified true shape, no tiles)
simp = data["shape80_simpl"]
strip = data["strip80"]
LAT0 = 43.0766
def to_m(la, lo):
    return (lo * 111320 * math.cos(math.radians(LAT0)), la * 110540)
pts_m = [to_m(la, lo) for la, lo in simp]
xs = [p[0] for p in pts_m]; ys = [p[1] for p in pts_m]
minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
VW, VH, PAD = 560, 400, 26
sc = min((VW - 2 * PAD) / (maxx - minx), (VH - 2 * PAD) / (maxy - miny))
def proj(la, lo):
    x, y = to_m(la, lo)
    return (PAD + (x - minx) * sc, VH - PAD - (y - miny) * sc)
path = "M " + " L ".join(f"{proj(la, lo)[0]:.0f} {proj(la, lo)[1]:.0f}" for la, lo in simp)
KEY = {
    "Langdon at N Park": "Langdon & N Park",
    "Observatory at Walnut": "UW Hospital",
    "Marsh at Lot 60": "Eagle Heights",
    "N Charter at University": "N Charter & University",
}
dots = ""
# label placement per stop: (dx, dy, anchor) — Langdon & N Park now sits BELOW
# the line: Memorial Union's footprint + label hold the ground above it.
PLACE = {
    "Langdon at N Park": (0, 23, "middle"),
    "Observatory at Walnut": (-11, 4, "end"),
    "Marsh at Lot 60": (13, 20, "middle"),
    "N Charter at University": (11, 4, "start"),
}
for s in strip:
    if s["name"] in KEY:
        x, y = proj(s["lat"], s["lon"])
        dx, dy, anch = PLACE[s["name"]]
        dots += (f'<circle cx="{x:.0f}" cy="{y:.0f}" r="6" fill="#fff" stroke="#2272B5" stroke-width="4"/>'
                 f'<text x="{x + dx:.0f}" y="{y + dy:.0f}" text-anchor="{anch}" font-family="Montserrat,sans-serif" '
                 f'font-weight="800" font-size="13" fill="#393737">{KEY[s["name"]]}</text>')
def street_label(la, lo, text, anchor="middle"):
    x, y = proj(la, lo)
    return (f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}" font-family="Montserrat,sans-serif" '
            f'font-weight="600" font-size="11.5" fill="#8a8378">{text}</text>')
labels = (street_label(43.0772, -89.4211, "Observatory Dr")
          + street_label(43.0803, -89.4115, "Linden Dr")
          + street_label(43.0716, -89.4075, "W Dayton St")
          + street_label(43.0748, -89.3958, "Lake St", "start"))

# ---------------- campus buildings as reference points (preview 3)
# Real footprints: the OSM-derived polygons Connect's campus-map builder
# uses (points/names cross-checked against maps.wisc.edu's buildings API).
FP_DIR = ("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/"
          "BSS Intranet Transfer v23/docs/sources/campus-map")
_fp = json.load(open(os.path.join(FP_DIR, "footprints-20260801.json")))["buildings"]
_fpe = json.load(open(os.path.join(FP_DIR, "footprints-extra-20261006.json")))
_fp += _fpe["buildings"] if isinstance(_fpe, dict) else _fpe
by_name = {}
for _b in _fp:
    if _b.get("name") and _b["name"] not in by_name:
        by_name[_b["name"]] = _b

# Labelled landmarks: source name -> (short label, placement mode).
# One or two per stretch of the route; everything else is drawn unlabelled.
LABELLED = {
    "Memorial Union": ("Memorial Union", "above"),
    "Bascom Hall": ("Bascom Hall", "below"),
    "Van Hise Hall": ("Van Hise Hall", "left"),
    "Steenbock Memorial Library": ("Steenbock Library", "above"),
    "Dejope Residence Hall": ("Dejope Hall", "above"),
    "Bakke Recreation & Wellbeing Center": ("Bakke Rec Center", "below"),
    "Engineering Hall": ("Engineering Hall", "above"),
    "Union South": ("Union South", "below"),
    "Grainger Hall": ("Grainger Hall", "below"),
}
# Hand-placed labels where the mode would land on the route line or on
# another label (positions verified against the rendered diagram):
# Bakke's footprint is sandwiched between the Observatory line and its own
# label band; Steenbock sits in the narrow Observatory/Linden gap.
OVERRIDES = {
    "Bakke Recreation & Wellbeing Center": (172, 272, "middle"),
    "Steenbock Memorial Library": (289, 246, "middle"),
}
# Drawn, unlabelled: the corridor's other substantial buildings, quietly.
QUIET = [
    "Helen C. White Hall", "Science Hall", "Wisconsin Historical Society",
    "Memorial Library", "Ingraham Hall", "Sterling Hall", "Chamberlin Hall",
    "Van Vleck Hall", "Law Building", "Mosse Humanities Building",
    "Vilas Communication Hall", "University Square", "Chemistry Building",
    "Computer Sceinces Building", "Morgridge Hall",
    "Wisconsin Institute for Discovery", "Medical Sciences Center",
    "Babcock Hall", "Microbial Sciences Building", "Stock Pavilion",
    "Veterinary Medicine North", "Veterinary Medicine South",
    "Rennebohm Hall", "Signe Skott Cooper Hall", "Sellery Residence Hall",
    "Witte Residence Hall", "Nicholas Recreation Center",
    "Chazen Museum of Art", "Pyle Center", "Armory and Gymnasium",
    "William H. Sewell Social Sciences Building", "Nancy Nicholas Hall",
    "Animal Science Building", "Agricultural Engineering Laboratory",
    "DeLuca Biochemistry Laboratories", "Genetics-Biotechnology Center Building",
    "Education Building", "Birge Hall", "Hamel Music Center",
    "Conrad A. Elvehjem Building", "Gordon Dining and Event Center",
    "Ogg Residence Hall", "Waters Residence Hall", "Agricultural Hall",
    "Nutritional Sciences", "Russell Laboratories", "Livestock Laboratory",
    "Meat Science and Animal Biologics Discovery",
    "Mechanical Engineering Building", "Weeks Hall for Geological Sciences",
    "Educational Sciences", "Levy Hall", "Fluno Center",
]
def ring_pts(b):
    return [proj(la, lo) for la, lo in b["ring"]]
def ring_path(b):
    pts = ring_pts(b)
    return "M " + " L ".join(f"{x:.0f} {y:.0f}" for x, y in pts) + " Z"
missing = [n for n in list(LABELLED) + QUIET if n not in by_name]
if missing:
    print("WARNING — names not found in footprints:", missing)
quiet_svg = "".join(
    f'<path d="{ring_path(by_name[n])}" fill="#e7e1d2" stroke="#cdc5ae" stroke-width="0.75"/>'
    for n in QUIET if n in by_name)
labelled_svg = "".join(
    f'<path d="{ring_path(by_name[n])}" fill="#ddd3ba" stroke="#bcb294" stroke-width="1"/>'
    for n in LABELLED if n in by_name)
def building_label(name):
    short, mode = LABELLED[name]
    if name in OVERRIDES:
        x, y, anch = OVERRIDES[name]
        return (f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anch}" font-family="Montserrat,sans-serif" '
                f'font-weight="700" font-size="11" fill="#5f594d">{short}</text>')
    pts = ring_pts(by_name[name])
    bxs = [p[0] for p in pts]; bys = [p[1] for p in pts]
    cx = (min(bxs) + max(bxs)) / 2; cy = (min(bys) + max(bys)) / 2
    if mode == "above":
        x, y, anch = cx, min(bys) - 5, "middle"
    elif mode == "below":
        x, y, anch = cx, max(bys) + 12, "middle"
    elif mode == "left":
        x, y, anch = min(bxs) - 5, cy + 4, "end"
    else:
        x, y, anch = max(bxs) + 5, cy + 4, "start"
    return (f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anch}" font-family="Montserrat,sans-serif" '
            f'font-weight="700" font-size="11" fill="#5f594d">{short}</text>')
building_labels = "".join(building_label(n) for n in LABELLED if n in by_name)
buildings = f'<g>{quiet_svg}{labelled_svg}</g>'

diagram = (f'<div class="b2-diagram"><svg viewBox="0 0 {VW} {VH}" width="100%" role="img" '
           f'aria-label="Route 80 drawn from Metro\u2019s published shape, simplified, with campus buildings as reference points">'
           f'{buildings}'
           f'<path d="{path}" fill="none" stroke="#2272B5" stroke-width="7" stroke-linejoin="round" '
           f'stroke-linecap="round"/>{labels}{building_labels}{dots}</svg></div>'
           '<p class="pv-quiet" style="margin:.4rem 0 0">The 80\u2019s true route, from Metro\u2019s published shape, '
           'simplified. Building outlines from the UW campus map.</p>')

KEYSTOPS = {"Langdon at N Park", "Observatory at Walnut", "Marsh at Lot 60"}
strip_html = ""
for s in strip:
    cls = ' class="key"' if s["name"] in KEYSTOPS else ""
    strip_html += f'<li{cls}>{s["name"]}</li>'
dep80 = data["dep80_langdon"][0]
route_panel = (
    '<div class="pv-panel" id="b2-route80">'
    '<div class="b2-routehead">'
    '<span class="b2-badge-lg" style="background:#2272B5">80</span>'
    '<div><h3 style="margin:0">Free Campus Bus</h3>'
    '<p style="margin:.15rem 0 0">To Memorial Union via Eagle Heights</p></div>'
    '<span class="b2-free">Free</span>'
    f'<div class="b2-next"><span class="big">{dep80["times"][0]}</span>'
    f'<span class="b2-more"> then {" · ".join(dep80["times"][1:])}</span>'
    '<span class="b2-more" style="display:block">from Langdon &amp; N Park · Scheduled</span></div>'
    '</div>'
    f'<div class="b2-routegrid"><ol class="b2-strip">{strip_html}</ol><div>{diagram}</div></div>'
    f'<p class="b2-live"><a href="{TRACKER}">Live times at Metro Bus Tracker</a> {OUT_IC}</p>'
    '</div>')

# ---------------- address comparison (times computed per stop from the feed)
def addr_row(route, color, to, stop, walk, times, free=False):
    f = ' <span class="b2-free">Free</span>' if free else ""
    more = " · ".join(times[1:]) if len(times) > 1 else ""
    more_html = f'<span class="b2-more">then {more}</span>' if more else ""
    return (f'<div class="b2-row">{badge(route, color)}'
            f'<span class="b2-dir">To {to}{f}<br><span class="pv-quiet">{stop} · {walk}</span></span>'
            f'<span class="b2-eta"><span class="big">{times[0]}</span>{more_html}</span></div>')

card_state = ('<div class="pv-panel"><h3>700 State Street</h3>'
    + addr_row("A", "#EE3325", "Junction", "State Street", "2 min walk", ["7:32 AM", "7:47 AM", "8:02 AM"])
    + addr_row("D", "#333366", "Junction", "W Gorham at State", "2 min walk", ["7:45 AM", "8:15 AM", "8:45 AM"])
    + addr_row("C", "#333366", "UW Hospital", "N Broom at W Gorham", "1 min walk", ["7:31 AM", "7:43 AM", "7:55 AM"])
    + addr_row("80", "#2272B5", "Memorial Union via Eagle Heights", "N Lake at Langdon", "6 min walk", ["7:37 AM", "7:44 AM", "7:51 AM"], free=True)
    + '</div>')
card_lucky = ('<div class="pv-panel"><h3>777 University Avenue · Lucky</h3>'
    + addr_row("80", "#2272B5", "Memorial Union via Eagle Heights", "N Lake at University", "1 min walk", ["7:36 AM", "7:43 AM", "7:50 AM"], free=True)
    + addr_row("A", "#EE3325", "Junction", "East Campus", "2 min walk", ["7:36 AM", "7:51 AM", "8:06 AM"])
    + addr_row("B", "#80BC00", "Fitchburg/Caddis", "East Campus", "1 min walk", ["7:43 AM", "7:58 AM", "8:14 AM"])
    + addr_row("F", "#333366", "Junction via Middleton", "East Campus", "2 min walk", ["7:58 AM", "8:28 AM", "8:58 AM"])
    + '</div>')

def pagehead(title, lead, pid):
    return (f'<section class="pagehead band" aria-labelledby="{pid}-h"><div class="wrap">'
            f'<div class="pagehead-words"><h1 id="{pid}-h">{title}</h1><p class="lead">{lead}</p></div></div></section>')

bus = (CSS + pagehead("Bus Routes", "Next buses from the stops that matter — and the bus from your address.", "pv-bus2")
    + '<section class="band"><div class="wrap">'
    + '<h2 class="pv-sub" style="margin-top:.4rem">Next Buses</h2>'
    + f'<p class="pv-quiet">Monday morning · Scheduled times from Metro\u2019s published timetable · '
      f'Live times: <a href="{TRACKER}">Metro Bus Tracker</a> · <a href="https://transitapp.com">Transit app</a></p>'
    + f'<div class="b2-grid3">{panels}</div>'
    + '<h2 class="pv-sub">One Route at a Time</h2>'
    + route_panel
    + '<h2 class="pv-sub">From Your Address</h2>'
    + '<form class="b2-form"><input type="text" placeholder="First address" aria-label="First address">'
      '<input type="text" placeholder="Second address" aria-label="Second address">'
      '<button type="button">Show My Buses</button></form>'
    + f'<div class="b2-grid2">{card_state}{card_lucky}</div>'
    + '<p class="pv-quiet" style="margin-top:1rem">Addresses are looked up to place them, and not kept. '
      'Door-to-door directions: <a href="https://transitapp.com">Transit app</a> · '
      '<a href="https://www.google.com/maps">Google Maps</a>.</p>'
    + '<p class="pv-quiet">Bus routes and times: data provided under license granted by City of Madison, WI, '
      'Metro Transit (feed S072, 16 Aug\u20135 Dec 2026).</p>'
    + '</div></section>')

h = re.sub(r"<title>.*?</title>", "<title>Bus Routes (preview 3) — Badger Supports</title>", head, count=1)
html = h + '<main id="main" tabindex="-1">' + BANNER + bus + '</main>' + tail
open(os.path.join(OUT, "bus3.html"), "w").write(html)
print("wrote bus3.html", len(html))
