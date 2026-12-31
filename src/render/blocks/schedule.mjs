/* The next seven days as a timetable — date, time, place — then the next few one-off events.
   It answers "when can I go?" on the first screen after the hero, which the live homepage never
   does (its schedule sits behind three "View the schedule" buttons on other pages). */

import { html, attrs } from "../html.mjs";
import { link, go } from "../context.mjs";
import { picture } from "../media.mjs";
import { icon } from "../icons.mjs";
import { timeUnconfirmed, calendarHref, hasCalendarTimes } from "../ics.mjs";
import { rowsBetween, nextDated, groupByDate, dateParts, timeRange, addDays, dayRange, yearPart, breakState } from "../events.mjs";
import { eventClass, eventTags, timeContact, unavailableEvents } from "../event-status.mjs";

const ARROW_L = html`<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ARROW_R = html`<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const PAUSE_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><g class="ic-pause"><rect x="5" y="4" width="3.4" height="12" rx="1" fill="currentColor"/><rect x="11.6" y="4" width="3.4" height="12" rx="1" fill="currentColor"/></g><path class="ic-play" d="M7 4.5v11l9-5.5z" fill="currentColor"/></svg>`;

/* The week's photos as a carousel inside the card, directly below the Hub place card in
   the head column: photos of the people who come to the Hub, sized to that column.
   (src/client/carousel.js adds the buttons, dots and the slow advance.) Without the
   script the track is an ordinary sideways scroll, like a strip. The track is drawn with divs, not a list: it is a keyboard stop, and a list's role may not carry the name a stop needs (audit PUB-05, 30 November 2026). */
function carousel(ctx, b) {
  const total = b.photos.length;
  return html`<div class="carousel week-photos" data-carousel role="region" aria-roledescription="carousel" aria-label="${ctx.t("carousel.label", { title: b.title })}">
    <div class="carousel-track" data-carousel-track tabindex="0" role="region" aria-label="${ctx.t("carousel.trackLabel", { title: b.title })}">${b.photos.map((id, i) => html`<div class="carousel-slide"><div class="photo" role="group" aria-roledescription="slide" aria-label="${ctx.t("carousel.count", { n: i + 1, total })}">${picture(ctx, id, { sizes: "(max-width: 860px) calc(100vw - 2rem), 20rem" })}</div></div>`)}</div>
    <div class="carousel-controls">
      <button type="button" data-carousel-prev aria-label="${ctx.t("carousel.prev")}">${ARROW_L}</button>
      <div class="carousel-dots">${b.photos.map((id, i) => html`<button${attrs({ type: "button", "data-carousel-dot": true, "aria-label": ctx.t("carousel.dot", { n: i + 1 }), "aria-current": i === 0 ? "true" : null })}><span aria-hidden="true"></span></button>`)}</div>
      <button type="button" data-carousel-next aria-label="${ctx.t("carousel.next")}">${ARROW_R}</button>
      <button type="button" data-carousel-pause aria-pressed="false" aria-label="${ctx.t("carousel.pause")}">${PAUSE_ICON}</button>
      <span class="sr-only" data-carousel-status aria-live="polite"></span>
    </div>
  </div>`;
}

/* The break state (Q-1506): in the empty week's place and shape — the group's own words
   for the break when Connect sent a label, the site's words when it did not, and the day
   sessions start again when there is one. */
function breakEmpty(ctx, brk) {
  const back = brk.back ? (() => { const p = dateParts(brk.back, ctx.t); return `${p.dowLong}, ${p.monLong} ${p.dom}${yearPart(brk.back, ctx.today)}`; })() : null;
  /* The return sentence names its template (data-text-template): the words on
     the page are the template with {{date}} filled in, so the editor binds
     this span to the template's own entry and the date stays the page's to
     compute (src/client/edit.js, src/shared/edits.mjs). */
  return html`<div class="week-empty">${icon("calendar")}<p><strong>${brk.label || ctx.t("schedule.break")}</strong>${back ? html`<span data-text-template="schedule.breakBack">${ctx.t("schedule.breakBack", { date: back })}</span>` : ""}</p></div>`;
}

function dateBlock(ctx, date, today) {
  const p = dateParts(date, ctx.t);
  return html`<div class="dateblock" aria-hidden="true"><span class="dow">${p.dow}</span> <span class="dom">${p.dom}</span> <span class="mon">${p.mon}</span>${p.year !== Number(String(today).slice(0, 4)) ? html`<span class="yr">${p.year}</span>` : ""}${date === today ? html`<span class="today-tag">${ctx.t("schedule.today")}</span>` : ""}</div>`;
}

/* An event anyone can walk into gets a Drop in button: to the program's own page when the block
   names one (peer support groups: what a group is, then the way to the Hub), otherwise to the
   room's directions. With neither, the cell stays blank: needing no sign-up needs no words. An event that needs a sign-up on Connect gets the same pill in its
   own words, so the cell's one action is the same shape either way. */
function signup(ctx, r, dropIn) {
  if (r.cancelled) return "";
  if (timeUnconfirmed(r)) return timeContact(ctx);
  if (r.signup === "connect" && r.signupUrl) return link(ctx, r.signupUrl, html`${ctx.t("schedule.signup.connect")}<span class="sr-only">: ${r.title}</span>`, { class: "drop", icon: "arrow" });
  if (r.signup === "none") {
    const to = dropIn?.[r.program] || r.place?.href;
    if (to) return link(ctx, to, html`${ctx.t("schedule.dropIn")}<span class="sr-only">: ${r.title}</span>`, { class: "drop", icon: "pin" });
    return "";
  }
  if (r.signup === "link" && r.signupUrl) return link(ctx, r.signupUrl, html`${ctx.t("schedule.signup.link")}<span class="sr-only">: ${r.title}</span>`, { class: "drop", icon: "arrow" });
  return r.signup === "link" ? ctx.t("schedule.signup.link") : "";
}

function eventRow(ctx, r, { withDate = false, dropIn = null } = {}) {
  const p = dateParts(r.date, ctx.t);
  const when = timeRange(r.start, r.end, ctx.t);
  const days = dayRange(r, ctx.t);
  const title = r.href && !ctx.here(r.href) ? link(ctx, r.href, r.title) : r.title;
  return html`<li${attrs({ class: eventClass("ev", r, ctx.now) + (r.cancelled ? " is-cancelled" : ""), "data-program": r.program, "data-starts": r.startsAt, "data-ends": r.endsAt })}>
    <span class="ev-time">${withDate ? html`<span class="sr-only">${p.dowLong}, ${p.monLong} ${p.dom}${yearPart(r.date, ctx.today)}, </span>` : ""}${when}</span>
    <span class="ev-what"><strong>${title}</strong>${days ? html` <span class="ev-days"><span aria-hidden="true">${days.short}</span> <span class="sr-only">${days.long}</span></span>` : ""}${r.place ? html` <span>${r.place.href ? link(ctx, r.place.href, r.place.name) : r.place.name}${r.place.detail ? ` · ${r.place.detail}` : ""}</span>` : ""}${r.note ? html` <span class="ev-note">${r.note}</span>` : ""}</span>
    <span class="ev-sign">${signup(ctx, r, dropIn)}${r.recurring && !r.cancelled && hasCalendarTimes(r) ? html`<a class="ev-cal" href="${calendarHref(ctx, r.event)}">${icon("calendar")}<span class="sr-only">${ctx.t("events.calendar")}: ${r.title}</span></a>` : ""}${eventTags(ctx, r)}</span>
  </li>`;
}

export default {
  type: "schedule",
  label: "Event timetable",
  fields: { title: "text!", intro: "text", source: "source!", days: "number", later: "number", laterTitle: "text", home: "place", dropIn: "droplinks", connect: "link", photos: "media[]" },
  data: ["events", "eventsState"],
  client: ["schedule.js", "carousel.js"],
  refresh: true,
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const src = ctx.data.events;
    if (!src) throw new Error(`${b.id}: no event source "${b.source}"`);
    const days = b.days || 7;
    const today = ctx.today;
    const stale = !!ctx.data.eventsState?.stale;
    const week = stale ? [] : groupByDate(rowsBetween(src, today, days, { includeSkipped: true }));
    const brk = stale || week.length ? null : breakState(src, today);
    // after the week: events that start after it (one that starts in the week is already in it, whatever its last day)
    const after = addDays(today, days);
    const later = stale ? [] : nextDated(src, after, Infinity).filter((r) => r.date >= after).slice(0, b.later ?? 3);
    const home = b.home ? src.places?.[b.home] : null;
    const dropIn = Object.fromEntries((b.dropIn || []).map((d) => [d.program, d.href]));
    return html`<section class="week band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
  <div class="week-card">
  <header class="week-head">
    <h2 id="${b.id}-h">${b.title}</h2>
    ${b.intro ? html`<p>${b.intro}</p>` : ""}
    ${home ? html`<div class="place"><strong>${home.name}</strong><span>${home.detail}</span>${home.href ? go(ctx, home.href, ctx.t("schedule.placeLink"), "pin") : ""}</div>` : ""}
    ${b.photos?.length ? carousel(ctx, b) : ""}
  </header>
  <div class="week-body">
    ${stale ? unavailableEvents(ctx) : week.length ? html`<ol class="days">${week.map((d) => {
      const p = dateParts(d.date, ctx.t);
      return html`<li class="${d.date === today ? "day is-today" : "day"}" data-date="${d.date}">${dateBlock(ctx, d.date, today)}<div><h3 class="sr-only">${d.date === today ? `${ctx.t("schedule.todayPrefix")} ` : ""}${p.dowLong}, ${p.monLong} ${p.dom}${yearPart(d.date, today)}</h3><ul class="events">${d.items.map((r) => eventRow(ctx, r, { dropIn }))}</ul></div></li>`;
    })}</ol>` : brk ? breakEmpty(ctx, brk) : html`<div class="week-empty">${icon("calendar")}<p><strong>${ctx.t("schedule.none")}</strong><span>${ctx.t("schedule.noneMore")}</span></p></div>`}
    ${later.length ? html`<h3 class="later-title">${b.laterTitle || ctx.t("schedule.laterTitle")}</h3><ol class="days">${later.map((r) => html`<li class="day" data-date="${r.date}">${dateBlock(ctx, r.date, today)}<div><ul class="events">${eventRow(ctx, r, { withDate: true, dropIn })}</ul></div></li>`)}</ol>` : ""}
    ${b.connect ? html`<p class="week-foot">${go(ctx, b.connect.href, b.connect.label, "calendar")}</p>` : ""}
  </div>
  </div>
</div></section>`;
  },
};
