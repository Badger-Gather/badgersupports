/* The two closing cards: Write back to a Badger (Badger SPILL's own card — its logo, its
   colours' neighbour the workshops navy for the button, and a second link down this page to
   the SPILL sharing block, whose embed code stands unchanged in src/render/blocks/spillshare.mjs)
   and Stay in touch (the email list, with the envelope drawing). Each card is one panel; its
   button sits at the card's foot so the two cards' buttons line up. The envelope is artwork,
   drawn here: its colours are classes in getinvolved.css, never literals, and the lockup
   inside it is the brand's own asset. */

import { html } from "../html.mjs";
import { link } from "../context.mjs";

const ENVELOPE = html`<svg class="giextras-env" viewBox="0 0 260 208" aria-hidden="true" focusable="false"><g transform="rotate(-8 130 100)"><path class="env-flap" d="M38 85L127 16Q132 12 138 16L224 85V183H38Z"/><rect class="env-letter" x="58" y="35" width="146" height="119" rx="5"/><image href="/assets/brand/bss-lockup-red.png" x="72" y="43" width="116" height="40.6"/><path class="env-lines" d="M80 92h102M80 104h74"/><path class="env-body" d="M38 84l93 54 93-54v94q0 6-6 6H44q-6 0-6-6Z"/><path class="env-fold" d="M39 181l86-60q6-4 12 0l86 60q-1 4-7 4H45q-5 0-6-4"/></g><path class="env-spark" d="M208 35l12-18m-3 29 22-8m-21 22 17 4"/></svg>`;

export default {
  type: "giextras",
  label: "Get Involved closing cards",
  fields: {
    spillTitle: "text!", spillBody: "text!", spillLink: "link!", shareLink: "link",
    listTitle: "text!", listBody: "text!", listLink: "link!",
  },
  data: [],
  styles: "giextras.css",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    return html`<section class="giextras band" aria-labelledby="${b.id}-spill-h ${b.id}-list-h" data-block="${b.id}"><div class="wrap giextras-in">
  <div class="giextras-card is-spill">
    <div class="giextras-mini"><h2 id="${b.id}-spill-h">${b.spillTitle}</h2><img class="giextras-spilllogo" src="/assets/brand/spill-logo-wide-480.webp" width="480" height="328" alt="" loading="lazy" decoding="async"></div>
    <p>${b.spillBody}</p>
    <div class="giextras-actions">
      ${link(ctx, b.spillLink.href, b.spillLink.label, { class: "btn giextras-btn-spill" })}
      ${b.shareLink ? link(ctx, b.shareLink.href, b.shareLink.label, { class: "giextras-share" }) : ""}
    </div>
  </div>
  <div class="giextras-card is-list">
    <div class="giextras-mini"><h2 id="${b.id}-list-h">${b.listTitle}</h2>${ENVELOPE}</div>
    <p>${b.listBody}</p>
    <div class="giextras-actions">
      ${link(ctx, b.listLink.href, b.listLink.label, { class: "btn" })}
    </div>
  </div>
</div></section>`;
  },
};
