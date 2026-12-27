/* Plain text: a heading and paragraphs, and any links on from them as pills under the words. The
   smallest block, and the model for a new one. `boxed` draws a plain section's wrap as the
   site's card; an era section already draws its own card, so the mark is plain sections only.
   variant "era" draws the same words as one stop on a timeline: a title written "When — What" shows its
   when on the line and its what as the card's heading (both stay one heading, one edit target), an
   optional photo sits in the card, and consecutive era sections join into one line (styles/blocks/text.css).
   An era card opens with its first sentence as a lead, so the whole story can be scanned from the
   leads alone; what follows folds away (the site's native details pattern, as on the resource
   cards) once the rest passes FOLD_AFTER words — a short stop, like the closing one, stays whole.
   Every word stays on the page either way; the fold only decides what shows first.

   variant "panel" sets the words in a card: the heading over a rule, then the paragraphs side by side
   as parts, each with its icon in a tinted circle (icons names one icon per paragraph, in order) —
   for a page's closing notes, where the plain side-by-side reads as an afterthought.

   A block may also carry facts (a termlist): labelled facts under the words, drawn as a person's
   profile draws theirs (blocks/person.mjs) — a term and its value in their own cells, never joined
   into a sentence. And a link the words themselves name is spliced into its sentence in every
   variant, the panel included; only a link the words do not name stands as a pill. */

import { html, attrs } from "../html.mjs";
import { go, link } from "../context.mjs";
import { picture } from "../media.mjs";
import { icon } from "../icons.mjs";

export default {
  type: "text",
  label: "Text",
  fields: { title: "text", heading: "choice:h1|h2", variant: "choice:plain|era|panel", body: "paragraphs!", facts: "termlist", links: "link[]", linksStyle: "choice:pills|cards", photos: "media[]", icons: "list", boxed: "boolean" },
  data: [],
  styles: "text.css",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    const body = Array.isArray(b.body) ? b.body : [b.body];
    if (b.variant === "era" && b.title) return era(b, body, ctx);
    if (b.variant === "panel" && b.title) return panel(b, body, ctx);
    const { paras, rest } = inlineLinks(body, b.links, ctx, b.pillLinks);
    return html`<section${attrs({ class: (b.title && b.heading !== "h1" ? "text-block band has-side" : "text-block band") + (b.boxed ? " is-boxed" : ""), id: b.anchor || b.id || null, "aria-labelledby": b.title ? `${b.id}-h` : null, "data-block": b.id })}><div class="wrap">${b.title ? (b.heading === "h1" ? html`<h1 id="${b.id}-h">${b.title}</h1>` : html`<h2 id="${b.id}-h">${b.title}</h2>`) : ""}<div class="text-body">${paras}${factsList(b)}${linksRow(b, ctx, rest)}</div></div></section>`;
  },
};

/* A text block's links, in the shape the block asks for: the pill row (the standing shape) or
   a grid of cards (styles/blocks/text.css). The words and the links are the block's own in
   every shape. */
function linksRow(b, ctx, links = b.links) {
  if (!links?.length) return "";
  if (b.linksStyle === "cards") return html`<ul class="svc-cards">${links.map((l) => html`<li>${link(ctx, l.href, l.label, { class: "svc-card", icon: l.icon || "arrow" })}</li>`)}</ul>`;
  return html`<ul class="more-links">${links.map((l) => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>`;
}

/* A link the words themselves name (an address or a page named in a sentence) belongs in
   that sentence, as an underlined text link, as the legal documents draw theirs; only a
   link the words do not name stands under them as a pill. Each named link is spliced into
   the first paragraph that names it, once. */
function inlineParts(body, links, ctx, pillLinks = false) {
  const used = new Set();
  const paras = body.map((p) => {
    if (typeof p !== "string") return [p];
    const hits = (links || []).filter((l) => l.label && p.includes(l.label) && !used.has(l));
    if (!hits.length) return [p];
    let parts = [p];
    for (const l of hits) {
      let inserted = false;
      parts = parts.flatMap((part) => {
        /* Each link is spliced in once: once it stands in the paragraph, the
           remaining parts pass through unchanged for that link. */
        if (inserted || typeof part !== "string") return [part];
        const i = part.indexOf(l.label);
        if (i < 0) return [part];
        inserted = true;
        return [part.slice(0, i), pillLinks ? go(ctx, l.href, l.label, l.icon || "arrow") : link(ctx, l.href, l.label), part.slice(i + l.label.length)];
      });
      /* A link counts as used only when it was actually spliced in: an earlier splice can
         take the words this one's label stood in, and then it still stands as a pill. */
      if (inserted) used.add(l);
    }
    return parts;
  });
  return { paras, rest: (links || []).filter((l) => !used.has(l)) };
}

function inlineLinks(body, links, ctx, pillLinks = false) {
  const { paras, rest } = inlineParts(body, links, ctx, pillLinks);
  return { paras: paras.map((parts) => html`<p>${parts}</p>`), rest };
}

/* Labelled facts under a block's words, in the shape a person's profile draws theirs
   (blocks/person.mjs): each fact a term and its value in their own cells. */
function factsList(b) {
  if (!b.facts?.length) return "";
  return html`<dl class="profile-facts">${b.facts.map((f) => html`<div class="profile-fact"><dt>${f.term}</dt><dd>${f.text}</dd></div>`)}</dl>`;
}

const ERA_SPLIT = /^(.+?)\s+[—–-]\s+(.+)$/;
/* The first sentence of an era's first paragraph, and what follows it. */
const FIRST_SENTENCE = /^([\s\S]*?[.!?])\s+(?=[A-Z"“])([\s\S]*)$/;
/* An era folds when the words past its lead pass this count. */
const FOLD_AFTER = 50;
const words = (paras) => paras.join(" ").split(/\s+/).filter(Boolean).length;

function era(b, body, ctx) {
  const m = String(b.title).match(ERA_SPLIT);
  const photo = b.photos?.[0];
  const [first, ...others] = body;
  const sm = typeof first === "string" ? first.match(FIRST_SENTENCE) : null;
  const lead = sm ? sm[1] : null;
  const rest = sm ? [sm[2], ...others] : body;
  const fold = lead && words(rest) > FOLD_AFTER;
  /* The era's words take their named links inline, like every other variant;
     only a link the words do not name stands as a pill below. */
  const linked = inlineParts(lead ? [lead, ...rest] : body, b.links, ctx);
  const shown = lead
    ? html`<p class="era-lead">${linked.paras[0]}</p>${fold
      ? html`<details class="era-more"><summary><span aria-hidden="true">${ctx.t("history.more")}</span><span class="sr-only">${ctx.t("history.moreAbout", { title: b.title })}</span>${icon("plus")}</summary><div class="era-more-body">${linked.paras.slice(1).map((parts) => html`<p>${parts}</p>`)}</div></details>`
      : linked.paras.slice(1).map((parts) => html`<p>${parts}</p>`)}`
    : linked.paras.map((parts) => html`<p>${parts}</p>`);
  return html`<section${attrs({ class: photo ? "text-block band is-era has-photo" : "text-block band is-era", id: b.anchor || b.id || null, "aria-labelledby": `${b.id}-h`, "data-block": b.id })}><div class="wrap">
  <h2 id="${b.id}-h" class="era-head">${m ? html`<span class="era-when">${m[1]}</span> <span class="era-title">${m[2]}</span>` : html`<span class="era-title">${b.title}</span>`}</h2>
  <div class="era-card">${photo ? html`<div class="photo">${picture(ctx, photo, { sizes: "(max-width: 760px) calc(100vw - 4rem), 34rem" })}</div>` : ""}<div class="text-body">${shown}${factsList(b)}${linked.rest.length ? html`<ul class="more-links">${linked.rest.map((l) => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : ""}</div></div>
</div></section>`;
}

function panel(b, body, ctx) {
  const icons = Array.isArray(b.icons) ? b.icons : [];
  const { paras, rest } = inlineLinks(body, b.links, ctx);
  return html`<section${attrs({ class: "text-block band is-panel", id: b.anchor || b.id || null, "aria-labelledby": `${b.id}-h`, "data-block": b.id })}><div class="wrap"><div class="note-panel">
  <h2 id="${b.id}-h">${b.title}</h2>
  <div class="note-parts">${paras.map((p, i) => html`<div class="note-part">${icons[i] ? html`<span class="note-ic">${icon(icons[i])}</span>` : ""}${p}</div>`)}</div>
  ${factsList(b)}
  ${rest.length ? html`<ul class="more-links">${rest.map((l) => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : ""}
</div></div></section>`;
}
