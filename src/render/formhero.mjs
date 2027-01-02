/* The illustrated form header (the design's ".stage"): a textured band in the form's theme
   colour carrying the form's title, its lead line, its intake-window status where it has one,
   and one of the approved illustrations. A form opts in with a `hero` entry in its definition
   ({ theme, art, long?, lead? }); the same component heads the form standing alone (level 1,
   the band runs the page's full width above the sheet) and embedded in a page (level 2, the
   band is the sheet's own head, compact, under the page's h1). A form with no hero — or a
   hero naming a theme or drawing this module does not know — keeps the plain head it has
   always had (src/render/blocks/form.mjs), so a bad hero entry can never break a form. */

import { html } from "./html.mjs";
import { formArt, hasFormArt } from "./form-art.mjs";
import { proseText } from "../shared/forms.mjs";

const THEMES = new Set(["red", "purple", "green"]);

/* The definition's hero, normalised, or null when the form carries no usable one. */
export function formHero(def) {
  const hero = def?.hero;
  if (!hero || typeof hero !== "object") return null;
  if (!THEMES.has(hero.theme) || !hasFormArt(hero.art)) return null;
  return {
    theme: hero.theme,
    art: hero.art,
    long: hero.long === true,
    lead: typeof hero.lead === "string" && hero.lead.trim() ? hero.lead : "",
    word: typeof hero.word === "string" ? hero.word : "",
  };
}

/* Whether the form's intro is a single plain paragraph: the stage's lead stands in its place,
   so the paragraph is not repeated under the band. A longer intro (the applications' reading
   and timeline) is prose in several parts and still renders in full under the stage. */
export function introIsSinglePart(def) {
  const intro = def?.intro;
  return typeof intro === "string" || (Array.isArray(intro) && intro.length === 1 && typeof intro[0] === "string");
}

/* The stage itself. `status` is the form's window lines as { chip, line } pairs, built by the
   caller from the same window logic the plain head uses, so the two heads can never disagree
   about a date. Without a lead the stage carries the form's whole intro, as the plain head
   does; with one, the lead is the stage's line and a multi-part intro follows under the band
   (formSection renders it). */
export function renderFormHero(def, hero, { id, title = null, level = 1, status = [] } = {}) {
  const heading = level === 2
    ? html`<h2 class="form-title" id="${id}-h">${title || def.title}</h2>`
    : html`<h1 id="${id}-h">${title || def.title}</h1>`;
  const lead = hero.lead
    ? html`<p class="stage-lead">${hero.lead}</p>`
    : "";
  /* A hero with no lead of its own carries the intro's plain words in the stage instead;
     formSection still renders a multi-part intro in full under the band. */
  const intro = !hero.lead ? proseText(def.intro).map((p) => html`<p>${p}</p>`) : "";
  return html`<header class="${["stage", "form-stage", `form-stage--${hero.theme}`, hero.long ? "long" : null, level === 2 ? "is-embedded" : null].filter(Boolean).join(" ")}"><div class="inside stage-inside"><div class="copy stage-copy">${heading}${lead}${intro}${status.map((s) => html`<p class="status stage-status"><b>${s.chip}</b> ${s.line}</p>`)}</div>${formArt(hero.art, hero.word)}</div></header>`;
}
