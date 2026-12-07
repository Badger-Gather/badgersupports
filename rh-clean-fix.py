import pathlib

W = pathlib.Path("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/Public Website/site/_work/wt-ribbons-hero-preview-2026-11-23")
p = W / "src/styles/blocks.css"
s = p.read_text()
old = """@media (max-width: 860px) {
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon { width: 40px; top: 30.5%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(1) { left: 6%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(2) { left: 24%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(3) { left: 42%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(4) { left: 60%; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon:nth-child(5) { left: 78%; }
}
"""
assert s.count(old) == 1
new = """@media (max-width: 860px) {
  /* on a phone the column runs words, buttons, poster with no open pocket anywhere:
     the row steps aside entirely and the poster carries the ribbons, as today */
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-clean .ph-ribbon { display: none; }
}
"""
s = s.replace(old, new)
# fix the stale comment sentence about phone
s = s.replace("""   row stands still (no drift). On a phone the same row stands between the words and
   the poster, smaller, spread across the column. */""",
"""   row stands still (no drift). On a phone there is no open pocket (the column runs
   words, buttons, poster, all tight), so the row steps aside entirely. */""")
p.write_text(s)
print("phone rule fixed")
