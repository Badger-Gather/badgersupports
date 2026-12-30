/* The top of a program's page: the name on the program's colour, on the brand's crumpled paper, one
   line on what it is, and the next event as a card that carries everything needed to come — the
   date, the time, the room — with the page's one big button: Drop in, to the room's directions,
   for a walk-in event (a room with no directions page yet keeps the words, unlinked), or the
   event's own sign-up for one that needs registering. Adding it to a calendar sits beside it as a quieter pill.
   Up to three photos of people at past events stand beside it, one large and two small.

   The card is an event card (class `evcard`, the same data attributes), so schedule.js marks it
   Today, and Ended once it is over, exactly as it marks the cards in a list. With nothing coming up,
   the card gives the program's "more coming soon" line (shared/programs.mjs) and, where the program
   has one, a link to ask for it, above the standing line about the email list. Built for the craft
   nights page; any program's page can use it.

   Between publishes schedule.js asks the API for this block again and swaps only the part marked
   data-live, the card or the line saying nothing is coming, so the photos beside it are not loaded twice. */

import { html, attrs } from "../html.mjs";
import { link, go } from "../context.mjs";
import { icon } from "../icons.mjs";
import { picture } from "../media.mjs";
import { calendarHref, hasCalendarTimes, timeUnconfirmed } from "../ics.mjs";
import { nextDated, dateParts, timeRange, dayRange, runsOn, yearPart } from "../events.mjs";
import { eventClass, eventTags, timeContact, unavailableEvents } from "../event-status.mjs";
import { programForEvents } from "../../shared/programs.mjs";

function feature(ctx, b, r) {
  /* The card's big button is the event's own way in, on the timetable's rule (schedule.mjs):
     a walk-in event drops in at its room; an event that needs registering offers its sign-up
     instead of a Drop in button it cannot honour. */
  const action = timeUnconfirmed(r) ? timeContact(ctx)
    : r.signup === "connect" && r.signupUrl ? link(ctx, r.signupUrl, html`${ctx.t("schedule.signup.connect")}<span class="sr-only">: ${r.short}</span>`, { class: "btn btn--big", icon: "arrow" })
    : r.signup === "link" && r.signupUrl ? link(ctx, r.signupUrl, html`${ctx.t("schedule.signup.link")}<span class="sr-only">: ${r.short}</span>`, { class: "btn btn--big", icon: "arrow" })
    : r.signup === "link" ? html`<span>${ctx.t("schedule.signup.link")}</span>`
    : r.signup === "connect" ? html`<span>${ctx.t("schedule.signup.connect")}<span class="sr-only">: ${r.short}</span></span>`
    : r.place?.href ? link(ctx, r.place.href, html`${ctx.t("schedule.dropIn")}<span class="sr-only">: ${r.short}</span>`, { class: "btn btn--big", icon: "pin" })
    : go(ctx, "mailto:directors@badgersupports.org", ctx.t("program.askLocation"), "mail");
  const p = dateParts(r.date, ctx.t);
  const when = timeRange(r.start, r.end, ctx.t);
  const days = dayRange(r, ctx.t);
  const hid = `${b.id}-next`;
  return html`<article${attrs({ class: eventClass("evcard is-feature", r, ctx.now), "data-live": "next", "data-starts": r.startsAt, "data-ends": r.endsAt, "data-date": r.date, "data-until": days ? r.until : null, "aria-labelledby": hid })}>
    <div class="evcard-date" aria-hidden="true"><span class="dow">${p.dow}</span> <span class="dom">${p.dom}</span> <span class="mon">${p.mon}</span>${p.year !== Number(String(ctx.today).slice(0, 4)) ? html` <span class="yr">${p.year}</span>` : ""} <span class="evcard-time">${when}</span> ${runsOn(r, ctx.today) ? html`<span class="today-tag">${ctx.t("schedule.today")}</span>` : ""}</div>
    <div class="evcard-body">
      <p class="feature-label">${b.nextLabel || ctx.t("events.next")}</p>
      <h2 id="${hid}">${r.short}<span class="sr-only">, ${days ? days.long : `${p.dowLong}, ${p.monLong} ${p.dom}`}${yearPart(r.date, ctx.today)}, ${when}</span></h2>
      ${days ? html`<p class="evcard-days" aria-hidden="true">${days.short}</p>` : ""}
      ${r.tagline ? html`<p class="evcard-tag">${r.tagline}</p>` : ""}
      ${r.place ? html`<p class="evcard-where">${icon("pin")}<span><strong>${r.place.name}</strong>${r.place.detail ? html`<span class="where-detail"><span class="sr-only">, </span>${r.place.detail}</span>` : ""}</span></p>` : ""}
      ${r.note ? html`<p class="evcard-note">${r.note}</p>` : ""}
      <div class="feature-actions">
        ${action}
        ${hasCalendarTimes(r) ? html`<a class="go" href="${calendarHref(ctx, r.event)}"><span class="go-label">${ctx.t("events.calendar")}<span class="sr-only">: ${r.short}</span></span>${icon("calendar", "go-ic")}</a>` : ""}
        ${eventTags(ctx, r)}
      </div>
    </div>
  </article>`;
}

export default {
  type: "eventhero",
  label: "Event hero",
  fields: { title: "text!", lead: "text", nextLabel: "text", source: "source!", program: "choice:peer|craft|workshops|other", series: "series", photos: "media[]", links: "link[]" },
  data: ["events", "eventsState"],
  client: "schedule.js",
  refresh: true,
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    const src = ctx.data.events;
    if (!src) throw new Error(`${b.id}: no event source "${b.source}"`);
    /* The hero's next event is the next one that is happening: a cancelled event is never
       presented as the program's next (it still stands in the lists, marked cancelled). */
    const [next] = nextDated(src, ctx.today, Infinity, { program: b.program, series: b.series }, ctx.now).filter((r) => !r.cancelled);
    const prog = programForEvents(b.program, b.series);
    const photos = (b.photos || []).slice(0, 3);
    const sizes = ["(max-width: 860px) 46vw, 24rem", "(max-width: 860px) 23vw, 14rem", "(max-width: 860px) 23vw, 14rem"];
    return html`<section${attrs({ id: b.anchor || b.id, class: ["eventhero", photos.length ? "has-photos" : null].filter(Boolean).join(" "), "aria-labelledby": `${b.id}-h`, "data-block": b.id, "data-program": b.program })}><div class="wrap">
  <div class="eventhero-main">
    <h1 id="${b.id}-h">${b.title}</h1>
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${ctx.data.eventsState?.stale ? html`<div data-live="next">${unavailableEvents(ctx)}</div>` : next ? feature(ctx, b, next) : html`<div data-live="next"><p class="evlist-none">${ctx.t(prog?.comingSoon || "events.none")}</p><ul class="more-links">${prog?.requestHref ? html`<li>${go(ctx, prog.requestHref, ctx.t(prog.requestLabel))}</li>` : ""}<li>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"))}</li></ul></div>`}
    ${b.links?.length ? html`<ul class="more-links">${b.links.map(l => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : ""}
  </div>
  ${photos.length ? html`<div class="eventhero-photos">${photos.map((m, i) => html`<div class="photo">${picture(ctx, m, { sizes: sizes[i], eager: true, priority: i === 0 ? "high" : null })}</div>`)}</div>` : ""}
</div></section>`;
  },
};
