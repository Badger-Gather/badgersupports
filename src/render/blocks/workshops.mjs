/* Try a piece of each workshop. One tab per workshop; each holds a small activity taken from that
 * workshop's own slides (Canva, read 2026-10-20) beside what the full workshop covers and the way
 * to request it. Four kinds of activity:
 *
 *   network — the support-network map: four circles round "you"; open one to see what that
 *             kind of support is and who gives it
 *   bingo   — a self-care bingo card: nine squares to tick, and a line says so
 *   choose  — a scenario and three things to say; each choice shows how it lands
 *   flip    — terms to know, as cards that turn over
 *   scenarios — a few short situations in a row, each with a choice that shows how it lands and why;
 *             the reason teaches the term the situation turns on (the housing workshop's own terms)
 *
 * Every word is the block's content. Without JavaScript the tabs are links to each workshop, all
 * four show one under another, and every activity still works: the map's circles jump to their
 * lists, the bingo squares are checkboxes, the choices reveal their verdicts in CSS, and the cards
 * are <details>, and every situation shows one under another. src/client/workshops.js adds the tabs,
 * one-at-a-time circles, the bingo line, one situation at a time with Next, and announcements. Nothing anyone ticks or chooses is kept or sent. Photos from past workshops, when
 * the block has them, sit beside its heading: one wide, one narrow.
 */

import { html } from "../html.mjs";
import { link, go } from "../context.mjs";
import { icon } from "../icons.mjs";
import { picture } from "../media.mjs";
import { topicFromAddress, workshopRequestLink } from "../../shared/workshop-topic.mjs";

const KINDS = ["network", "bingo", "choose", "flip", "scenarios"];

function network(w, a, ctx) {
  return html`<div class="act act-network" data-act="network">
  <p class="act-prompt">${a.prompt}</p>
  <div class="net-wrap">
    <div class="net">
      <ul class="net-areas">${a.areas.map((ar, i) => html`<li class="net-area net-${i + 1}"><a class="net-btn" href="#${w.id}-${ar.id}" data-area="${ar.id}"><span>${ar.label}</span></a></li>`)}</ul>
      ${a.centre ? html`<span class="net-you" aria-hidden="true">${a.centre}</span><span class="sr-only">${a.centre}</span>` : ""}
    </div>
    <div class="net-detail">${a.areas.map((ar, i) => html`<section class="net-panel net-${i + 1}" id="${w.id}-${ar.id}" data-area-panel="${ar.id}" aria-labelledby="${w.id}-${ar.id}-h">
      <h3 id="${w.id}-${ar.id}-h">${ar.label}</h3>
      ${ar.text ? html`<p class="net-text">${ar.text}</p>` : ""}
      ${ar.ways?.length ? html`<ul class="net-ways">${ar.ways.map((x) => html`<li>${x}</li>`)}</ul>` : ""}
      ${ar.examples ? html`<p class="net-ex">${ctx.t("workshops.examples", { who: ar.examples })}</p>` : ""}
    </section>`)}</div>
  </div>
</div>`;
}

function bingo(w, a) {
  return html`<fieldset class="act act-bingo" data-act="bingo">
  <legend class="act-prompt">${a.prompt}</legend>
  <div class="bingo-card">${a.cells.map((c, i) => html`<label class="bingo-cell"><input type="checkbox" name="${w.id}-bingo" value="${i}"><span>${c}</span></label>`)}</div>
  <p class="bingo-win" role="status" data-win="${a.win}"></p>
</fieldset>`;
}

function choose(w, a) {
  return html`<div class="act act-choose" data-act="choose">
  ${a.scenario ? html`<p class="act-scenario">${a.scenario}</p>` : ""}
  <fieldset>
    <legend class="act-prompt">${a.question}</legend>
    <div class="says">${a.options.map((o) => html`<label class="say say--${o.tone || "neutral"}"><input type="radio" name="${w.id}-say" value="${o.id}"><span class="say-text">${o.text}</span><span class="say-verdict" id="${w.id}-${o.id}-v"><strong>${o.verdict}</strong>${o.why ? html` ${o.why}` : ""}</span></label>`)}</div>
  </fieldset>
  <p class="sr-only" role="status" data-say-status></p>
</div>`;
}

function flip(w, a) {
  return html`<div class="act act-flip" data-act="flip">
  <p class="act-prompt">${a.prompt}</p>
  <div class="flips">${a.cards.map((c) => html`<details class="flip" id="${w.id}-${c.id}"><summary><span class="flip-term">${c.term}</span>${icon("plus")}</summary><p class="flip-back">${c.text}</p></details>`)}</div>
  ${a.note ? html`<p class="act-note">${a.note}</p>` : ""}
</div>`;
}

/* One situation per card, numbered; each answer's reason shows once it is picked (CSS :checked, as in
   choose). The Next button and "1 of 3" exist only once the script runs. */
function scenarios(w, a, ctx) {
  const n = a.steps.length;
  return html`<div class="act act-scenarios" data-act="scenarios">
  <p class="act-prompt">${a.prompt}</p>
  <ol class="scenes">${a.steps.map((st, i) => html`<li class="scene" id="${w.id}-${st.id}" data-scene>
    <p class="scene-count">${ctx.t("workshops.sceneCount", { n: i + 1, of: n })}</p>
    <p class="act-scenario">${st.scenario}</p>
    <fieldset>
      <legend class="scene-q">${st.question}</legend>
      <div class="says">${st.options.map((o) => html`<label class="say say--${o.tone || "soft"}"><input type="radio" name="${w.id}-${st.id}" value="${o.id}"><span class="say-text">${o.text}</span><span class="say-verdict"><strong>${o.verdict}</strong>${o.why ? html` ${o.why}` : ""}</span></label>`)}</div>
    </fieldset>
  </li>`)}</ol>
  <div class="scene-nav" data-scene-nav hidden><button type="button" class="btn btn--quiet" data-scene-next>${ctx.t("workshops.sceneNext")}</button><button type="button" class="btn btn--quiet" data-scene-again hidden>${ctx.t("workshops.sceneAgain")}</button></div>
  <p class="sr-only" role="status" data-say-status></p>
  ${a.note ? html`<p class="act-note">${a.note}</p>` : ""}
</div>`;
}

const ACTIVITIES = { network, bingo, choose, flip, scenarios };

/* Problems with one workshops block's items; the build refuses the page with any. */
export function workshopProblems(b) {
  const out = [];
  const ids = new Set();
  const generated = new Set();
  for (const w of b.items || []) {
    const at = `${b.id}.${w.id || "?"}`;
    if (!/^w-[a-z0-9-]{2,40}$/.test(w.id || "")) out.push(`${at}: id must look like w-something`);
    if (ids.has(w.id)) out.push(`${at}: duplicate id`);
    ids.add(w.id);
    /* The renderer draws two element ids per workshop — the article's w.id and its
       heading's `${w.id}-h` — so the generated ids are checked as a set of their own:
       workshops w-demo and w-demo-h have distinct raw ids, yet the first one's heading
       id is the second one's article id, and its tab would target the wrong element. */
    for (const g of [w.id, `${w.id}-h`]) {
      if (g && generated.has(g)) out.push(`${at}: generated id ${g} collides with another workshop's article or heading id`);
      if (g) generated.add(g);
    }
    /* Q-3339: nested generated ids are element ids too — network panels
       `${w.id}-${ar.id}` (and their `-h` headings), flip cards `${w.id}-${c.id}`,
       scenario steps `${w.id}-${st.id}`, and choose verdicts `${w.id}-${o.id}-v`.
       Register them in the same generated set so cross-workshop collisions are
       checked, not only repeats inside one collection. */
    const nested = [];
    const act = w.activity || {};
    if (act.kind === "network") for (const ar of act.areas || []) { nested.push(`${w.id}-${ar.id}`, `${w.id}-${ar.id}-h`); }
    if (act.kind === "flip") for (const c of act.cards || []) nested.push(`${w.id}-${c.id}`);
    if (act.kind === "choose") for (const o of act.options || []) nested.push(`${w.id}-${o.id}-v`);
    if (act.kind === "scenarios") for (const st of act.steps || []) nested.push(`${w.id}-${st.id}`);
    for (const g of nested) {
      if (g && generated.has(g)) out.push(`${at}: generated id ${g} collides with another workshop's generated id`);
      if (g) generated.add(g);
    }
    if (!w.title || !w.tab) out.push(`${at}: needs a title and a short tab name`);
    if (w.topic != null && topicFromAddress(new URLSearchParams({ topic: w.topic })) !== w.topic) out.push(`${at}: topic must be a supported workshop request choice`);
    const a = w.activity || {};
    if (!KINDS.includes(a.kind)) { out.push(`${at}: activity kind must be one of ${KINDS.join(", ")}`); continue; }
    if (a.kind === "network" && (!(a.areas?.length >= 2 && a.areas.length <= 4) || a.areas.some((ar) => !/^a-[a-z0-9-]+$/.test(ar.id || "") || !ar.label || !(ar.text || ar.ways?.length)))) out.push(`${at}: a network needs two to four areas, each with an id like a-something, a label, and what that support is or the ways it shows up`);
    /* The nested ids become element ids and link targets under the workshop's own id
       (a panel is w-x-a-y, a card w-x-t-y), so a repeat inside one activity draws two
       elements with one id. Each collection is checked on its own; option ids are
       scoped to their question, so the same option id in two situations is fine. */
    const dup = (list) => { const seen = new Set(); for (const x of list || []) { if (seen.has(x.id)) return x.id; seen.add(x.id); } return null; };
    if (a.kind === "network") { const d = dup(a.areas); if (d) out.push(`${at}: duplicate area id ${d}`); }
    if (a.kind === "flip") { const d = dup(a.cards); if (d) out.push(`${at}: duplicate card id ${d}`); }
    if (a.kind === "choose") { const d = dup(a.options); if (d) out.push(`${at}: duplicate option id ${d}`); }
    if (a.kind === "scenarios") {
      const d = dup(a.steps); if (d) out.push(`${at}: duplicate situation id ${d}`);
      for (const st of a.steps || []) { const od = dup(st.options); if (od) out.push(`${at}: duplicate option id ${od} in situation ${st.id}`); }
    }
    if (a.kind === "bingo" && (a.cells?.length !== 9 || !a.win)) out.push(`${at}: a bingo card needs exactly nine squares and a line message`);
    if (a.kind === "choose" && (!a.question || !(a.options?.length >= 2) || a.options.some((o) => !/^o-[a-z0-9-]+$/.test(o.id || "") || !o.text || !o.verdict))) out.push(`${at}: a choice needs a question and at least two options, each with an id like o-something, its words and a verdict`);
    if (a.kind === "scenarios" && (!a.prompt || !(a.steps?.length >= 2 && a.steps.length <= 5) || a.steps.some((st) => !/^s-[a-z0-9-]+$/.test(st.id || "") || !st.scenario || !st.question || !(st.options?.length >= 2) || st.options.some((o) => !/^o-[a-z0-9-]+$/.test(o.id || "") || !o.text || !o.verdict) || st.options.filter((o) => o.tone === "clear").length !== 1))) out.push(`${at}: scenarios need a prompt and two to five situations, each with an id like s-something, its words, a question and at least two options (ids like o-something, words, a verdict), exactly one of them tone "clear"`);
    if (a.kind === "flip" && (!a.cards?.length || a.cards.some((c) => !/^t-[a-z0-9-]+$/.test(c.id || "") || !c.term || !c.text))) out.push(`${at}: flip cards each need an id like t-something, a term and its meaning`);
  }
  return out;
}

export default {
  type: "workshops",
  label: "Workshop previews",
  fields: { title: "text!", lead: "text", photos: "media[]", primary: "link", items: "workshops!" },
  data: [],
  client: "workshops.js",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    return html`<section class="workshops band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  <header class="${b.photos?.length ? "ws-head has-photos" : "ws-head"}">
    <div class="ws-words">
      <h2 id="${b.id}-h">${b.title}</h2>
      ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    </div>
    ${b.photos?.length ? html`<div class="ws-photos">${b.photos.slice(0, 2).map((m, i) => html`<div class="photo">${picture(ctx, m, { sizes: i ? "(max-width: 860px) 36vw, 13rem" : "(max-width: 860px) 56vw, 22rem" })}</div>`)}</div>` : ""}
  </header>
  <div class="ws" data-ws>
    <ul class="ws-tabs" data-ws-tabs>${b.items.map((w, i) => html`<li><a class="ws-tab" href="#${w.id}" data-tab="${w.id}"><span class="ws-num" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><span class="sr-only">${String(i + 1).padStart(2, "0")}</span><span>${w.tab}</span></a></li>`)}</ul>
    ${b.items.map((w) => html`<article class="ws-panel" id="${w.id}" data-panel="${w.id}" aria-labelledby="${w.id}-h">
      <div class="ws-try">${ACTIVITIES[w.activity.kind](w, w.activity, ctx)}</div>
      <div class="ws-about">
        <h3 id="${w.id}-h">${w.title}</h3>
        ${w.goals?.length ? html`<p class="ws-in">${ctx.t("workshops.inWorkshop")}</p><ul class="ws-goals">${w.goals.map((g) => html`<li>${icon("check")}<span>${g}</span></li>`)}</ul>` : ""}
        <div class="ws-actions">${b.primary ? link(ctx, workshopRequestLink(b.primary.href, w.topic), b.primary.label, { class: "btn", icon: "arrow" }) : ""}${w.link ? go(ctx, w.link.href, w.link.label) : ""}</div>
      </div>
    </article>`)}
  </div>
</div></section>`;
  },
};
