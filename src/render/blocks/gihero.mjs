/* The Get Involved opening: a solid red band with the page's one main button, beside a photo
   gallery in an organic frame (three activities, arrows only, no advance on its own).
 *
 * The line above the button and where the button leads come from the two application forms'
 * real state, read the same way the doors read it (src/render/blocks/involve.mjs): a form that
 * is open, or switched to a Google Form, counts as open; anything else counts as closed. Both
 * open: the button opens the shared application page, which offers both paths. One open: the
 * button names that path in the address (?track=…, the forms' own track contract), so the
 * application opens on the path that is actually taking applications. Neither open: the line
 * says so and the button joins the email list instead. Nothing about openings is written in
 * the page's words: the state is data, refreshed on every draw by the pages function. */

import { html, attrs } from "../html.mjs";
import { link } from "../context.mjs";
import { picture } from "../media.mjs";

/* The hand-drawn sunburst at the gallery photo's top-right corner. */
const RAYS = html`<svg class="gihero-rays" viewBox="0 0 85 80" aria-hidden="true" focusable="false"><path d="M12 32L20 5M33 42L61 14M45 62L79 54"/></svg>`;

export default {
  type: "gihero",
  label: "Get Involved opening and gallery",
  fields: {
    title: "text!", intro: "text!", slides: "rows!",
    volunteerForm: "text!", staffForm: "text!",
    bothOpen: "text!", volunteerOnly: "text!", paidOnly: "text!", closedLine: "text!",
    applyLabel: "text!", applyHref: "text!",
    closedLabel: "text!", closedHref: "text!",
    learnLabel: "text!", learnHref: "text!",
  },
  data: ["forms"],
  client: "getinvolved.js",
  styles: "gihero.css",
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const open = (key) => {
      const f = ctx.data.forms?.[key];
      /* A form key the block names but the site does not serve is an editing mistake: stop the
         build rather than read it as closed and quietly hide an open application. */
      if (!f) throw new Error(`gihero: "${key}" is not a form this site serves — fix the block's volunteerForm/staffForm fields`);
      return f.state === "open" || !!f.elsewhere;
    };
    const vol = open(b.volunteerForm), paid = open(b.staffForm);
    const line = vol && paid ? b.bothOpen : vol ? b.volunteerOnly : paid ? b.paidOnly : b.closedLine;
    const cta = vol && paid
      ? { href: b.applyHref, label: b.applyLabel }
      : vol
        ? { href: `${b.applyHref}?track=volunteer`, label: b.applyLabel }
        : paid
          ? { href: `${b.applyHref}?track=paid`, label: b.applyLabel }
          : { href: b.closedHref, label: b.closedLabel };
    const slides = b.slides || [];
    return html`<section class="gihero band" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap gihero-in">
  <div class="gihero-text">
    <h1 id="${b.id}-h">${b.title}</h1>
    <p class="gihero-intro">${b.intro}</p>
    <p class="gihero-avail">${line}</p>
    <p class="gihero-cta">${link(ctx, cta.href, cta.label, { class: "btn btn--big gihero-apply" })}</p>
    <p class="gihero-learnp">${link(ctx, b.learnHref, b.learnLabel, { class: "gihero-learn" })}</p>
  </div>
  ${slides.length ? html`<div class="gihero-gallery" data-gi-gallery>
    <div class="gihero-slides">${slides.map((s, i) => html`<div class="gihero-slide" data-gi-slide data-caption="${s.caption}"${attrs({ hidden: i > 0 ? true : null })}>${picture(ctx, s.photo, { sizes: "(max-width: 860px) min(94vw, 470px), (max-width: 1240px) 44vw, 34rem", eager: i === 0, priority: i === 0 ? "high" : null, alt: s.alt })}</div>`)}</div>
    ${RAYS}
    <div class="gihero-strip">
      <strong class="gihero-caption" aria-live="polite" data-gi-caption>${slides[0].caption}</strong>
      <button type="button" class="gihero-arrow" data-gi-prev aria-label="${ctx.t("gi.prev")}" hidden>←</button>
      <button type="button" class="gihero-arrow" data-gi-next aria-label="${ctx.t("gi.next")}" hidden>→</button>
    </div>
  </div>` : ""}
</div></section>`;
  },
};
