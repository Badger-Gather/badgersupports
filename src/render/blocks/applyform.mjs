/* The one application page (/forms/apply/): it resolves the address's track to one of the
   two existing application forms and renders that form through the ordinary form section,
   so the form keeps its own key, questions, draft, receipt and status link. Which track —
   or whether a choice is offered first — follows each form's effective state as the page
   draw served it (netlify/lib/pages.mjs lays the current switch and window over the shipped
   definitions before this runs), and the intake reads the state again at Send, so a choice
   made here can never send to a form that has since closed.
 *
 *   no track, both open    → a choice of the two tracks, before any answers
 *   no track, one open     → that track's form, straight away
 *   no track, neither open → both forms' own closed messages
 *   a closed track named   → that track's closed panel, and — when the other track is
 *                            open — a link offering it; never the other form itself
 *   an open track named    → that track's form
 *   an unknown track       → no track, as above */

import { html, breakAtSign } from "../html.mjs";
import { go, link } from "../context.mjs";
import { formSection } from "./form.mjs";
import { renderForm, renderClosed } from "../form.mjs";
import { APPLY_TRACKS, applyHref } from "../../shared/apply-track.mjs";

const TRACKS = [
  { track: "volunteer", key: APPLY_TRACKS.volunteer, label: "apply.volunteer", offer: "apply.offerVolunteer", art: "shirt", closedIntro: "volunteerClosedIntro" },
  { track: "paid", key: APPLY_TRACKS.paid, label: "apply.paid", offer: "apply.offerPaid", art: "badge", closedIntro: "staffClosedIntro" },
];

/* The two marks the choice wears, drawn after the approved heroes' shirt and staff badge:
   plain shapes in the brand red, with the role's word on the garment itself. */
const ART = {
  shirt: html`<svg viewBox="0 0 120 104" role="img" aria-hidden="true" focusable="false"><path d="M38 12 14 27l11 21 10-5v49h50V43l10 5 11-21L82 12c-6 8-13 12-22 12S44 20 38 12Z" fill="#B60000"/><path d="M60 66c-8-6-13-10-13-16a7 7 0 0 1 13-4 7 7 0 0 1 13 4c0 6-5 10-13 16Z" fill="#FFFFFF"/></svg>`,
  badge: html`<svg viewBox="0 0 120 104" role="img" aria-hidden="true" focusable="false"><path d="M42 6h36l-6 16H48Z" fill="#920000"/><rect x="30" y="20" width="60" height="76" rx="9" fill="#B60000"/><circle cx="60" cy="46" r="11" fill="#FFFFFF"/><rect x="42" y="64" width="36" height="6" rx="3" fill="#FFFFFF"/><rect x="48" y="76" width="24" height="6" rx="3" fill="#FFFFFF"/></svg>`,
};

/* One track as its own page stood: the form when it is open, its closed panel when it is
   not, with the block's closed introduction standing in for the form's intro while closed,
   exactly as the form block draws a closed form. A closed track whose other track is open
   carries the offer of that track under its panel. */
function trackSection(b, ctx, one, other) {
  const def = ctx.data.forms?.[one.key];
  if (!def) throw new Error(`${b.id}: form "${one.key}" is not defined`);
  const active = def.state === "open";
  let inner = active ? renderForm(def, { t: ctx.t, ctx, level: 1 }) : renderClosed(def, ctx.t, { level: 1 });
  if (!active && other) {
    const otherDef = ctx.data.forms?.[other.key];
    if (otherDef?.state === "open") inner = html`${inner}<p class="apply-offer">${go(ctx, applyHref(other.track), ctx.t(other.offer))}</p>`;
  }
  const introduction = !active && b[one.closedIntro] ? { ...def, intro: [b[one.closedIntro]] } : def;
  return formSection(introduction, inner, { id: b.id, ctx, level: 1 });
}

/* The choice, before any answers: the red stage from the approved application heroes, then
   one card per open track, each wearing its mark and the words its own page carried. */
function chooser(b, ctx, open) {
  return html`<section class="apply-page" id="${b.id}" data-block="${b.id}">
  <div class="apply-stage"><div class="apply-inside">
    <div class="apply-copy"><h1>${ctx.t("apply.title")}</h1><p>${ctx.t("apply.intro")}</p></div>
    <div class="apply-art">${ART.shirt}</div>
  </div></div>
  <div class="wrap"><ul class="apply-choices">${open.map((one) => html`<li>${link(ctx, applyHref(one.track), html`<span class="apply-choice-art">${ART[one.art]}</span><span class="apply-choice-words"><span class="apply-choice-name">${ctx.t(one.label)}</span><span class="apply-choice-line">${b[one.closedIntro] || ""}</span></span>`, { class: "apply-choice" })}</li>`)}</ul></div>
</section>`;
}

/* Neither track open: both forms' own closed messages under the stage, and a way onward
   for any form that has moved elsewhere, as its closed panel would have shown. */
function bothClosed(b, ctx, defs) {
  const away = defs.filter((def) => def.elsewhere);
  return html`<section class="apply-page" id="${b.id}" data-block="${b.id}">
  <div class="apply-stage"><div class="apply-inside">
    <div class="apply-copy"><h1>${ctx.t("apply.title")}</h1><p>${ctx.t("apply.intro")}</p></div>
    <div class="apply-art">${ART.shirt}</div>
  </div></div>
  <div class="wrap"><div class="closed-panel" data-form-closed="apply">
    <h2>${ctx.t("form.closed.title")}</h2>
    ${defs.map((def) => html`<p>${breakAtSign(def.closedMessage)}</p>`)}
    ${away.map((def) => html`<p>${go(ctx, def.elsewhere, ctx.t("form.elsewhere.go"), "out")}</p>`)}
  </div></div>
</section>`;
}

export default {
  type: "applyform",
  label: "Application route",
  fields: { volunteerClosedIntro: "text", staffClosedIntro: "text" },
  data: ["forms"],
  client: "form.js",
  styles: "applyform.css",
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    for (const one of TRACKS) if (!ctx.data.forms?.[one.key]) throw new Error(`${b.id}: form "${one.key}" is not defined`);
    const wanted = ctx.applyTrack ? TRACKS.find((one) => one.track === ctx.applyTrack) : null;
    if (wanted) {
      const other = TRACKS.find((one) => one !== wanted);
      return trackSection(b, ctx, wanted, other);
    }
    const open = TRACKS.filter((one) => ctx.data.forms?.[one.key]?.state === "open");
    if (open.length === 1) return trackSection(b, ctx, open[0], null);
    if (open.length === 2) return chooser(b, ctx, open);
    return bothClosed(b, ctx, TRACKS.map((one) => ctx.data.forms?.[one.key]).filter(Boolean));
  },
};
