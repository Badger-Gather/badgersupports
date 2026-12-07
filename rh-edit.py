import pathlib, sys

W = pathlib.Path("/Users/nicholassinn/Documents/Claude/Projects/Badger Supports (2)/Public Website/site/_work/wt-ribbons-hero-preview-2026-11-23")

# ---------- 1) pagehead.mjs ----------
p = W / "src/render/blocks/pagehead.mjs"
s = p.read_text()

old = 'import { picture } from "../media.mjs";'
assert s.count(old) == 1
s = s.replace(old, old + '\nimport { ribbonArt } from "./ribbons.mjs";')

old = 'fields: { title: "text!", label: "text", lead: "text", body: "paragraphs", primary: "link", links: "link[]", photos: "media[]", firstLinkPrimary: "boolean", whole: "boolean" },'
assert s.count(old) == 1
s = s.replace(old, 'fields: { title: "text!", label: "text", lead: "text", body: "paragraphs", primary: "link", links: "link[]", photos: "media[]", firstLinkPrimary: "boolean", whole: "boolean", heroRibbons: "words", heroRibbonsStyle: "text" },')

old = '    const primary = b.primary || (b.firstLinkPrimary ? b.links?.[0] : null);'
assert s.count(old) == 1
s = s.replace(old, '    const heroTones = Array.isArray(b.heroRibbons) ? b.heroRibbons.filter((t) => typeof t === "string" && t) : [];\n' + old)

old = 'return html`<section class="${["pagehead band", photos.length ? `has-photos has-${photos.length}` : null, b.whole ? "is-whole" : null].filter(Boolean).join(" ")}"'
assert s.count(old) == 1
s = s.replace(old, 'return html`<section class="${["pagehead band", photos.length ? `has-photos has-${photos.length}` : null, b.whole ? "is-whole" : null, heroTones.length ? "has-hero-ribbons" : null].filter(Boolean).join(" ")}"')

old = '</div></section>`;'
assert s.count(old) == 1
layer = '</div>${heroTones.length ? html`<div class="pagehead-ribbons is-${b.heroRibbonsStyle || "scatter"}" aria-hidden="true">${heroTones.map((t, i) => html`<span class="ph-ribbon" style="--i:${i}">${ribbonArt(t, `${b.id}-hero-${i}`)}</span>`)}</div>` : ""}</section>`;'
s = s.replace(old, layer)
p.write_text(s)
print("pagehead.mjs edited")

# ---------- 2) blocks.css ----------
p = W / "src/styles/blocks.css"
s = p.read_text()
anchor = '''@media (max-width: 860px) {
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-actions { margin-top: 0; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-actions .go { width: 100%; }
}
'''
assert s.count(anchor) == 1
css = anchor + '''
/* PREVIEW (throwaway, 23 Nov 2026): the redrawn ribbons floating in the ribbons opening.
   One layer, two arrangements named by the page's own content: is-scatter — a composed
   drift of ribbons in the band's open corners and around the poster; is-frame — ribbons
   gathered along the band's top and sides, the middle left open. Positions are per ribbon
   in the order the content names them; the words, the poster and the buttons keep their
   stacking places, and a ribbon marked front sits over the poster's edge only. */
[data-page="pg-ribbons"] [data-block="b-rb-head"].has-hero-ribbons { position: relative; overflow: clip; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-words,
[data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-actions { position: relative; z-index: 2; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-photos { position: relative; z-index: 1; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-ribbons { position: absolute; inset: 0; pointer-events: none; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .ph-ribbon { position: absolute; display: block; z-index: 0; transform: rotate(var(--r, 0deg)); animation: ph-rise .7s cubic-bezier(.22, .7, .3, 1) calc(var(--i) * 70ms) both; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .ph-ribbon .ribbon-art { display: block; width: 100%; height: auto; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .pagehead-ribbons.is-scatter .ph-ribbon { animation: ph-rise .7s cubic-bezier(.22, .7, .3, 1) calc(var(--i) * 70ms) both, ph-drift 8s ease-in-out 2.8s infinite alternate; }
@keyframes ph-rise { from { opacity: 0; transform: rotate(var(--r, 0deg)) translateY(18px) scale(.92); } to { opacity: 1; transform: rotate(var(--r, 0deg)) translateY(0) scale(1); } }
@keyframes ph-drift { from { transform: rotate(var(--r, 0deg)) translateY(-4px); } to { transform: rotate(var(--r, 0deg)) translateY(5px); } }
/* scatter: the sky above the heading, the poster's edges, the pocket under the words */
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(1) { left: 5.5%; top: 2.5%; width: 76px; --r: -10deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(2) { left: 16.5%; top: .8%; width: 58px; --r: 7deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(3) { left: 26.5%; top: 3%; width: 80px; --r: -4deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(4) { left: 37.5%; top: 5.5%; width: 60px; --r: 11deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(5) { left: 57.5%; top: .5%; width: 62px; --r: -8deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(6) { left: 47.3%; top: 33%; width: 74px; --r: 13deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(7) { left: 45.8%; top: 67.5%; width: 88px; --r: -12deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(8) { left: 7.5%; top: 70%; width: 64px; --r: 6deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(9) { left: 21.5%; top: 73.5%; width: 52px; --r: -7deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(10) { left: 33.5%; top: 68.5%; width: 72px; --r: 9deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(11) { left: 89.5%; top: 1%; width: 52px; --r: -13deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(12) { left: 87.8%; top: 69.5%; width: 70px; --r: 8deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(13) { left: .7%; top: 39%; width: 46px; --r: -6deg; }
/* frame: a row hanging from the top, a sparse column down each side, two at the foot of the words */
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(1) { left: 2.5%; top: -3%; width: 72px; --r: -5deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(2) { left: 14.5%; top: -5.5%; width: 88px; --r: 3deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(3) { left: 27.5%; top: -2%; width: 64px; --r: -8deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(4) { left: 39%; top: -6%; width: 92px; --r: 5deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(5) { left: 53%; top: -3.5%; width: 70px; --r: -4deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(6) { left: 66%; top: -5%; width: 84px; --r: 7deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(7) { left: 80.5%; top: -2.5%; width: 66px; --r: -6deg; z-index: 3; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(8) { left: .6%; top: 29%; width: 56px; --r: 8deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(9) { left: 1.2%; top: 50%; width: 48px; --r: -9deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(10) { left: .4%; top: 69%; width: 60px; --r: 6deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(11) { left: 95.3%; top: 16%; width: 52px; --r: -7deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(12) { left: 95.8%; top: 40%; width: 46px; --r: 9deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(13) { left: 95.2%; top: 63%; width: 54px; --r: -5deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(14) { left: 10%; top: 70.5%; width: 68px; --r: -11deg; }
[data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(15) { left: 24%; top: 72.5%; width: 56px; --r: 10deg; }
@media (max-width: 860px) {
  /* on a phone the column is full: the ribbons gather on the poster itself, like pins on its board */
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon { display: none; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(1) { display: block; left: 44%; top: 62.8%; width: 44px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(5) { display: block; left: 6%; top: 63.5%; width: 54px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(6) { display: block; left: 1.5%; top: 76%; width: 46px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(7) { display: block; left: 80%; top: 88%; width: 60px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(11) { display: block; left: 82%; top: 63%; width: 48px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-scatter .ph-ribbon:nth-child(12) { display: block; left: 4%; top: 89.5%; width: 52px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon { display: none; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(1) { display: block; left: 6%; top: 62.5%; width: 50px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(2) { display: block; left: 24%; top: 62.2%; width: 54px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(3) { display: block; left: 43%; top: 62.6%; width: 46px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(4) { display: block; left: 62%; top: 62.3%; width: 52px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(5) { display: block; left: 80%; top: 62.5%; width: 48px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(8) { display: block; left: 1%; top: 76%; width: 44px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(9) { display: block; left: 1.5%; top: 87%; width: 40px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(11) { display: block; left: 86.5%; top: 75%; width: 44px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(12) { display: block; left: 87.5%; top: 86.5%; width: 40px; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(14) { display: block; left: 8%; top: 91%; width: 48px; z-index: 3; }
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .is-frame .ph-ribbon:nth-child(15) { display: block; left: 76%; top: 91.5%; width: 48px; z-index: 3; }
}
@media (prefers-reduced-motion: reduce) {
  [data-page="pg-ribbons"] [data-block="b-rb-head"] .ph-ribbon { animation: none; }
}
'''
s = s.replace(anchor, css)
p.write_text(s)
print("blocks.css edited")
