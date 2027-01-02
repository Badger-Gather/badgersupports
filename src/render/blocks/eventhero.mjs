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
   data-live, the card or the line saying nothing is coming, so the photos beside it are not loaded twice.

   The notebook variant (the craft nights page, from the approved notebook design) presents the
   coming events as one taped sheet of notebook paper: the next three nights as selectable rows
   — date column, the name in one of the sheet's deep colours, time and room, a quiet chevron
   — with the nearest night's date hand-circled and its way-in and calendar pills under its
   row, and every further night behind a Show more button that opens the sheet in place.
   Selecting a row opens the night's full details in a dialog over a dimmed page
   (src/client/notebook.js); without that script the row is a details element and the same
   details open in place. One framed photo stands beside the sheet. The
   notebook carries the block's old list anchor (b-cn-next) and is the block's one data-live
   part, so a refresh swaps the sheet and nothing else; the rows carry the same data attributes
   as event cards, and notebook.js keeps their Today / Ended marks and the sheet's open state
   across a swap. */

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

/* ——— The notebook variant ——— */

/* The name colours cycle purple, teal, berry down the sheet, by position, so the rows a
   Show more reveals continue the pattern of the three the sheet opens with. */
const CNB_SHADES = ["purple", "teal", "berry"];
const CNB_SHOWN = 3;

/* One pill of a night's actions: its words resolved the way every site link is (a Connect
   address, a page not yet published), its icon before them as the design draws them. */
/* The sheet's buttons are text alone, as the approved design draws them — no icons. */
function cnbPill(ctx, href, label, fill) {
  const r = ctx.link(href);
  return html`<a${attrs({ href: r.href, class: ["cnb-btn", fill ? "cnb-btn--fill" : null].filter(Boolean).join(" "), "data-pending": r.pending ? "" : null, "data-connect": r.connect ? "" : null })}><span>${label}</span>${r.connect ? html`<span class="sr-only"> ${ctx.t("link.toConnect")}</span>` : ""}</a>`;
}

function cnbMailPill(ctx, label, fill) {
  return html`<a${attrs({ href: "mailto:directors@badgersupports.org", class: ["cnb-btn", fill ? "cnb-btn--fill" : null].filter(Boolean).join(" ") })}><span>${label}</span></a>`;
}

/* A night's actions, the same set wherever they stand (under the nearest night's row, and in
   a night's details): the night's own way in first — its sign-up where it has one, directions
   to its room for a walk-in night, asking us where neither exists, and confirming the time
   where the time is not settled — then directions where the way in was not them, then the
   calendar file where its times are known. A cancelled night has no actions. */
function cnbActions(ctx, r) {
  if (r.cancelled) return "";
  const pills = [];
  let wayInIsDirections = false;
  if (timeUnconfirmed(r)) pills.push(cnbMailPill(ctx, ctx.t("schedule.confirmTime"), true));
  else if (r.signup === "connect" && r.signupUrl) pills.push(cnbPill(ctx, r.signupUrl, html`${ctx.t("schedule.signup.connect")}<span class="sr-only">: ${r.short}</span>`, true));
  else if (r.signup === "link" && r.signupUrl) pills.push(cnbPill(ctx, r.signupUrl, html`${ctx.t("schedule.signup.link")}<span class="sr-only">: ${r.short}</span>`, true));
  else if (r.signup === "link") pills.push(html`<span class="cnb-btn cnb-btn--fill">${ctx.t("schedule.signup.link")}</span>`);
  else if (r.signup === "connect") pills.push(html`<span class="cnb-btn cnb-btn--fill">${ctx.t("schedule.signup.connect")}<span class="sr-only">: ${r.short}</span></span>`);
  else if (r.place?.href) { pills.push(cnbPill(ctx, r.place.href, html`${ctx.t("schedule.directions")}<span class="sr-only">: ${r.short}</span>`, true)); wayInIsDirections = true; }
  else pills.push(cnbMailPill(ctx, ctx.t("program.askLocation"), true));
  if (!wayInIsDirections && !timeUnconfirmed(r) && r.place?.href) pills.push(cnbPill(ctx, r.place.href, html`${ctx.t("schedule.directions")}<span class="sr-only">: ${r.short}</span>`, false));
  if (hasCalendarTimes(r)) pills.push(html`<a class="cnb-btn" href="${calendarHref(ctx, r.event)}"><span>${ctx.t("events.calendar")}<span class="sr-only">: ${r.short}</span></span></a>`);
  return html`<div class="cnb-actions">${pills}</div>`;
}

/* A night's full details, standing under its row: what the dialog shows, and what a visitor
   without the notebook script reads when the row opens in place. The order is the reading
   order: the name, the day and time, the room over its building and floor, the description,
   the actions. The tagline and the note are one description here, written as a single
   paragraph, so a night's two short texts never stand as rivals on the page. */
function cnbDetail(ctx, r, shade) {
  const p = dateParts(r.date, ctx.t);
  const when = timeRange(r.start, r.end, ctx.t);
  const days = dayRange(r, ctx.t);
  const desc = r.tagline && r.note && !r.note.includes(r.tagline) ? `${r.tagline} ${r.note}` : (r.note || r.tagline);
  return html`<div class="cnb-detail">
    <h3 class="cnb-d-title cnb-name--${shade}">${r.short}</h3>
    <p class="cnb-d-when">${days ? days.long : `${p.dowLong}, ${p.monLong} ${p.dom}`}${yearPart(r.date, ctx.today)} · ${when}</p>
    ${r.place ? html`<p class="cnb-d-where">${icon("pin")}<span><strong>${r.place.name}</strong>${r.place.detail ? html`<span class="where-detail"><span class="sr-only">, </span>${r.place.detail}</span>` : ""}</span></p>` : ""}
    ${desc ? html`<p class="cnb-d-desc">${desc}</p>` : ""}
    <p class="cnb-d-tags">${eventTags(ctx, r)}</p>
    ${cnbActions(ctx, r)}
  </div>`;
}

/* One row of the sheet: the date column (hand-circled on the nearest night that is happening),
   the name in its colour over its time and room, and a quiet chevron. The row is a details
   summary, so it is keyboard-operable as it stands; the notebook script turns its selection
   into the dialog. The time and the place stand as separate spans of the one meta line, so
   a narrow sheet can set them on their own lines while a wide one reads them as one line. */
function cnbItem(ctx, b, r, i, nearest) {
  const p = dateParts(r.date, ctx.t);
  const when = timeRange(r.start, r.end, ctx.t);
  const days = dayRange(r, ctx.t);
  const shade = CNB_SHADES[i % CNB_SHADES.length];
  const room = r.place?.name || null;
  const placeDetail = r.place?.detail || null;
  return html`<li${attrs({ class: [eventClass("cnb-item", r, ctx.now), r.cancelled ? "is-cancelled" : null].filter(Boolean).join(" "), "data-starts": r.startsAt, "data-ends": r.endsAt, "data-date": r.date, "data-until": days ? r.until : null })}>
    <details class="cnb-details" data-cnb-details>
      <summary class="cnb-row" data-cnb-open="${r.event}">
        <span${attrs({ class: ["cnb-date", nearest ? "cnb-date--circled" : null].filter(Boolean).join(" "), "aria-hidden": "true" })}><span class="cnb-mon">${p.mon}</span><span class="cnb-dom">${p.dom}</span></span>
        <span class="cnb-main">
          <span class="cnb-title cnb-name--${shade}">${r.short}<span class="sr-only">, ${days ? days.long : `${p.dowLong}, ${p.monLong} ${p.dom}`}${yearPart(r.date, ctx.today)}, ${when}</span></span>
          <span class="cnb-meta"><span class="cnb-meta-when">${days ? days.short : when}</span>${room ? html`<span class="cnb-meta-sep" aria-hidden="true"> · </span><span class="cnb-meta-where"><span class="cnb-meta-room">${room}</span>${placeDetail ? html`<span class="cnb-meta-sep" aria-hidden="true"> · </span><span class="cnb-meta-detail">${placeDetail}</span>` : ""}</span>` : ""}${runsOn(r, ctx.today) ? html` <span class="today-tag">${ctx.t("schedule.today")}</span>` : ""} ${eventTags(ctx, r)}</span>
        </span>
        <span class="cnb-chev" aria-hidden="true"></span>
      </summary>
      ${cnbDetail(ctx, r, shade)}
    </details>
    ${nearest ? cnbActions(ctx, r) : ""}
  </li>`;
}

/* The sheet itself: the block's one live part. Stale feed and empty season keep the sheet and
   change only its words, as the card hero does. */
function cnbSheet(ctx, b, prog) {
  if (ctx.data.eventsState?.stale) return html`<div class="cnb-sheet cnb-sheet--note">${unavailableEvents(ctx)}</div>`;
  const rows = nextDated(ctx.data.events, ctx.today, Infinity, { program: b.program, series: b.series }, ctx.now);
  if (!rows.length) return html`<div class="cnb-sheet cnb-sheet--note"><p class="cnb-none">${ctx.t(prog?.comingSoon || "events.none")}</p></div><ul class="more-links">${prog?.requestHref ? html`<li>${go(ctx, prog.requestHref, ctx.t(prog.requestLabel))}</li>` : ""}<li>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"))}</li></ul>`;
  const nearest = rows.find((r) => !r.cancelled) || null;
  return html`<div class="cnb-sheet"><span class="cnb-tape" aria-hidden="true"></span>
    <ol class="cnb-list" id="${b.id}-list">${rows.map((r, i) => cnbItem(ctx, b, r, i, r === nearest))}</ol>
    ${rows.length > CNB_SHOWN && prog?.showMore ? html`<div class="cnb-more"><button type="button" class="cnb-more-btn" data-cnb-more aria-expanded="false" aria-controls="${b.id}-list"><span data-cnb-more-label>${ctx.t(prog.showMore)}</span><span class="cnb-more-chev" aria-hidden="true"></span></button></div>` : ""}
  </div>`;
}

function notebookSection(b, ctx) {
  const src = ctx.data.events;
  if (!src) throw new Error(`${b.id}: no event source "${b.source}"`);
  const prog = programForEvents(b.program, b.series);
  const photo = (b.photos || [])[0] || null;
  /* The sheet's wrapper carries the consolidated list's standing anchor: the block that used
     to stand below the hero as b-cn-next is folded into the sheet, and links to #b-cn-next
     land here. */
  return html`<section${attrs({ id: b.anchor || b.id, class: ["eventhero", "eventhero--notebook", photo ? "has-photos" : null].filter(Boolean).join(" "), "aria-labelledby": `${b.id}-h`, "data-block": b.id, "data-program": b.program })}><div class="wrap cnb-wrap">
  <div class="cnb-side">
    <h1 id="${b.id}-h">${b.title}</h1>
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${photo ? html`<figure class="cnb-figure">${picture(ctx, photo, { sizes: "(max-width: 940px) 86vw, 26rem", eager: true, priority: "high" })}</figure>` : ""}
  </div>
  <div class="cnb" id="b-cn-next" data-live="next" data-cnb>${cnbSheet(ctx, b, prog)}</div>
</div><div class="cnb-scrim" data-cnb-scrim hidden></div><dialog class="cnb-dialog" data-cnb-dialog><span class="cnb-dialog-tape" aria-hidden="true"></span><button type="button" class="cnb-dialog-close" data-cnb-close aria-label="${ctx.t("popup.close")}">${icon("close")}</button><div class="cnb-dialog-body" data-cnb-dialog-body></div></dialog></section>`;
}

export default {
  type: "eventhero",
  label: "Event hero",
  fields: { title: "text!", lead: "text", nextLabel: "text", source: "source!", program: "choice:peer|craft|workshops|other", series: "series", variant: "choice:notebook", photos: "media[]", links: "link[]" },
  data: ["events", "eventsState"],
  client: ["schedule.js", "notebook.js"],
  refresh: true,
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    if (b.variant === "notebook") return notebookSection(b, ctx);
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
