/* The consolidated resource feedback page (/forms/resource-feedback/): one route, four
   pathways. The draw resolves ?path= server-side (src/shared/resource-feedback.mjs) and
   hands it over as ctx.resourceFeedback; with no pathway — or an unknown one — this block
   draws the chooser, and with one it draws that pathway's stage and its existing form,
   rendered through the normal form path so the form keeps its own key, validation,
   receipt, queue and drafts. The stage follows the form-hero component spec (stage /
   inside / copy / art, theme class green), the same classes the illustrated heroes use,
   so this page and the hero component merge cleanly. */

import { html } from "../html.mjs";
import { link } from "../context.mjs";
import { renderForm, renderClosed } from "../form.mjs";
import { RESOURCE_FEEDBACK_PATHS, resourceFeedbackResourceKnown } from "../../shared/resource-feedback.mjs";

/* The stage's art: a referral card and pencil, drawn from the proposal study's art (a
   card in front of a card, the site's lockup on it, a pencil beside it). Decorative:
   the words beside it carry the meaning. */
const ART = html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(-8 130 104)"><rect x="30" y="30" width="168" height="128" rx="10" fill="#2A563F"/><rect x="58" y="18" width="168" height="128" rx="10" fill="#ffffff"/><path d="M196 18h22v44l-11-9-11 9z" fill="#B60000"/><image href="/assets/brand/bss-lockup-red.png" x="72" y="30" width="86" height="34" preserveAspectRatio="xMinYMid meet"/><rect x="74" y="82" width="118" height="9" rx="4.5" fill="#71AF7D"/><rect x="74" y="101" width="96" height="9" rx="4.5" fill="#71AF7D"/><rect x="74" y="120" width="108" height="9" rx="4.5" fill="#71AF7D"/></g><g transform="rotate(38 226 150)"><rect x="218" y="92" width="15" height="86" rx="4" fill="#E8A33D"/><path d="M218 178h15l-7.5 16z" fill="#F3D9B0"/><path d="M222.8 187.4h5.4l-2.7 6.6z" fill="#393737"/></g></svg>`;

function stage(ctx, id, titleKey, introKey) {
  return html`<header class="stage green"><div class="inside"><div class="copy"><h1 id="${id}-h">${ctx.t(titleKey)}</h1><p>${ctx.t(introKey)}</p></div>${ART}</div></header>`;
}

export default {
  type: "resourceform",
  label: "Resource feedback form",
  fields: { suggestClosedIntro: "text", updateClosedIntro: "text", problemClosedIntro: "text", cardClosedIntro: "text" },
  data: ["forms"],
  client: "form.js",
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const { path, resource } = ctx.resourceFeedback || { path: null, resource: null };
    const entry = path ? RESOURCE_FEEDBACK_PATHS[path] : null;
    if (!entry) {
      /* The chooser: no pathway named, or one this route does not know. Four pill links,
         each a plain link, so the route works with no JavaScript at all. */
      return html`<section class="form-page resource-feedback" id="${b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  ${stage(ctx, b.id, "resourceFeedback.chooser.stage", "resourceFeedback.chooser.intro")}
  <div class="rf-choose"><h2>${ctx.t("resourceFeedback.chooser.question")}</h2>
  <div class="rf-opts">${Object.keys(RESOURCE_FEEDBACK_PATHS).map((p) => link(ctx, `/forms/resource-feedback/?path=${p}`, ctx.t(`resourceFeedback.${p}.label`), { class: "rf-pill" }))}</div></div>
</div></section>`;
    }
    const def = ctx.data.forms?.[entry.key];
    if (!def) throw new Error(`${b.id}: form "${entry.key}" is not defined`);
    /* A closed pathway carries its own closed introduction, the way a form on its
       own page does (blocks/form.mjs): the block's per-pathway field stands in
       above the closed panel, so an editor's change to it is what a visitor
       reads while the form is closed. */
    const closedIntro = def.state !== "open" && b[entry.closedIntro]
      ? html`<p class="rf-closed-intro">${b[entry.closedIntro]}</p>` : "";
    /* ?resource= is honoured only where the pathway's form asks which resource: a valid
       id (one the form's own live list holds) is pre-chosen; an id that names no current
       listing is cleared — never rendered — and the visitor is asked to choose a current
       listing. Suggest and card name no listing, so the parameter is ignored there. */
    const known = resourceFeedbackResourceKnown(def, resource);
    const notice = resource && !known && (path === "update" || path === "problem")
      ? html`<p class="rf-notice" role="note">${ctx.t("resourceFeedback.resourceNotice")}</p>` : "";
    const values = known ? { resource } : {};
    const away = ctx.googleForms?.[entry.key] || null;
    const inner = away
      ? renderClosed(def, ctx.t, { elsewhere: away, level: 1 })
      : def.state === "open"
        ? renderForm(def, { t: ctx.t, ctx, level: 1, values })
        : renderClosed(def, ctx.t, { level: 1 });
    return html`<section class="form-page resource-feedback" id="${b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  ${stage(ctx, b.id, `resourceFeedback.${path}.stage`, `resourceFeedback.${path}.intro`)}
  <p class="rf-change">${link(ctx, "/forms/resource-feedback/", ctx.t("resourceFeedback.changeType"), { attrs: { "data-resource-path-link": "" } })}</p>
  ${notice}
  ${closedIntro}
  ${inner}
</div></section>`;
  },
};
