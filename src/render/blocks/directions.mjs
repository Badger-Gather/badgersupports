import { timeNotice, unavailableEvents } from "../event-status.mjs";
/* One room's page leads with its address and map, followed by its photo and the way in as a
   route — numbered stops on a dotted line, each with its own
   photo when there is one — ending at the room, with a photo of the arrival when the room has one.
   Address-only rooms omit the route while retaining event status and access help. The room's
   record (content/places/) and the text registry hold every word; the build makes this page for every published room (src/render/places.mjs). Another page
   can carry the same directions as a section (heading h2, with its own title): the peer support
   groups page does, for the Hub. The next events sit in their own part (data-live), which schedule.js
   swaps alone when Connect's list changes between publishes.
   On a room's own page the route's title is not a heading: the route column stands level with
   the sidebar card, so its title is the first words a visitor meets, ahead of the page's h1 in
   visual order, and the page's headings must begin with that h1 (UX placement audit, 16 Nov
   2026, finding 8). It keeps the dir-title styling and its anchor id, so the sidebar's jump
   link and the scroll margin work as before. As a section of another page it stays a heading
   (h3) under that section's own heading, where it follows it in every order. */

import { html } from "../html.mjs";
import { link, go } from "../context.mjs";
import { icon } from "../icons.mjs";
import { sectionNav } from "../secnav.mjs";
import { picture } from "../media.mjs";
import { rowsBetween, dateParts, timeRange } from "../events.mjs";
import { eventState } from "../../shared/event-state.mjs";

const mapHref = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export default {
  type: "directions",
  label: "Directions to a room",
  fields: { place: "place!", heading: "choice:h1|h2", title: "text" },
  data: ["places", "events", "eventsState"],
  client: "secnav.js",
  refresh: true,
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const p = ctx.data.places?.[b.place];
    if (!p) throw new Error(`${b.id}: no room "${b.place}"`);
    const src = ctx.data.events;
    const unavailable = !src || !!ctx.data.eventsState?.stale;
    // The next three things held here in the coming three weeks, weekly groups included.
    // A dated event over several days is one event, however many of its days fall in the
    // window: count it once, at its first day here, before taking the next three.
    const seenDated = new Set();
    const next = !unavailable ? rowsBetween(src, ctx.today, 21).filter((r) => r.placeId === p.id && !r.cancelled && eventState(r, ctx.now) !== "ended").filter((r) => r.recurring || (!seenDated.has(r.event) && seenDated.add(r.event))).slice(0, 3) : [];
    const page = b.heading !== "h2";
    const steps = p.steps || [];
    const body = true; /* The access section stands in the body in both forms (WF89-13), so the body always renders. */
    const cls = ["directions band", page ? "" : "is-section", body ? "" : "is-short"].filter(Boolean).join(" ");
    return html`<section class="${cls}" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  <div class="${p.photo ? "dir-side has-photo" : "dir-side"}">
    <header class="dir-head">
      ${page ? html`<p class="dir-kind">${p.kind === "hub" ? ctx.t("directions.hub") : ctx.t("directions.eventRoom")}</p>` : ""}
      ${page ? html`<h1 id="${b.id}-h">${p.name}</h1>` : html`<h2 id="${b.id}-h">${b.title || p.name}</h2>${b.title ? html`<p class="dir-name">${p.name}</p>` : ""}`}
      ${p.building || p.where ? html`<p class="dir-where">${[p.building, p.where].filter(Boolean).join(" · ")}</p>` : ""}
      <address>${p.address}</address>
      <div class="dir-actions">${link(ctx, mapHref(p.address), ctx.t("directions.map"), { class: "btn", icon: "pin" })}${(p.links || []).map((l) => link(ctx, l.href, l.label, { class: "dir-link", icon: /^https?:/.test(l.href) ? "out" : "arrow" }))}</div>
    </header>
    ${p.photo ? html`<div class="dir-photo photo">${picture(ctx, p.photo, { sizes: "(max-width: 860px) calc(100vw - 2rem), 23rem", eager: page })}</div>` : ""}
    ${page ? sectionNav(ctx, ctx.t("directions.onPage"), [
      steps.length ? { href: `#${b.id}-route`, label: ctx.t("directions.stepsTitle"), icon: "pin" } : null,
      { href: `#${b.id}-next`, label: ctx.t("directions.nextHere"), icon: "calendar" },
      { href: `#${b.id}-access`, label: ctx.t("directions.accessTitle"), icon: "question" },
    ], "stack") : ""}
  </div>
  ${body ? html`<div class="dir-body">
    ${steps.length ? html`${page ? html`<h2 class="dir-title" id="${b.id}-route">${ctx.t("directions.stepsTitle")}</h2>` : html`<h3 class="dir-title">${ctx.t("directions.stepsTitle")}</h3>`}
    <ol class="dir-steps">${steps.map((s) => html`<li><p>${s.text}</p>${s.photo ? html`<div class="photo">${picture(ctx, s.photo, { sizes: "(max-width: 860px) calc(100vw - 5rem), 26rem" })}</div>` : ""}</li>`)}</ol>
    <p class="dir-arrive">${icon("pin")}<span>${ctx.t("directions.arrive", { place: p.name })}</span></p>
    ${p.arrivePhoto ? html`<div class="dir-arrive-photo photo">${picture(ctx, p.arrivePhoto, { sizes: "(max-width: 860px) calc(100vw - 5rem), 26rem" })}</div>` : ""}` : ""}
    ${p.note ? html`<p class="dir-note">${p.note}</p>` : ""}
    <div class="dir-next" id="${b.id}-next" data-live="next">${page || next.length || unavailable ? html`${page ? html`<h2 class="dir-title">${ctx.t("directions.nextHere")}</h2>` : html`<h3 class="dir-title">${ctx.t("directions.nextHere")}</h3>`}` : ""}${unavailable ? unavailableEvents(ctx) : next.length ? html`<ul class="next-list">${next.map((r) => {
      const d = dateParts(r.date, ctx.t);
      return html`<li><div class="dateblock" aria-hidden="true"><span class="dow">${d.dow}</span> <span class="dom">${d.dom}</span> <span class="mon">${d.mon}</span></div><div><strong>${r.href && !ctx.here(r.href) ? link(ctx, r.href, r.title) : r.title}</strong> <span><span class="sr-only">${d.dowLong}, ${d.monLong} ${d.dom}, </span>${timeRange(r.start, r.end, ctx.t)}</span> ${timeNotice(ctx, r)}</div></li>`;
    })}</ul>` : page ? html`<p>${ctx.t("directions.noEvents")}</p>${go(ctx, "/about/what-we-do/", ctx.t("directions.programs"), "arrow")}` : ""}</div>
    <section class="dir-access" aria-labelledby="${b.id}-access">
      ${page ? html`<h2 class="dir-title" id="${b.id}-access">${ctx.t("directions.accessTitle")}</h2>` : html`<h3 class="dir-title" id="${b.id}-access">${ctx.t("directions.accessTitle")}</h3>`}
      <p>${ctx.t("directions.accessBody")}</p>
      ${go(ctx, "mailto:accessibility@badgersupports.org", ctx.t("directions.accessContact"), "mail")}
    </section>
  </div>` : ""}
</div></section>`;
  },
};
