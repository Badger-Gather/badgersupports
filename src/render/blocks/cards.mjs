/* A row of photo cards, each its own small poster: a photo of people, a title in the display face,
   one or two lines in bold (a time, a slogan) and one quieter line, then at most one link. Three
   variants, so a page that uses two does not show the same row twice:
     days        — one row a day: its photo and name first, then its sessions in aligned
                   columns of time, place and the way there (the peer support groups' week)
     activities  — square photos, three a row: what happens in a group
     whole       — each picture at its own shape, never cropped, two a row: a printed card or a slide
                   whose words must stay whole
   A card without a photo shows its icon, when it names one, large on the red tint; no other photo
   stands in for a missing one.
   `boxed` sets the whole block in one panel, as the week sits in its panel: the heading, the
   steps and the cards inside a single card on the band, so a page that asks a visitor to do
   something in order reads as one thing. In a boxed block a card with both a photo and an icon
   keeps the icon, as a badge on the photo, so a program keeps its mark when a photo joins it.
   One "whole" row is the Craft Nights gallery (craftGallery): it answers to Site Settings — how many
   of its photos show, and whether they stand in one row of smaller pictures or in the grid. */

import { html, attrs } from "../html.mjs";
import { go, link } from "../context.mjs";
import { icon, ICONS } from "../icons.mjs";
import { resourceVisible } from "./resources.mjs";
import { craftGallery } from "../../shared/structure.mjs";
import { rowsBetween, groupByDate, dateParts, timeRange, weekday } from "../events.mjs";
import { picture } from "../media.mjs";
import { eventClass, eventTags, unavailableEvents } from "../event-status.mjs";

/* How to take part, in order, above the cards: a numbered strip, each step a short title and a line. */
const steps = (b) => (b.steps?.length ? html`<ol class="card-steps">${b.steps.map((st) => html`<li><strong>${st.term}</strong>${st.text ? html`<span>${st.text}</span>` : ""}</li>`)}</ol>` : "");

/* A card line may carry {resources}: the count of the resource library the finder shows,
 * counted the finder's own way (Explore hub, redesign 15 Nov 2026). A line without the
 * token passes through untouched; a count that cannot be had leaves the line without it. */
const fillCounts = (line, ctx) => {
  if (!line.includes("{resources}")) return line;
  const n = (ctx.data.resources || []).filter((r) => r && r.id && r.name && resourceVisible(r)).length;
  return line.replace("{resources}", n ? String(n) : "").replace(/\s{2,}/g, " ").trim();
};

export default {
  type: "cards",
  label: "Photo cards",
  fields: { variant: "choice:days|activities|whole!", title: "text!", lead: "text", steps: "termlist", items: "cards!", links: "link[]", source: "source", program: "choice:peer|craft|workshops|other", craftGallery: "boolean", boxed: "boolean" },
  data: ["events", "eventsState", "resources"],
  refresh: b => b.variant === "days" && b.source === "events",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    if (b.variant === "days" && b.source === "events") {
      const stale = !!ctx.data.eventsState?.stale;
      const groups = stale ? [] : groupByDate(rowsBetween(ctx.data.events, ctx.today, 7).filter(r => r.program === (b.program || "peer")));
      // Today is named on its own card, and the soonest day after today is named next up, so the
      // week reads at a glance. schedule.js keeps both marks on the visitor's real date.
      const nextDate = groups.map((g) => g.date).find((d) => d > ctx.today);
      return html`<section class="cards cards--days band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}" data-program="${b.program || "peer"}"><div class="wrap"><div class="days-panel">
        <h2 id="${b.id}-h">${b.title}</h2>${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
        ${steps(b)}
        ${stale ? unavailableEvents(ctx) : groups.length ? html`<ul class="card-list">${groups.map(({ date, items }) => {
          const day = dateParts(date, ctx.t);
          const template = (b.items || []).find(it => it.id === ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][weekday(date)]);
          const photo = template?.photo;
          return html`<li class="${[photo ? "card has-photo" : "card", "day-card", date === ctx.today ? "is-today" : date === nextDate ? "is-next" : ""].filter(Boolean).join(" ")}" id="day-${date}" data-date="${date}">
            ${photo ? html`<div class="photo">${picture(ctx, photo, { sizes: "(max-width: 860px) 7rem, 9rem" })}</div>` : html`<div class="card-mark">${icon("calendar")}</div>`}
            <div class="day-head"><h3>${template?.title || day.dowLong}</h3><span class="sr-only">${day.dowLong}, ${day.monLong} ${day.dom}</span><div class="evcard-date day-dateblock" aria-hidden="true"><span class="dow">${day.dow}</span> <span class="dom">${day.dom}</span> <span class="mon">${day.mon}</span></div><p class="day-tags">${date === ctx.today ? html`<span class="today-tag">${ctx.t("schedule.today")}</span>` : date === nextDate ? html`<span class="next-tag">${ctx.t("schedule.nextUp")}</span>` : ""}</p></div>
            <div class="day-sessions">
              ${items.map(r => html`<div class="${eventClass("ev", r, ctx.now)}" data-starts="${r.startsAt}" data-ends="${r.endsAt}" data-date="${r.date}">
                <p class="card-line ev-time">${timeRange(r.start, r.end, ctx.t)} ${eventTags(ctx, r)}</p>
                ${r.place ? html`<p class="card-text ev-place">${r.place.name}${r.place.detail ? html`<span class="where-detail">${r.place.detail}</span>` : ""}</p>` : ""}
                ${r.place?.href ? link(ctx, r.place.href, ctx.t("schedule.directions"), { class: "btn", icon: "pin" }) : ""}
              </div>`)}
            </div></li>`;
        })}</ul>` : html`<div class="evlist-none evlist-none--week"><span class="evlist-none-ic" aria-hidden="true">${icon("calendar")}</span><p>${ctx.t("schedule.weekEmpty")}</p>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"))}</div>`}
        ${b.links?.length ? html`<ul class="more-links">${b.links.map(l => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : ""}
      </div></div></section>`;
    }
    /* The Craft Nights gallery (craftGallery) answers to Site Settings: how many of its photos show
       (craftPhotoCount) and whether they stand in one row of smaller pictures or in the grid the
       "whole" variant otherwise draws (craftLayout). Grid is exactly the ordinary drawing below;
       row adds its classes and takes the first `count` cards. */
    const craft = b.craftGallery ? craftGallery(ctx.site) : null;
    const items = craft ? b.items.slice(0, craft.count) : b.items;
    const sizes = craft?.layout === "row" ? `(max-width: 560px) 62vw, 13rem` : `(max-width: 560px) calc(100vw - 2rem), (max-width: 960px) calc(50vw - 2rem), ${{ days: "17rem", whole: "36rem" }[b.variant] || "23rem"}`;
    /* The row layout scrolls sideways at phone width, so its list is a keyboard stop and
       needs a name of its own; a list's role may not carry a name, so the row's cards are
       drawn as a named region of divs instead (audit PUB-05, 30 November 2026). The grid
       layouts keep the list they have always been. */
    const row = craft?.layout === "row";
    const cardOf = (it) => {
      const at = attrs({ class: it.photo ? "card has-photo" : "card", id: it.id, "data-program": it.program || null, "data-brand": /^https:\/\/(?:www\.)?badgerspill\.org(?:\/|$)/.test(it.link?.href || "") ? "spill" : null });
      const inner = html`
    ${it.photo ? html`<div class="photo">${picture(ctx, it.photo, { sizes })}${b.boxed && it.icon ? html`<div class="card-mark card-mark--badge">${icon(it.icon)}</div>` : ""}</div>` : it.icon ? html`<div class="card-mark">${icon(it.icon)}</div>` : ""}
    <div class="card-words">
      <h3>${it.title}</h3>
      ${(it.lines || []).map((l) => html`<p class="card-line">${fillCounts(l, ctx)}</p>`)}
      ${it.text ? html`<p class="card-text">${it.text}</p>` : ""}
      ${it.link ? go(ctx, it.link.href, it.link.label, it.link.icon || (ctx.link(it.link.href).external ? "out" : "arrow")) : ""}
    </div>`;
      return row ? html`<div${at}>${inner}
  </div>` : html`<li${at}>${inner}
  </li>`;
    };
    return html`<section id="${b.anchor || b.id}" class="${["cards", `cards--${b.variant}`, "band", craft ? "cards--craft" : "", craft ? `cards--craft-${craft.layout}` : "", b.boxed ? "is-boxed" : ""].filter(Boolean).join(" ")}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">${b.boxed ? html`<div class="cards-panel">` : ""}
  <h2 id="${b.id}-h">${b.title}</h2>
  ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
  ${steps(b)}
  ${row ? html`<div class="card-list" tabindex="0" role="region" aria-label="${ctx.t("cards.rowLabel", { title: b.title })}">${items.map(cardOf)}</div>` : html`<ul class="card-list">${items.map(cardOf)}</ul>`}
  ${b.links?.length ? html`<ul class="more-links">${b.links.map((l) => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : ""}
${b.boxed ? html`</div>` : ""}</div></section>`;
  },
};

/* Why a cards block cannot be published, as a list of reasons. */
export function cardProblems(b) {
  const out = [];
  const ids = new Set();
  for (const [i, it] of (b.items || []).entries()) {
    const at = `${b.id}: items[${i}]`;
    if (!it || typeof it !== "object") { out.push(`${at}: a card is an object`); continue; }
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(it.id || "")) out.push(`${at}: id must be lower-case letters, digits and hyphens`);
    else if (ids.has(it.id)) out.push(`${at}: duplicate id "${it.id}"`);
    ids.add(it.id);
    if (typeof it.title !== "string" || !it.title.trim()) out.push(`${at}: a card needs a title`);
    if (it.lines != null && !(Array.isArray(it.lines) && it.lines.every((l) => typeof l === "string"))) out.push(`${at}: lines are a list of text`);
    if (it.link != null && !(typeof it.link.href === "string" && typeof it.link.label === "string")) out.push(`${at}: a link has a label and an address`);
    if (it.icon != null && !ICONS.includes(it.icon)) out.push(`${at}: no icon "${it.icon}"`);
    if (it.link?.icon != null && !ICONS.includes(it.link.icon)) out.push(`${at}: no icon "${it.link.icon}"`);
    if (it.program != null && !["peer", "craft", "workshops", "other"].includes(it.program)) out.push(`${at}: program is peer, craft, workshops or other`);
  }
  if (!(b.items || []).length) out.push(`${b.id}: a cards block needs at least one card`);
  return out;
}
