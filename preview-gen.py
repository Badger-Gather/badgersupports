#!/usr/bin/env python3
"""Explore redesign previews: real site frame + real component markup, redesigned mains.
Run inside the design worktree on the Mac. Writes dist/preview/*.html."""
import json, math, re, sys, os

ROOT = os.getcwd()
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(DIST, "preview")
os.makedirs(OUT, exist_ok=True)

frame = open(os.path.join(DIST, "explore/index.html")).read()
head = frame.split('<main id="main" tabindex="-1">')[0]
tail = frame.split('</main>')[1]

BANNER = ('<section class="band" style="background:var(--paper-deep)"><div class="wrap">'
          '<p style="margin:0;padding:.45rem 0;font-size:.85rem"><strong>Redesign preview</strong> — '
          'built with the site\u2019s real design for Nicholas\u2019s approval. Not published.</p></div></section>')

def page(title, main_html, fname):
    h = re.sub(r"<title>.*?</title>", f"<title>{title} (preview) — Badger Supports</title>", head, count=1)
    html = h + '<main id="main" tabindex="-1">' + BANNER + main_html + '</main>' + tail
    open(os.path.join(OUT, fname), "w").write(html)
    print("wrote", fname, len(html))

def pagehead(title, lead, pid):
    lead_html = f'<p class="lead">{lead}</p>' if lead else ""
    return (f'<section class="pagehead band" aria-labelledby="{pid}-h"><div class="wrap">'
            f'<div class="pagehead-words"><h1 id="{pid}-h">{title}</h1>{lead_html}</div></div></section>')

ARROW = ('<svg class="ic go-ic" data-i="arrow" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
         '<path d="M4.5 12h14"/><path d="m13 6 6 6-6 6"/></svg>')
OUT_IC = ('<svg class="ic go-ic" data-i="out" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
          '<path d="M13.5 4.5h6v6"/><path d="m19.5 4.5-8 8"/><path d="M17.5 14v4.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1H10"/></svg>')
ICONS = {
 "calendar": '<rect x="4" y="5.5" width="16" height="14.5" rx="1.5"/><path d="M4 10.5h16"/><path d="M8.5 3.5v4M15.5 3.5v4"/>',
 "pin": '<path d="M12 21.5s-7-6-7-11.5a7 7 0 0 1 14 0c0 5.5-7 11.5-7 11.5Z"/><circle cx="12" cy="10" r="2.4"/>',
 "star": '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
 "question": '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.3 2.4c-.6.3-.9.8-.9 1.4v.5"/><path d="M12 16.9v.1"/>',
 "book": '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5Z"/><path d="M5 19.5V4.5"/><path d="M19 18H6.5"/>',
}
def card(cid, icon, title, line, label, href):
    return (f'<li class="card" id="{cid}"><div class="card-mark"><svg class="ic" data-i="{icon}" viewBox="0 0 24 24" '
            f'aria-hidden="true" focusable="false">{ICONS[icon]}</svg></div><div class="card-words"><h3>{title}</h3>'
            f'<p class="card-line">{line}</p><a href="{href}" class="go"><span class="go-label">{label}</span>{ARROW}</a></div></li>')

PV_CSS = """<style>
.pv-chips{display:flex;flex-wrap:wrap;gap:.5rem;margin:.4rem 0 1.1rem}
.pv-chip{border:2px solid var(--line);background:var(--paper);color:var(--ink);border-radius:999px;
 padding:.42rem .95rem;font:inherit;font-weight:600;cursor:pointer}
.pv-chip[aria-pressed="true"]{background:var(--red);border-color:var(--red);color:#fff}
.pv-sub{margin:1.6rem 0 .6rem}
.pv-quiet{color:var(--muted);font-size:.92rem}
.pv-grid2{display:grid;grid-template-columns:1fr 1fr;gap:1.2rem}
@media (max-width:760px){.pv-grid2{grid-template-columns:1fr}}
.pv-panel{background:var(--paper);border:2px solid var(--line);border-radius:20px;padding:1.1rem 1.2rem}
.pv-panel h3{margin-top:0}
.pv-next{width:100%;border-collapse:collapse}
.pv-next td,.pv-next th{padding:.34rem .2rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.pv-next tr:last-child td{border-bottom:none}
.pv-badge{display:inline-block;min-width:2rem;text-align:center;border-radius:8px;color:#fff;font-weight:800;
 padding:.14rem .45rem;font-size:.95rem}
.pv-mapwrap{position:relative;height:560px;border-radius:20px;overflow:hidden;border:2px solid var(--line);background:#e8e4da}
.pv-maplayer{position:absolute;left:0;top:0;transform-origin:0 0}
.pv-maplayer img{position:absolute;display:block}
.pv-maplayer svg{position:absolute;left:0;top:0}
.pv-mapfoot{display:flex;flex-wrap:wrap;gap:.45rem;margin-top:.7rem;align-items:center}
.pv-qopts{display:grid;grid-template-columns:1fr 1fr;gap:.7rem;margin-top:.8rem}
@media (max-width:760px){.pv-qopts{grid-template-columns:1fr}}
.pv-qopt{display:flex;align-items:center;gap:.6rem;background:var(--paper);border:2px solid var(--line);
 border-radius:16px;padding:.85rem 1rem;font-weight:600;color:var(--ink);text-decoration:none}
.pv-qopt:hover{border-color:var(--red)}
.pv-topicgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:1rem}
.pv-topic{background:var(--paper);border:2px solid var(--line);border-radius:20px;padding:1rem 1.1rem}
.pv-topic h3{margin:.1rem 0 .3rem}
.pv-topic p{margin:0;color:var(--muted)}
</style>"""

# ---------------------------------------------------------------- HUB
hub_cards = "".join([
    card("bus-routes", "pin", "Bus Routes", "Which bus gets you from home to class — drawn on the map, with its times", "See your routes", "/preview/bus.html"),
    card("events", "calendar", "Campus Events", "What\u2019s on today, tonight and this weekend — Badger Supports programs first", "See what\u2019s on", "/preview/events.html"),
    card("resources", "book", "Resources", "321 campus resources — the office that solves it, with its phone number", "Find a resource", "/preview/resources.html"),
    card("academic-support", "question", "Academic Support", "Answer two questions — the right office, with its phone number", "Answer two questions", "/preview/navigator.html"),
    card("classes", "star", "Classes by Interest", "Courses gathered by what you enjoy, across every department", "Browse by interest", "/preview/classes.html"),
])
hub = (PV_CSS + pagehead("Explore Campus", "Five tools for campus: buses, events, resources and classes.", "pv-hub")
       + '<section class="cards cards--activities band"><div class="wrap"><ul class="card-list">' + hub_cards + '</ul>'
       + '<p class="pv-quiet" style="margin-top:1.2rem">Listings: UW\u2013Madison Events \u00b7 Wisconsin Union \u00b7 Madison Metro \u00b7 UW Course Search. Nothing you type into a tool here is kept.</p>'
       + '</div></section>')
page("Explore Campus", hub, "hub.html")

# ---------------------------------------------------------------- EVENTS
ev_html = open(os.path.join(DIST, "explore/events/index.html")).read()
cecards = re.findall(r'<li class="cecard.*?</li>', ev_html, re.S)
interests = json.load(open(os.path.join(ROOT, "content/explore/interests.json")))["interests"]
chips = "".join(f'<button type="button" class="pv-chip" aria-pressed="false">{i["label"]}</button>' for i in interests)
date_chips = ('<button type="button" class="pv-chip" aria-pressed="true">Tonight</button>'
              '<button type="button" class="pv-chip" aria-pressed="false">Today</button>'
              '<button type="button" class="pv-chip" aria-pressed="false">This Weekend</button>'
              '<button type="button" class="pv-chip" aria-pressed="false">All Dates</button>')
def bss_card(title, meta, place):
    return (f'<li class="cecard is-badger"><div class="cecard-date is-today" aria-hidden="true"><span class="dow">Mon</span>'
            f'<span class="dom">16</span><span class="mon">Nov</span></div><div class="cecard-body"><h3>{title}</h3>'
            f'<p class="cecard-program">Badger Supports program</p>'
            f'<p class="cecard-meta"><span class="cecard-today">Today</span>{meta} \u00b7 {place}</p>'
            f'<p class="cecard-source">Source: Badger Supports</p></div></li>')
events = (PV_CSS + pagehead("Campus Events", "What\u2019s on for students — Badger Supports programs first, then tonight.", "pv-events")
    + '<section class="band"><div class="wrap">'
    + f'<div class="pv-chips" role="group" aria-label="Date">{date_chips}</div>'
    + f'<div class="pv-chips" role="group" aria-label="Interest">{chips}</div>'
    + '<p class="pv-quiet">641 events listed \u00b7 updated 10:47 PM \u00b7 staff and faculty listings sit under All Dates, not in Tonight.</p>'
    + '<h2 class="pv-sub">Badger Supports Today</h2><ul class="ce-list" style="list-style:none;padding:0">'
    + bss_card("Peer Support Drop-In Hours", "10:30 AM\u20131 PM", "333 East Campus Mall")
    + bss_card("Peer Support Group", "5\u20136 PM", "333 East Campus Mall")
    + '</ul><h2 class="pv-sub">Tonight</h2><ul class="ce-list" style="list-style:none;padding:0">'
    + "".join(cecards[:3])
    + '</ul></div></section>')
page("Campus Events", events, "events.html")

# ---------------------------------------------------------------- CLASSES
cdata = json.load(open(os.path.join(DIST, "explore/classes/courses-data.json")))
all_cards = [c for g in cdata["groups"] for c in g["cards"]]
interests = json.load(open(os.path.join(ROOT, "content/courses.json")))["interests"]
by_interest = {}
for c in all_cards:
    m = re.search(r'data-interests="([^"]*)"', c)
    if m:
        for iid in m.group(1).split():
            by_interest.setdefault(iid, []).append(c)
tiles = ""
for i in interests:
    n = len(by_interest.get(i["id"], []))
    tiles += (f'<div class="pv-topic"><h3>{i["label"]}</h3><p>{n} courses</p>'
              f'<p style="margin-top:.5rem"><a class="go" href="#pv-classes-list"><span class="go-label">Browse {i["label"]}</span>{ARROW}</a></p></div>')
sample = max(interests, key=lambda i: len(by_interest.get(i["id"], [])))
sample_cards = by_interest[sample["id"]][:4]
classes = (PV_CSS + pagehead("Discover Classes by Interest", "Courses gathered by what you enjoy — across every department, not one subject at a time.", "pv-classes")
    + '<section class="band"><div class="wrap"><h2>Pick an Interest</h2>'
    + f'<div class="pv-topicgrid">{tiles}</div>'
    + f'<h2 class="pv-sub" id="pv-classes-list">{sample["label"]} \u2014 {len(by_interest[sample["id"]])} courses</h2>'
    + '<ul class="cls-list" style="list-style:none;padding:0">' + "".join(sample_cards) + '</ul>'
    + '<p class="pv-quiet">2,238 courses in all \u00b7 from UW Course Search, the university\u2019s official listings \u00b7 updated 12 November 2026.</p>'
    + '</div></section>')
page("Discover Classes by Interest", classes, "classes.html")

# ---------------------------------------------------------------- RESOURCES (finder)
res_html = open(os.path.join(DIST, "resources/index.html")).read()
rescards = re.findall(r'<li class="res-card.*?</li>', res_html, re.S)
def short_card(c):
    c = re.sub(r'<details class="res-more">.*?</details>', "", c, flags=re.S)
    return c
picked = []
for c in rescards:
    if "Greater University Tutoring" in c or "24/7 Mental Health" in c or "McBurney" in c or "Career Exploration" in c:
        picked.append(short_card(c))
topics = ["Mental Health &amp; Wellbeing", "Academic Support", "Financial Support", "Safety &amp; Survivor Support",
          "Community &amp; Involvement", "Physical Health", "Transportation", "Legal Services"]
topic_chips = "".join(f'<button type="button" class="pv-chip" aria-pressed="false">{t}</button>' for t in topics)
resources = (PV_CSS + pagehead("Resources", "321 campus resources, in the words you\u2019d use to look for them.", "pv-res")
    + '<section class="band"><div class="wrap">'
    + '<div class="pv-panel"><h3>Not Sure What You Need?</h3>'
    + '<p style="margin:.2rem 0 .4rem">Two questions, then the offices that fit — with phone numbers.</p>'
    + '<p style="margin:0"><a class="go" href="/preview/navigator.html"><span class="go-label">Start the two questions</span>' + ARROW + '</a></p></div>'
    + '<div style="height:1.2rem"></div>'
    + '<div class="res-field"><input type="search" placeholder="Search resources" aria-label="Search resources"></div>'
    + f'<div class="pv-chips">{topic_chips}</div>'
    + '<p class="res-count">321 Resources</p><ul class="res-list" style="list-style:none;padding:0">'
    + "".join(picked[:4])
    + '</ul><p class="pv-quiet">Each card carries the phone number and the official page. Full details — hours, eligibility, location — open on the card, not in a second copy of the record.</p>'
    + '</div></section>')
page("Resources", resources, "resources.html")

# ---------------------------------------------------------------- NAVIGATOR
opts = ["Tutoring or study skills", "Disability accommodations or access", "A course that is not going well",
        "Exploring majors or careers", "I am an international student", "A computer or technology for coursework"]
opt_html = "".join(f'<a class="pv-qopt" href="#pv-nav-result">{o}</a>' for o in opts)
def short_res(name, line, tel, href):
    return (f'<li class="res-card"><h3>{name}</h3><p class="res-what">{line}</p>'
            f'<div class="res-foot"><a href="{href}" class="btn res-go"><span class="go-label">View Details</span>{OUT_IC}</a>'
            f'<p class="res-tel"><a href="tel:{tel.replace("-","")}">{tel}</a></p></div></li>')
navigator = (PV_CSS + pagehead("Academic Support Navigator", "Two questions. The offices that fit — nothing typed, nothing kept.", "pv-nav")
    + '<section class="band"><div class="wrap">'
    + '<p class="pv-quiet">Question 1 of 2</p><h2>What Do You Need Help With?</h2>'
    + f'<div class="pv-qopts">{opt_html}</div>'
    + '<h2 class="pv-sub" id="pv-nav-result">Example Result \u2014 \u201cA Course That Is Not Going Well\u201d</h2>'
    + '<ul class="res-list" style="list-style:none;padding:0">'
    + short_res("Greater University Tutoring Service", "Free peer tutoring and study-skills support.", "608-263-5666", "https://guts.wisc.edu")
    + '</ul>'
    + '<p><a class="go" href="/preview/resources.html"><span class="go-label">See all 321 resources</span>' + ARROW + '</a></p>'
    + '<p class="pv-quiet">This tool points to resources and their official contacts; it is not academic advising.</p>'
    + '</div></section>')
page("Academic Support Navigator", navigator, "navigator.html")

# ---------------------------------------------------------------- BUS
geom = json.load(open("/tmp/campus_routes_geom.json"))
BBOX = geom["bbox"]  # lon0 lat0 lon1 lat1
Z = 15
def tile_xy(lat, lon, z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    latr = math.radians(lat)
    y = (1.0 - math.log(math.tan(latr) + 1 / math.cos(latr)) / math.pi) / 2.0 * n
    return x, y
x0f, y1f = tile_xy(BBOX[3], BBOX[0], Z)   # top-left (lat1, lon0)
x1f, y0f = tile_xy(BBOX[1], BBOX[2], Z)   # bottom-right
TX0, TY0 = math.floor(x0f), math.floor(y1f)
TX1, TY1 = math.floor(x1f), math.floor(y0f)
W = (TX1 - TX0 + 1) * 256
H = (TY1 - TY0 + 1) * 256
def px(lat, lon):
    fx, fy = tile_xy(lat, lon, Z)
    return (fx - TX0) * 256, (fy - TY0) * 256
tiles = ""
for tx in range(TX0, TX1 + 1):
    for ty in range(TY0, TY1 + 1):
        tiles += (f'<img src="https://tile.openstreetmap.org/{Z}/{tx}/{ty}.png" alt="" '
                  f'style="left:{(tx-TX0)*256}px;top:{(ty-TY0)*256}px;width:256px;height:256px">')
polys = ""
for r in geom["routes"]:
    wdt = 5 if r["route"] == "A" else (3.6 if r["tier"] <= 2 else 2.6)
    op = 0.95 if r["tier"] <= 2 else 0.35
    for seg in r["segs"]:
        pts = " ".join(f"{px(la, lo)[0]:.0f},{px(la, lo)[1]:.0f}" for la, lo in seg)
        polys += f'<polyline points="{pts}" fill="none" stroke="{r["color"]}" stroke-width="{wdt}" stroke-opacity="{op}" stroke-linejoin="round" stroke-linecap="round"/>'
# labelled stops
def stop_marker(lat, lon, label):
    x, y = px(lat, lon)
    return (f'<circle cx="{x:.0f}" cy="{y:.0f}" r="7" fill="#fff" stroke="#393737" stroke-width="3"/>'
            f'<text x="{x+12:.0f}" y="{y+5:.0f}" font-family="Montserrat,sans-serif" font-weight="800" font-size="17" fill="#393737">{label}</text>')
markers = stop_marker(43.07338, -89.40006, "East Campus Mall") + stop_marker(43.07593, -89.40015, "Langdon &amp; N Park")
svg = f'<svg width="{W}" height="{H}" viewBox="0 0 {W} {H}" aria-hidden="true">{polys}{markers}</svg>'
BASCOM = px(43.0757, -89.4042)
layer_style = f"width:{W}px;height:{H}px;left:50%;top:46%;transform:translate({-BASCOM[0]}px,{-BASCOM[1]}px)"
# route chips in tier order
order = ["80", "81", "82", "84", "A", "B", "C", "D", "F", "R", "28", "38", "65", "J", "E", "O", "75"]
colors = {}
for r in geom["routes"]: colors[r["route"]] = r["color"]
chiprow = ""
for rt in order:
    c = colors.get(rt, "#333366")
    chiprow += f'<span class="pv-badge" style="background:{c}">{rt}</span> '
nextbus = """<table class="pv-next">
<tr><th>Route</th><th>To</th><th>Next Buses</th></tr>
<tr><td><span class="pv-badge" style="background:#EE3325">A</span></td><td>Junction Rd</td><td>7:36 \u00b7 7:51 \u00b7 7:59 \u00b7 8:06 \u00b7 8:21 AM</td></tr>
<tr><td><span class="pv-badge" style="background:#333366">F</span></td><td>Junction via Middleton</td><td>7:58 \u00b7 8:28 AM</td></tr>
<tr><td><span class="pv-badge" style="background:#2272B5">80</span></td><td>Memorial Union via Eagle Heights</td><td>Every 3\u20137 min, 7\u20138 AM</td></tr>
</table>"""
bus = (PV_CSS + pagehead("Bus Routes", "From your address to campus — the routes, drawn, and when they come.", "pv-bus")
    + '<section class="band"><div class="wrap">'
    + f'<div class="pv-mapwrap"><div class="pv-maplayer" style="{layer_style}">{tiles}{svg}</div></div>'
    + f'<div class="pv-mapfoot">{chiprow}<span class="pv-quiet">Tap a route to see only it. Lines: Madison Metro\u2019s published route shapes.</span></div>'
    + '<div style="height:1.4rem"></div><div class="pv-grid2">'
    + '<div class="pv-panel"><h3>Next Buses \u2014 East Campus Mall</h3>' + nextbus
    + '<p class="pv-quiet">Monday morning, scheduled times from Metro\u2019s published data. '
    + '<a href="https://metromap.cityofmadison.com/bustime/wireless/html/home.jsp">Live times at Metro Bus Tracker</a></p></div>'
    + '<div class="pv-panel"><h3>700 State Street \u2192 Bascom Hall</h3>'
    + '<p><span class="pv-badge" style="background:#333366">D</span> <span class="pv-badge" style="background:#46AAD1">28</span> '
    + '<strong>Direct</strong> \u2014 W Johnson &amp; State, 2 min walk</p>'
    + '<p><span class="pv-badge" style="background:#333366">R</span> <strong>Direct</strong> \u2014 State &amp; Johnson, 2 min walk</p>'
    + '<p><span class="pv-badge" style="background:#2272B5">80</span> <strong>Free campus bus</strong> \u2014 Langdon &amp; N Park, 6 min walk</p>'
    + '<p class="pv-quiet">Compare up to four addresses side by side; each one is drawn on the map with its stops.</p></div>'
    + '</div>'
    + '<p class="pv-quiet" style="margin-top:1.2rem">Bus routes: data provided under license granted by City of Madison, WI, Metro Transit (feed S072, 16 Aug\u20135 Dec 2026). Map: \u00a9 OpenStreetMap contributors. Addresses are looked up to place them, and not kept.</p>'
    + '</div></section>')
page("Bus Routes", bus, "bus.html")
print("tiles:", TX0, TX1, TY0, TY1, "canvas:", W, H)
