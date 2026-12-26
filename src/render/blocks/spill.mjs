/* Badger SPILL, a Badger Supports program: confidential written peer support at badgerspill.org.
 * A band in SPILL's own colours with its logo, which says hello when it comes into view and plays
 * a splash, a seesaw or a pour each time it is pressed, as it does on SPILL's own pages
 * (src/client/spill-logo.js). Then a heading, a few lines and the ways to SPILL itself. For any page
 * where SPILL belongs: the homepage, peer support, getting involved (owner, 20 Oct 2026).
 * A note, when there is one, folds away under an info icon after the lines, on <details> like the
 * site's other folds: on the Request a Program page it carries the crisis line, so the band stays
 * short and the line is one press away (owner, 23 Nov 2026). The homepage's crisis line joined it
 * the same way (owner, 7 Dec 2026): the words stay one editable string and the renderer weaves
 * their phone numbers in as call links, as the site's crisis line does (resources.mjs), and
 * src/client/spill-note.js lets a resting pointer or keyboard focus open the fold too. */

import { html } from "../html.mjs";
import { link } from "../context.mjs";
import { icon } from "../icons.mjs";
import { spillLogo, SPILL_CLIENT } from "../spill.mjs";
import { tel } from "./resources.mjs";

/* The note's words with their phone numbers as call links: a full number first, then 988,
 * then 911, each only where it stands as its own word, so "24/7" and "option 9" stay words. */
function noteWords(note) {
  let parts = [note];
  const weave = (re, href) => {
    parts = parts.flatMap((p) => {
      if (typeof p !== "string") return [p];
      return p.split(re).map((s, i) => (i % 2 ? html`<a href="${href(s)}">${s}</a>` : s));
    });
  };
  weave(/(\b\d{3}-\d{3}-\d{4}\b)/, (n) => tel(`+1 ${n}`));
  weave(/(\b988\b)/, (n) => tel(n));
  weave(/(\b911\b)/, (n) => tel(n));
  return parts;
}

export default {
  type: "spill",
  label: "Badger SPILL",
  fields: { title: "text!", body: "paragraphs", note: "text", noteLabel: "text", primary: "link!", links: "link[]" },
  data: [],
  analytics: "page",
  loading: "lazy",
  client: [SPILL_CLIENT, "spill-note.js"],
  render(b, ctx) {
    const body = b.body == null ? [] : [].concat(b.body);
    return html`<section class="spill-band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap"><div class="spill-card">
  ${spillLogo("spill-band-logo", "(max-width: 640px) 14rem, 20rem")}
  <div class="spill-words">
    <h2 id="${b.id}-h">${b.title}</h2>
    ${body.map((p) => html`<p>${p}</p>`)}
    ${b.note ? html`<details class="spill-note"><summary><span class="spill-note-label">${b.noteLabel || ctx.t("spill.noteLabel")}</span>${icon("info")}</summary><p>${noteWords(b.note)}</p></details>` : ""}
    <div class="spill-actions">
      ${link(ctx, b.primary.href, b.primary.label, { class: "btn btn--big", icon: b.primary.icon || "arrow" })}
      ${(b.links || []).map((l) => link(ctx, l.href, l.label, { class: "go", icon: l.icon || "arrow" }))}
    </div>
  </div>
</div></div></section>`;
  },
};
