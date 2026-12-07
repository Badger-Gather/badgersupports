import json, pathlib

W = pathlib.Path("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/Public Website/site/_work/wt-ribbons-hero-preview-2026-11-23")

# ---------- 1) content: the clean arrangement ----------
p = W / "content/pages/ribbons.json"
data = json.loads(p.read_text())
head = next(b for b in data["blocks"] if b["id"] == "b-rb-head")
head["heroRibbons"] = ["red", "gold", "lime", "blue", "purple"]
head["heroRibbonsStyle"] = "clean"
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print("content set: clean, 5 ribbons")

# ---------- 2) CSS: one even row under the words ----------
p = W / "src/styles/blocks.css"
s = p.read_text()
anchor = """@media (prefers-reduced-motion: reduce) {
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .ph-ribbon { animation: none; }
}
"""
assert s.count(anchor) == 1
css = anchor + """
/* CLEAN REVISION (throwaway, 23 Nov 2026): Nicholas called the scatter and the frame
   "too messy". One arrangement only: a single even row of five ribbons standing in the
   empty space under the words, above the button row — same size, same baseline, even
   gaps, spectrum order, near-upright. Nothing anywhere else in the band: not the sky,
   not the poster, not the margins. Entrance is the shared rise-in only; at rest the
   row stands still (no drift). On a phone the same row stands between the words and
   the poster, smaller, spread across the column. */
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(1) { left: 5.4%; top: 68.5%; width: 54px; --r: -3deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(2) { left: 12.6%; top: 68.5%; width: 54px; --r: 2deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(3) { left: 19.8%; top: 68.5%; width: 54px; --r: 0deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(4) { left: 27%; top: 68.5%; width: 54px; --r: -2deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(5) { left: 34.2%; top: 68.5%; width: 54px; --r: 3deg; }
@media (max-width: 860px) {
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon { width: 40px; top: 30.5%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(1) { left: 6%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(2) { left: 24%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(3) { left: 42%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(4) { left: 60%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(5) { left: 78%; }
}
"""
s = s.replace(anchor, css)
p.write_text(s)
print("css added: is-clean row")
