/* Try it out: the ways to take part without applying — three photo cards, each all one link,
   then a row of go pills for the next things a visitor might ask for. A card's title grows its
   arrow from the stylesheet (the .giways-card strong::after rule), so the words in the page's
   content never carry one; the pills below are the site's ordinary go links. */

import { html } from "../html.mjs";
import { go, link } from "../context.mjs";
import { picture } from "../media.mjs";

export default {
  type: "giways",
  label: "Try it out cards",
  fields: { title: "text!", intro: "text", cards: "rows!", links: "link[]" },
  data: [],
  styles: "giways.css",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    return html`<section class="giways band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  <h2 id="${b.id}-h">${b.title}</h2>
  ${b.intro ? html`<p class="giways-intro">${b.intro}</p>` : ""}
  <div class="giways-cards">${(b.cards || []).map((c) => link(ctx, c.href, html`<span class="giways-photo">${picture(ctx, c.photo, { sizes: "(max-width: 860px) calc(100vw - 3rem), (max-width: 1240px) 29vw, 22rem", alt: "" })}</span><strong>${c.title}</strong><span class="giways-body">${c.body}</span>`, { class: "giways-card" }))}</div>
  ${b.links?.length ? html`<div class="giways-quick">${b.links.map((l) => go(ctx, l.href, l.label, l.icon || "arrow"))}</div>` : ""}
</div></section>`;
  },
};
