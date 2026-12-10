import { timeContact, eventClass, eventTags, unavailableEvents } from "../event-status.mjs";
/* A program section. Three variants so the three programs do not read as three identical cards:
 *   feature  — a large photo and the program's facts as a timetable (peer support groups)
 *   gallery  — the next dates, and a swipeable strip of photos (craft nights)
 *   topics   — a numbered list of what can be requested, and one request button (workshops)
 * Each wears its program's colour (data-program; src/styles/tokens.css): peer support groups green,
 * craft nights purple, workshops the brand red. A gallery listing the next dates
 * has them in a part of their own (data-live), which schedule.js swaps alone between publishes, so the
 * photo strip beside it is left as it is.
 */

import { html, attrs } from "../html.mjs";
import { link, go } from "../context.mjs";
import { picture } from "../media.mjs";
import { nextDated, rowsBetween, dateParts, timeRange, dayRange, breakState, yearPart } from "../events.mjs";
import { reel } from "./embed.mjs";
import { eventState } from "../../shared/event-state.mjs";
import { programForEvents } from "../../shared/programs.mjs";
import { timeUnconfirmed, calendarHref, hasCalendarTimes } from "../ics.mjs";
import { icon } from "../icons.mjs";

const ARROW_L = html`<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ARROW_R = html`<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const PLUS = html`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>`;

const paras = (body) => (Array.isArray(body) ? body : body ? [body] : []).map((p) => html`<p>${p}</p>`);
const links = (ctx, list) => (list?.length ? html`<ul class="more-links">${list.map((l) => html`<li>${go(ctx, l.href, l.label, l.icon || "arrow")}</li>`)}</ul>` : "");

const heading = (b) => (b.heading === "h1" ? html`<h1 id="${b.id}-h">${b.title}</h1>` : html`<h2 id="${b.id}-h">${b.title}</h2>`);

function firstVisit(b, ctx) {
  if (!b.upcoming) return "";
  if (ctx.data.eventsState?.stale) return html`<div data-live="visit"><p class="visit-notice">${ctx.t("program.groupUnavailable")}</p>${go(ctx, "mailto:directors@badgersupports.org", ctx.t("program.askSchedule"), "mail")}</div>`;
  const rows = rowsBetween(ctx.data.events || {}, ctx.today, 7, { includeSkipped: true }).filter(r => r.program === b.upcoming.program && eventState(r, ctx.now) !== "ended");
  const [next] = rows.filter(r => !r.cancelled);
  if (!next) {
    const cancelled = rows.find(r => r.cancelled);
    if (cancelled) {
      const cp = dateParts(cancelled.date, ctx.t);
      return html`<div data-live="visit"><p class="visit-notice">${ctx.t("schedule.cancelled")}: ${cp.dowLong}, ${cp.monLong} ${cp.dom}</p><p>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}</p></div>`;
    }
    const prog = programForEvents(b.upcoming.program, null);
    if (prog?.comingSoon) return html`<div data-live="visit"><p class="visit-notice">${ctx.t(prog.comingSoon)}</p><div class="visit-actions cl-action-row">${prog.requestHref ? go(ctx, prog.requestHref, ctx.t(prog.requestLabel)) : ""}${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}</div></div>`;
    return html`<div data-live="visit"><p class="visit-notice">${ctx.t("program.groupNone")}</p>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}</div>`;
  }
  const p = dateParts(next.date, ctx.t), days = dayRange(next, ctx.t);
  return html`<div data-live="visit"><article${attrs({ class: eventClass("visit-event ev", next, ctx.now), "data-starts": next.startsAt, "data-ends": next.endsAt, "data-date": next.date })}>
    <p class="visit-label">${b.upcoming.label || ctx.t("program.nextGroup")}${next.date === ctx.today ? html`<span class="sr-only visit-sep">, </span>` : ""}<span class="visit-tags">${next.date === ctx.today ? html`<span class="today-tag">${ctx.t("schedule.today")}</span>` : ""}</span></p>
    <p class="ev-time"><strong>${days ? days.long : `${p.dowLong}, ${p.monLong} ${p.dom}`}</strong> · ${timeRange(next.start, next.end, ctx.t)}</p>
    ${next.place ? html`<p class="visit-room">${next.place.name}${next.place.detail ? ` · ${next.place.detail}` : ""}</p>` : ""}
    <div class="visit-actions cl-action-row">${timeUnconfirmed(next) ? timeContact(ctx) : next.place?.href ? link(ctx, next.place.href, ctx.t("schedule.directions"), { class: "btn visit-action", icon: "pin" }) : go(ctx, "mailto:directors@badgersupports.org", ctx.t("program.askLocation"), "mail")}${next.recurring && hasCalendarTimes(next) ? html`<a class="go" href="${calendarHref(ctx, next.event)}"><span class="go-label">${ctx.t("events.calendar")}</span>${icon("calendar", "go-ic")}</a>` : ""}${eventTags(ctx, next)}</div>
  </article></div>`;
}

/* The visit state, decided once for the approved opening (heroLayout "k"): the same
   states firstVisit answers — a meeting, a cancellation, an unreadable feed, a
   program with nothing in the window — plus the verified break (Q-1506), which
   this page's hero has never shown: when Connect says the group is on a break,
   the break's own label and the day sessions start again, both taken from the
   feed, never invented. An empty week alone is not a break and does not claim
   to be one. The bubble below dresses that record. */
function visitState(b, ctx) {
  if (!b.upcoming) return { kind: "absent" };
  if (ctx.data.eventsState?.stale) return { kind: "stale" };
  const rows = rowsBetween(ctx.data.events || {}, ctx.today, 7, { includeSkipped: true }).filter(r => r.program === b.upcoming.program && eventState(r, ctx.now) !== "ended");
  const [next] = rows.filter(r => !r.cancelled);
  if (next) return { kind: "next", row: next };
  const cancelled = rows.find(r => r.cancelled);
  if (cancelled) return { kind: "cancelled", row: cancelled };
  const brk = breakState(ctx.data.events || {}, ctx.today, b.upcoming.program);
  if (brk) return { kind: "break", brk, prog: programForEvents(b.upcoming.program, null) };
  const prog = programForEvents(b.upcoming.program, null);
  if (prog?.comingSoon) return { kind: "soon", prog };
  return { kind: "none" };
}

/* The two standing links of the not-meeting states: ask for a group, and the
   email list for schedule news. */
function soonActions(ctx, prog) {
  return html`${prog?.requestHref ? go(ctx, prog.requestHref, ctx.t(prog.requestLabel)) : ""}${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}`;
}

const visitLabel = (b, ctx, next) => html`${b.upcoming.label || ctx.t("program.nextGroup")}${next.date === ctx.today ? html`<span class="sr-only visit-sep">, </span><span class="visit-tags"><span class="today-tag">${ctx.t("schedule.today")}</span></span>` : ""}`;

/* The approved groups opening (heroLayout "k") sets the same visit states
   inside the meeting's conversation bubble: the label, then the day and time
   at display size, the place, and the meeting's own actions. The directions
   action keeps the first-visit button (btn visit-action) the standing
   arrangement uses — the live visit behaviour keys on that class — and the
   remaining actions stand as understated text actions. The break keeps the
   standing repair — the feed's own label and the day sessions start again —
   and no state invents a meeting. */
const BUBBLE_STROKES = html`<svg class="pgk-strokes" viewBox="0 0 70 65" aria-hidden="true" focusable="false"><path d="M9 48l21 3M22 15l17 21M56 5l-2 20" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/></svg>`;

function bubbleActions(ctx, next) {
  return html`<div class="pgk-actions">${timeUnconfirmed(next) ? timeContact(ctx) : next.place?.href ? link(ctx, next.place.href, ctx.t("schedule.directions"), { class: "btn visit-action", icon: "pin" }) : go(ctx, "mailto:directors@badgersupports.org", ctx.t("program.askLocation"), "mail")}${next.recurring && hasCalendarTimes(next) ? html`<a class="go" href="${calendarHref(ctx, next.event)}"><span class="go-label">${ctx.t("events.calendar")}</span>${icon("calendar", "go-ic")}</a>` : ""}${eventTags(ctx, next)}</div>`;
}

function visitBubble(b, ctx) {
  const st = visitState(b, ctx);
  if (st.kind === "absent") return "";
  if (st.kind === "next") {
    const next = st.row, p = dateParts(next.date, ctx.t), days = dayRange(next, ctx.t);
    return html`<div data-live="visit"><article${attrs({ class: eventClass("pgk-event ev", next, ctx.now), "data-starts": next.startsAt, "data-ends": next.endsAt, "data-date": next.date })}>
    <b class="pgk-bubble-label">${visitLabel(b, ctx, next)}</b>
    <h2 class="pgk-bubble-when">${days ? days.long : p.dowLong}<br>${timeRange(next.start, next.end, ctx.t)}</h2>
    ${next.place ? html`<p class="pgk-bubble-place">${next.place.name}${next.place.detail ? ` · ${next.place.detail}` : ""}</p>` : ""}
    ${bubbleActions(ctx, next)}
  </article></div>`;
  }
  if (st.kind === "stale") return html`<div data-live="visit"><p class="pgk-bubble-note">${ctx.t("program.groupUnavailable")}</p><div class="pgk-actions">${go(ctx, "mailto:directors@badgersupports.org", ctx.t("program.askSchedule"), "mail")}</div></div>`;
  if (st.kind === "cancelled") {
    const cp = dateParts(st.row.date, ctx.t);
    return html`<div data-live="visit">
    <b class="pgk-bubble-label">${ctx.t("schedule.cancelled")}</b>
    <h2 class="pgk-bubble-when">${cp.dowLong}<br>${cp.monLong} ${cp.dom}</h2>
    <div class="pgk-actions">${go(ctx, "#updates", ctx.t("schedule.updates"), "mail")}</div>
  </div>`;
  }
  if (st.kind === "break") {
    const brk = st.brk, back = brk.until ? dateParts(brk.until, ctx.t) : null;
    const bw = ctx.t("program.groupsOnBreak").split(/\s+/);
    return html`<div data-live="visit">
    ${brk.label ? html`<b class="pgk-bubble-label">${brk.label}</b>` : ""}
    <h2 class="pgk-bubble-when">${bw[0]}${bw.length > 1 ? html`<br>${bw.slice(1).join(" ")}` : ""}</h2>
    ${back ? html`<p class="pgk-bubble-note">${ctx.t("schedule.breakBack", { date: `${back.dowLong}, ${back.monLong} ${back.dom}${yearPart(brk.until, ctx.today)}` })}</p>` : brk.label ? "" : html`<p class="pgk-bubble-note">${ctx.t("schedule.break")}</p>`}
    <div class="pgk-actions">${soonActions(ctx, programForEvents(b.program === "peer" ? "peer" : b.program, null))}</div>
  </div>`;
  }
  if (st.kind === "soon") { const prog = programForEvents(b.program === "peer" ? "peer" : b.program, null); return html`<div data-live="visit"><h2 class="pgk-bubble-when">${ctx.t(prog.comingSoon)}</h2><div class="pgk-actions">${soonActions(ctx, prog)}</div></div>`; }
  return html`<div data-live="visit"><p class="pgk-bubble-note">${ctx.t("program.groupNone")}</p><div class="pgk-actions">${go(ctx, "#updates", ctx.t("schedule.updates"), "mail")}</div></div>`;
}

/* Layout k heads the title in two sizes: the opening words stand small above
   the program's name, which carries the display size. A title without that
   opening keeps one size. */
const kHeading = (b) => {
  const m = /^(Drop In to a)\s+(.+)$/.exec(b.title || "");
  const inner = m ? html`<span>${m[1]}</span>${m[2]}` : b.title;
  return b.heading === "h1" ? html`<h1 id="${b.id}-h">${inner}</h1>` : html`<h2 id="${b.id}-h">${inner}</h2>`;
};

/* The opening's one filled action: the primary link as a plain pill, its
   label followed by the design's down arrow. The label names the week only
   when a confirmed meeting stands in it: the block's own label is kept for
   that state, and every other state — a break, an unconfirmed time, a
   cancellation with no other meeting, an empty or unreadable week — takes
   the schedule's own name instead. */
function kPrimary(b, ctx) {
  const primary = b.primary;
  if (!primary) return "";
  const st = visitState(b, ctx);
  const label = st.kind === "next" && !timeUnconfirmed(st.row) ? primary.label : ctx.t("program.viewSchedule");
  const r = ctx.link(primary.href);
  return html`<a${attrs({ href: r.href, class: "pgk-cta", "data-pending": r.pending ? "" : null, "data-connect": r.connect ? "" : null })}>${label} <span aria-hidden="true">↓</span></a>`;
}
function featureList(b, ctx) {
  if (!b.list) return "";
  const items = b.list.items.map(i => html`<li><strong>${i.href ? link(ctx, i.href, i.term) : i.term}:</strong> ${i.text}</li>`);
  return html`<div class="talk"><h3>${b.list.label}</h3>${b.list.ordered ? html`<ol>${items}</ol>` : html`<ul>${items}</ul>`}</div>`;
}

/* feature: a big photo (or, on a program's own page, its Instagram video) and the facts */
function feature(b, ctx) {
  // A photo leads; a video follows the words, so the page's heading comes first.
  const media = b.embed ? html`<div class="program-reel">${reel(ctx, b.embed)}</div>` : b.photos?.length ? html`<div class="photo">${picture(ctx, b.photos[0], { sizes: "(max-width: 860px) calc(100vw - 2rem), 40rem", eager: b.heading === "h1" })}</div>` : "";
  const foot = b.primary || b.links?.length ? html`<div class="feature-foot cl-action-row">${b.primary ? html`<p class="feature-primary">${link(ctx, b.primary.href, b.primary.label, { class: "btn btn--big", icon: b.primary.icon || "arrow" })}</p>` : ""}${links(ctx, b.links)}</div>` : "";
  const rest = html`${paras(b.body)}
    ${b.facts?.length ? html`<dl class="facts">${b.facts.map((f) => html`<dt>${f.term}</dt><dd>${f.text}</dd>`)}</dl>` : ""}
    ${featureList(b, ctx)}
    ${b.note ? html`<p class="not-therapy">${b.note}</p>` : ""}`;
  /* The approved opening, chosen by the block's heroLayout ("k");
     a block with no heroLayout keeps the standing arrangement below,
     unchanged. */
  if (b.heroLayout === "k") {
    /* The approved opening: the welcome in a 53% column, the next meeting in
       its conversation bubble in a 40% column, and the one filled action
       under the welcome. The reading order is the mobile order at every
       width: heading, introduction, reassurance, meeting, action. An embed
       set on the block is not rendered in this opening; the reel stands as
       its own block below. */
    return html`<div class="wrap">
  <div class="pgk-main">
    ${kHeading(b)}
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${rest}
  </div>
  <aside class="pgk-bubble" aria-live="polite">${BUBBLE_STROKES}<span class="pgk-dots" aria-hidden="true">•••</span>${visitBubble(b, ctx)}</aside>
  <div class="pgk-foot">${kPrimary(b, ctx)}${b.links?.length ? links(ctx, b.links) : ""}</div>
</div>`;
  }
  return html`<div class="wrap">
  ${b.embed ? "" : media}
  <div class="cl-section">
    ${heading(b)}
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${firstVisit(b, ctx)}
    ${rest}
    ${foot}
  </div>
  ${b.embed ? media : ""}
</div>`;
}

function galleryEmpty(b, ctx) {
  const prog = b.upcoming ? programForEvents(b.upcoming.program, null) : null;
  if (prog?.comingSoon) return html`<p class="visit-notice">${ctx.t(prog.comingSoon)}</p>${prog.requestHref ? html`<p>${go(ctx, prog.requestHref, ctx.t(prog.requestLabel))}</p>` : ""}<p>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}</p>`;
  return html`<p class="visit-notice">${ctx.t("events.none")}</p><p>${go(ctx, "/join/email-list/#b-form-email-list", ctx.t("schedule.updates"), "mail")}</p>`;
}

function gallery(b, ctx) {
  /* The strip's first photo loads eagerly: lazy loading left the leading slide blank
     at desktop width long after the page settled (its AVIF only loaded and decoded
     once the strip neared the viewport), while the smaller mobile variant arrived in
     time. The remaining slides stay lazy — they sit off the track's edge. */
  const src = ctx.data.events;
  const stale = !!ctx.data.eventsState?.stale;
  const next = !stale && b.upcoming && src ? nextDated(src, ctx.today, b.upcoming.count || 2, b.upcoming.program, ctx.now) : [];
  return html`<div class="wrap">
  <div>
    ${heading(b)}
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${paras(b.body)}
    <div data-live="next">${stale ? unavailableEvents(ctx) : next.length ? html`<h3 class="sr-only">${b.upcoming.label || ctx.t("program.upcomingLabel")}</h3><ul class="next-list">${next.map((r) => {
      const p = dateParts(r.date, ctx.t);
      return html`<li${attrs({ class: eventClass("ev", r, ctx.now), "data-starts": r.startsAt, "data-ends": r.endsAt })}><div class="dateblock" aria-hidden="true"><span class="dow">${p.dow}</span> <span class="dom">${p.dom}</span> <span class="mon">${p.mon}</span></div><div><strong>${r.short}</strong> <span><span class="sr-only">${p.dowLong}, ${p.monLong} ${p.dom}, </span>${timeRange(r.start, r.end, ctx.t)}${r.place ? ` · ${r.place.name}` : ""}</span> ${eventTags(ctx, r)}</div></li>`;
    })}</ul>` : galleryEmpty(b, ctx)}</div>
    ${links(ctx, b.links)}
  </div>
  <div class="strip" data-strip>
    <div class="strip-track" tabindex="0" role="region" aria-label="${ctx.t("strip.trackLabel", { title: b.title })}">${b.photos.map((id, i) => html`<div><div class="photo">${picture(ctx, id, { sizes: "(max-width: 860px) 80vw, 30rem", eager: i === 0, priority: i === 0 ? "high" : null })}</div></div>`)}</div>
    <div class="strip-controls"><button type="button" data-strip-prev aria-label="${ctx.t("strip.prev")}">${ARROW_L}</button><div class="strip-dots">${b.photos.map((id, i) => html`<button${attrs({ type: "button", "data-strip-dot": true, "aria-label": ctx.t("carousel.dot", { n: i + 1 }), "aria-current": i === 0 ? "true" : null })}><span aria-hidden="true"></span></button>`)}</div><button type="button" data-strip-next aria-label="${ctx.t("strip.next")}">${ARROW_R}</button><span class="strip-count sr-only" data-strip-count aria-live="polite"></span></div>
  </div>
</div>`;
}

function topics(b, ctx) {
  // Shown open, the list keeps the id its fold had, so links to "<anchor>-details" still land on it.
  const list = html`<ol${attrs({ class: "topics", id: b.disclosure ? null : `${b.anchor || b.id}-details` })}>${b.topics.map((t) => html`<li><div><strong>${t.href ? link(ctx, t.href, t.term) : t.term}</strong>${t.text ? html`<p>${t.text}</p>` : ""}</div></li>`)}</ol>`;
  return html`<div class="wrap">
  <header>
    ${heading(b)}
    ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
    ${paras(b.body)}
  </header>
  ${b.photos?.length ? html`<div class="photo">${picture(ctx, b.photos[0], { sizes: "(max-width: 860px) calc(100vw - 2rem), 22rem" })}</div>` : ""}
  ${b.disclosure ? html`<details class="program-details" id="${b.anchor || b.id}-details"><summary>${b.disclosure}${PLUS}</summary>${list}</details>` : list}
  <div class="topics-foot">${b.primary ? link(ctx, b.primary.href, b.primary.label, { class: "btn", icon: "arrow" }) : ""}${(b.links || []).map((l) => go(ctx, l.href, l.label, l.icon || "arrow"))}</div>
</div>`;
}

const VARIANTS = { feature, gallery, topics };

export default {
  type: "program",
  label: "Program section",
  fields: { variant: "choice:feature|gallery|topics!", program: "choice:peer|craft|workshops!", heading: "choice:h1|h2", heroLayout: "choice:k", title: "text!", lead: "text", body: "paragraphs", list: "visitlist", facts: "termlist", note: "text", photos: "media[]", embed: "embed", links: "link[]", upcoming: "eventquery", topics: "termlist", disclosure: "text", primary: "link", boxed: "boolean" },
  data: ["events", "eventsState"],
  client: ["strip.js"],
  refresh: (b) => !!b.upcoming,
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    const v = VARIANTS[b.variant];
    if (!v) throw new Error(`${b.id}: unknown program variant ${b.variant}`);
    return html`<section class="program program--${b.variant}${b.heading === "h1" ? " is-page" : ""}${b.boxed ? " is-boxed" : ""}${b.heroLayout ? ` pg-hero-${b.heroLayout}` : ""} band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}" data-program="${b.program}">${v(b, ctx)}</section>`;
  },
};

/* Why a program block cannot be published, as a list of reasons: each variant names the
   fields its renderer reads unguarded, so a block missing them is refused here instead of
   throwing at render — topics reads its topics, feature and gallery read their photos
   (a feature may carry a video instead of a photo). */
export function programProblems(b) {
  const out = [];
  if (b.variant === "topics") {
    if (!Array.isArray(b.topics) || !b.topics.length) out.push(`${b.id}: a topics section needs topics`);
    else for (const [i, t] of b.topics.entries()) if (!t || typeof t.term !== "string" || !t.term.trim()) out.push(`${b.id}: topics[${i}] needs a term`);
  } else if (!b.photos?.length && !(b.variant === "feature" && (b.embed || b.heroLayout === "k"))) {
    /* Layout k's opening carries no photo or video by design — the meeting
       bubble is its second column — so it is exempt from the media rule. */
    out.push(`${b.id}: a ${b.variant} section needs photos${b.variant === "feature" ? " or a video" : ""}`);
  }
  return out;
}
