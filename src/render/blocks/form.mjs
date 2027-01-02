/* A native form page body: its title and instructions, then the form — or, when the form is
   switched off, its closed message and no inputs at all. The switch is read again by the intake
   API on every submission, so a tab opened before the form closed still cannot send. */

import { html } from "../html.mjs";
import { go } from "../context.mjs";
import { renderForm, renderClosed, prose } from "../form.mjs";
import { proseText } from "../../shared/forms.mjs";
import { workshopTopic, workshopElsewhere, workshopGoogleFallback } from "../../shared/workshop-topic.mjs";
import { chicagoInstant } from "../../shared/chicago-time.mjs";
import { programTopic, programElsewhere } from "../../shared/program-topic.mjs";
import { formHero, introIsSinglePart, renderFormHero } from "../formhero.mjs";

/* Characters of intro past which the sheet stops staying beside the questions (forms.css is-long):
   a sticky sheet taller than the window would hide its own end. */
const LONG_INTRO = 700;

/* The page section around a form, its closed message or its confirmation. The intake API wraps
   its own replies (a correction, a confirmation) in the same section. The form's intro is prose
   whose headings sit under the form's title. A form shown only to say it has moved (`elsewhere`)
   keeps its intro: it says what the form is for. `level` is the form title's heading level: 1
   when the form is the page, 2 when the block sits on a page that carries its own h1, so the
   page keeps exactly one h1 and the form's headings step down under it (src/render/form.mjs).
   The section carries the block's id (or its `anchor`) as its own id, so a link elsewhere can
   land a visitor on the form itself instead of at the top of a page above it. */
export function formSection(def, inner, { id = `b-form-${def.key}`, title = null, ctx = null, level = 1, anchor = null } = {}) {
  const dates = ctx && def.intakeWindow ? Object.entries(def.intakeWindow).filter(([,v]) => v).map(([k,v]) => {
    const instant = chicagoInstant(...v.split("T"));
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }).format(new Date(instant));
    /* A form being shown closed because its closing time has passed says so:
       the line reads "Closed:", not a "Closes:" still to come. */
    const label = k === "deadline" && def.key === "staff-application" ? "form.window.priority"
      : k === "closesAt" && def.state === "closed" && new Date(instant).getTime() <= Date.now() ? "form.window.closedAt"
      : `form.window.${k}`;
    return { label: ctx.t(label), when, zone: ctx.t("form.window.zone") };
  }) : [];
  /* A one-paragraph introduction that differs from the hero's lead is a substituted
     introduction (a closed form's own introduction, standing in for the form's):
     the stage's lead takes the substituted words, so the words an editor published
     for the closed page are the words the stage says. When the two agree, the
     lead stands as the design has it and the paragraph is not repeated. */
  const hero0 = formHero(def);
  const singleIntro = hero0 && introIsSinglePart(def) ? proseText(def.intro)[0] : null;
  const hero = hero0 && singleIntro && singleIntro !== hero0.lead ? { ...hero0, lead: singleIntro } : hero0;
  if (hero) {
    /* The illustrated stage heads the form, open or closed. Its status line is the window
       line above with the label as the design's chip; a multi-part intro (the applications'
       reading and timeline) still renders in full, in a plain block under the band, while a
       one-paragraph intro is the lead's own source and is not repeated. Standing alone the
       band runs full width above the sheet; embedded it is the sheet's head. */
    const status = dates.map((d) => ({ chip: d.label.replace(/:$/, ""), line: `${d.when} (${d.zone})` }));
    const stage = renderFormHero(def, hero, { id, title, level, status });
    const rest = introIsSinglePart(def) ? "" : html`<div class="form-stage-intro">${prose(def.intro, { level: level === 2 ? 3 : 2, ctx })}</div>`;
    return level === 2
      ? html`<section class="form-page" id="${anchor || id}" aria-labelledby="${id}-h" data-block="${id}" data-hero="${hero.theme}" data-hero-level="2"><div class="wrap">
  ${stage}${rest}
  ${inner}
</div></section>`
      : html`<section class="form-page" id="${anchor || id}" aria-labelledby="${id}-h" data-block="${id}" data-hero="${hero.theme}" data-hero-level="1">${stage}<div class="wrap">
  ${rest}
  ${inner}
</div></section>`;
  }
  return html`<section class="form-page" id="${anchor || id}" aria-labelledby="${id}-h" data-block="${id}"><div class="wrap">
  <header class="${proseText(def.intro).join(" ").length > LONG_INTRO ? "form-head is-long" : "form-head"}">${level === 2 ? html`<h2 class="form-title" id="${id}-h">${title || def.title}</h2>` : html`<h1 id="${id}-h">${title || def.title}</h1>`}${prose(def.intro, { level: level === 2 ? 3 : 2, ctx })}${dates.map((d) => html`<p><strong>${d.label}</strong> ${d.when} (${d.zone})</p>`)}</header>
  ${inner}
</div></section>`;
}

/* A review page for each form that is closed in its own right and has questions, so the team
   can read and try a form before it opens. Prototype builds only (ops/build.mjs): never indexed,
   never counted, and the browser sends nothing from it. */
export function formPreviewPages(forms, t) {
  return Object.values(forms)
    /* A retired form is not a form waiting to open, so it gets no review page either. */
    .filter((def) => !def.retired && def.state === "closed" && (def.sections || []).some((s) => (s.questions || []).length))
    .map((def) => ({
      schema: "bss.page/1",
      id: `pg-preview-${def.key}`,
      path: `/forms/${def.key}/preview/`,
      generated: "form-preview",
      title: t("form.preview.pageTitle", { form: def.title }),
      description: t("form.preview.pageDescription", { form: def.title }),
      analytics: "none",
      noindex: true,
      blocks: [{ id: `b-preview-${def.key}`, type: "form", form: def.key, preview: true }],
    }));
}

export default {
  type: "form",
  label: "Native form",
  fields: { form: "form!", title: "text", heading: "choice:h1|h2", closedIntro: "text" },
  data: ["forms"],
  client: "form.js",
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const def = ctx.data.forms?.[b.form];
    if (!def) throw new Error(`${b.id}: form "${b.form}" is not defined`);
    /* `preview` is set only on the review pages a prototype build makes for a closed form
       (ops/build.mjs formPreviewPages): the form as it will look when it opens, sending nothing. */
    const preview = !!(b.preview && ctx.prototype);
    const topic = workshopTopic(def, ctx.formTopic) || programTopic(def, ctx.formTopic);
    const elsewhere = def.key === "program-request" ? programElsewhere(def, topic) : workshopElsewhere(def, topic);
    const active = def.state === "open" || preview;
    const selection = topic && (active || elsewhere !== def.elsewhere) ? html`<p class="form-topic">${ctx.t(def.key === "program-request" ? "form.programType" : "form.workshopTopic", { topic: topic.label })}</p>` : "";
    const note = !active && workshopGoogleFallback(def) ? html`<p class="form-elsewhere-note">${ctx.t("form.workshopGoogleSignIn")}</p><p>${go(ctx, "mailto:directors@badgersupports.org", ctx.t("form.workshopEmail"), "mail")}</p>` : null;
    const level = b.heading === "h2" ? 2 : 1;
    const inner = html`${selection}${active ? renderForm(def, { t: ctx.t, ctx, preview, level, values: topic ? { [def.key === "program-request" ? "request_type" : "topics"]: [topic.id] } : {} }) : renderClosed(def, ctx.t, { elsewhere, note, level })}`;
    const introduction = !active && b.closedIntro ? { ...def, intro: [b.closedIntro] } : def;
    return formSection(introduction, inner, { id: b.id, title: b.title, ctx, level, anchor: b.anchor || null });
  },
};
