/* Why join: one photo beside an accordion of what being on the team is like. The items share a
   <details> name, so opening one closes the others (browsers without named details simply let
   more than one stand open). The photo follows the open item: every item's photo is rendered,
   stacked, and getinvolved.js shows the open one's — each photo keeps its own words (the media
   list's alt, or the item's own alt where the page gives one), never the item's title. Without
   script the first photo and the first open item stand, and every item still opens and reads. */

import { html, attrs } from "../html.mjs";
import { picture } from "../media.mjs";

export default {
  type: "gilife",
  label: "Why join, with photo accordion",
  fields: { title: "text!", items: "rows!" },
  data: [],
  client: "getinvolved.js",
  styles: "gilife.css",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    const items = b.items || [];
    return html`<section class="gilife band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap gilife-in">
  <div class="gilife-photos">${items.map((it, i) => html`<div class="gilife-photo" data-gi-life-photo${attrs({ hidden: i > 0 ? true : null })}>${picture(ctx, it.photo, { sizes: "(max-width: 860px) calc(100vw - 3rem), (max-width: 1240px) 40vw, 30rem", alt: it.alt })}</div>`)}</div>
  <div class="gilife-list" data-gi-life>
    <h2 id="${b.id}-h">${b.title}</h2>
    ${items.map((it, i) => html`<details name="stories" data-gi-life-item${attrs({ open: i === 0 ? true : null })}><summary>${it.title}</summary><p>${it.body}</p></details>`)}
  </div>
</div></section>`;
  },
};
