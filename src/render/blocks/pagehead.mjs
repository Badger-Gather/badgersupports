/* The top of an ordinary page: its name, what it is in a sentence or two, and the one thing to do
   first as the page's big button, with any other ways on as quieter pills. Photos of people stand
   beside it, one tall and two small, so a page opens on who is there before what it says. On a
   pale band of the page's colour, on the brand's paper texture, with a straight foot (Badger SPILL's
   waves are SPILL's own mark, so they stay on SPILL's site); the full colour belongs to a program's
   own page (eventhero).

   `label` is a short line above the lead, for wording the old site set as a run-in ("Our
   Mission:"). Every word is the page's own, so every word is editable.

   PREVIEW ONLY (alumni hero variants, 23 Nov 2026): `heroVariant` adds one of three treatments
   to this page's opening, each drawn from the alumni history data itself —
     "timeline": a slim line of the history's own year stops under the opening;
     "band":     the photos leave the side grid and stand in one even full-width block;
     "count":    the history told in its own numbers (people, years, Peer Facilitators).
   Every word shown is a word the page or the history already carries. */

import { html } from "../html.mjs";
import { link } from "../context.mjs";
import { picture } from "../media.mjs";

const yearRange = /^(\d{4})\s*[–—-]\s*(\d{4})$/;
const yearsIn = (s) => [...String(s).matchAll(/\d{4}/g)].map((m) => Number(m[0]));

function heroData(ctx) {
  const groups = (ctx.data.alumni?.groups || []).filter((g) => g.people?.length);
  const stops = groups
    .map((g) => {
      const m = yearRange.exec(g.heading.trim());
      return m ? { years: g.heading.trim(), org: ctx.t(g.organization === "BSN" ? "alumni.bsn" : "alumni.bss") } : null;
    })
    .filter(Boolean)
    .sort((a, b) => yearsIn(a.years)[0] - yearsIn(b.years)[0]);
  stops.forEach((s, i) => { s.lead = i === 0 || s.org !== stops[i - 1].org; });
  const total = groups.reduce((n, g) => n + g.people.length, 0);
  const pf = groups.filter((g) => g.heading.includes("Peer Facilitators")).reduce((n, g) => n + g.people.length, 0);
  const all = groups.flatMap((g) => yearsIn(g.heading));
  const span = all.length ? `${Math.min(...all)}–${Math.max(...all)}` : "";
  return { stops, total, pf, span };
}

export default {
  type: "pagehead",
  label: "Page opening",
  fields: { title: "text!", label: "text", lead: "text", body: "paragraphs", primary: "link", links: "link[]", photos: "media[]", firstLinkPrimary: "boolean", whole: "boolean", heroVariant: "text" },
  data: ["alumni"],
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const photos = (b.photos || []).slice(0, 3);
    const body = Array.isArray(b.body) ? b.body : b.body ? [b.body] : [];
    const sizes = b.whole ? Array(3).fill("(max-width: 860px) calc(100vw - 2rem), 46vw") : ["(max-width: 860px) 58vw, 26rem", "(max-width: 860px) 38vw, 15rem", "(max-width: 860px) 38vw, 15rem"];
    const primary = b.primary || (b.firstLinkPrimary ? b.links?.[0] : null);
    const links = b.firstLinkPrimary && !b.primary ? b.links?.slice(1) : b.links;
    const actions = primary || links?.length;
    const variant = b.heroVariant || null;
    const band = variant === "band" && photos.length;
    const hero = variant ? heroData(ctx) : null;
    return html`<section class="${["pagehead band", band ? "has-band" : photos.length ? `has-photos has-${photos.length}` : null, b.whole ? "is-whole" : null].filter(Boolean).join(" ")}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  <div class="pagehead-words">
    <h1 id="${b.id}-h">${b.title}</h1>
    ${b.label ? html`<p class="pagehead-label">${b.label}</p>` : ""}
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${body.map((p) => html`<p>${p}</p>`)}
  </div>
    ${actions ? html`<div class="pagehead-actions">
      ${primary ? link(ctx, primary.href, primary.label, { class: "btn btn--big", icon: primary.icon || "arrow" }) : ""}
      ${(links || []).map((l) => link(ctx, l.href, l.label, { class: "go", icon: l.icon || "arrow" }))}
    </div>` : ""}
  ${band ? html`<div class="pagehead-band">${photos.map((m, i) => html`<div class="photo" style="--d:${(i * 0.12).toFixed(2)}s">${picture(ctx, m, { sizes: "(max-width: 860px) calc(100vw - 2rem), 34vw", eager: true, priority: i === 1 ? "high" : null })}</div>`)}</div>` : photos.length ? html`<div class="pagehead-photos">${photos.map((m, i) => html`<div class="photo">${picture(ctx, m, { sizes: sizes[i], eager: true, priority: i === 0 ? "high" : null })}</div>`)}</div>` : ""}
  ${variant === "timeline" && hero.stops.length ? html`<ol class="hero-timeline">${hero.stops.map((s, i) => html`<li class="hero-stop" style="--d:${(i * 0.07).toFixed(2)}s"><span class="hero-stop-years">${s.years}</span><span class="hero-stop-dot" aria-hidden="true"></span><span class="hero-stop-org">${s.lead ? s.org : ""}</span></li>`)}</ol>` : ""}
  ${variant === "count" ? html`<div class="hero-count">
    <p class="hero-stat" style="--d:0s"><span class="hero-stat-n">${hero.total}</span><span class="hero-stat-l">Alumni</span></p>
    <p class="hero-stat" style="--d:.08s"><span class="hero-stat-n">${hero.span}</span><span class="hero-stat-l">Badger Support Network · Badger Supports</span></p>
    <p class="hero-stat" style="--d:.16s"><span class="hero-stat-n">${hero.pf}</span><span class="hero-stat-l">Peer Facilitators</span></p>
  </div>` : ""}
</div></section>`;
  },
};
