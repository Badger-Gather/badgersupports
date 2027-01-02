/* The "For AI Agents" guide: one page of finished copy with a jump list and
   addressed sections, so a reader (or a tool fetching the page) can take one
   section by its fragment. The words are the page's own content, written
   with the copy's two marks — **bold** lead-ins and [label](address) links —
   and rendered as strong text and ordinary links; nothing else in the words
   is read as markup.
 *
 * Two sections carry current information instead of fixed words:
 *   - the schedule section (insert: "schedule") summarises the published
 *     event projection through src/render/guide-schedule.mjs, or, where the
 *     page's `now` field names a resolved state, prints that state: a
 *     confirmed break with its restart day, or the schedule-unavailable
 *     line. A feed that cannot be read is never drawn as an empty list.
 *   - the leadership section (insert: "recruiting") prints the volunteer and
 *     student staff application statuses independently, from the same
 *     served form definitions the application pages use, so a closed form
 *     and a closed guide status cannot disagree. An application is linked
 *     only while its form is open.
 *
 * The block's own fixed words — headings, statuses, the break and
 * unavailable lines — come from the text store (the guide.* keys), never
 * from literals here, so they stay editable like every other renderer's. */

import { html } from "../html.mjs";
import { link } from "../context.mjs";
import { applyHref, trackForForm } from "../../shared/apply-track.mjs";
import { dateParts, timeRange } from "../events.mjs";
import { guideSchedule } from "../guide-schedule.mjs";

const MARKS = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https:\/\/[^\s<>"]*[^\s<>".,;:!?)])/g;

/* One line of the copy as HTML: **words** become strong, [words](address)
   become a link drawn the site's ordinary way, a bare web address becomes a
   link showing the address itself (the syllabus line), and the rest is
   plain text. */
function md(ctx, text) {
  const parts = [];
  let at = 0;
  for (const m of String(text).matchAll(MARKS)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    if (m[1] !== undefined) parts.push(html`<strong>${m[1]}</strong>`);
    else if (m[2] !== undefined) parts.push(link(ctx, m[3], m[2]));
    else parts.push(link(ctx, m[4], m[4]));
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const paras = (ctx, lines) => (lines || []).map((p) => html`<p>${md(ctx, p)}</p>`);
const bullets = (ctx, lines) => (lines?.length ? html`<ul class="guide-list">${lines.map((p) => html`<li>${md(ctx, p)}</li>`)}</ul>` : "");

/* "{weekday, month, day, year}" for a YYYY-MM-DD date, from the date itself. */
function longDate(ctx, date) {
  const p = dateParts(date, ctx.t);
  return `${p.dowLong}, ${p.monLong} ${p.dom}, ${p.year}`;
}

/* One schedule row in the brief's pattern: the title linked to its most
   specific public source, then the day, the Central time and the room;
   under it, only the audience, cost and registration words the record
   itself carries, each omitted when the record does not carry it. */
function rowHtml(ctx, r) {
  const p = dateParts(r.date, ctx.t);
  const when = timeRange(r.start, r.end, ctx.t);
  const place = r.place ? [r.place.name, r.place.detail].filter(Boolean).join(", ") : null;
  const facts = [r.audienceText, r.cost, r.registration].filter(Boolean);
  const title = r.href ? link(ctx, r.href, r.title) : r.title;
  return html`<li class="guide-row"><span class="guide-row-line">${title} · <time datetime="${r.date}">${p.dowLong}, ${p.monLong} ${p.dom}, ${p.year}</time> · ${when} ${ctx.t("guide.row.central")}${place ? ` · ${place}` : ""}</span>${facts.length ? html`<span class="guide-row-facts">${facts.join(" · ")}</span>` : ""}</li>`;
}

function scheduleHtml(b, ctx) {
  const now = b.now || { peer: { mode: "feed" }, events: { mode: "feed" }, training: { mode: "feed" } };
  const feed = now.peer?.mode === "feed" || now.events?.mode === "feed" || now.training?.mode === "feed" ? guideSchedule(ctx.data.events, ctx.today) : null;
  const cat = (name, headingKey, emptyKey) => {
    const c = now[name] || { mode: "feed" };
    let body;
    if (c.mode === "unavailable") body = html`<p>${ctx.t("guide.schedule.unavailable")}</p>`;
    else if (c.mode === "break") body = html`<p><span data-text-template="guide.break.resume">${ctx.t("guide.break.resume", { date: longDate(ctx, c.resume) })}</span></p>`;
    else {
      const got = feed[name];
      if (name === "peer" && got.break) body = got.break.back
        ? html`<p><span data-text-template="guide.break.resume">${ctx.t("guide.break.resume", { date: longDate(ctx, got.break.back) })}</span></p>`
        : html`<p>${ctx.t("guide.break.pending")}</p>`;
      else if (got.rows.length) body = html`<ul class="guide-rows">${got.rows.map((r) => rowHtml(ctx, r))}</ul>`;
      else body = html`<p>${ctx.t(emptyKey)}</p>`;
    }
    return html`<h3>${ctx.t(headingKey)}</h3>${body}`;
  };
  return html`${cat("peer", "guide.schedule.peerHeading", "guide.schedule.peerEmpty")}${cat("events", "guide.schedule.eventsHeading", "guide.schedule.eventsEmpty")}${cat("training", "guide.schedule.trainingHeading", "guide.schedule.trainingEmpty")}`;
}

/* One application's status, from its served form definition: open only
   while the form itself is open (the build serves a form closed once its
   intake window has passed), with its verified deadline when it has one. */
function statusHtml(ctx, form, keys) {
  if (!form) return html`<p>${ctx.t("guide.apps.unavailable")}</p>`;
  if (form.state !== "open") return html`<p>${ctx.t(keys.closed)}</p>`;
  const closes = form.intakeWindow?.closesAt;
  const deadline = closes ? (() => { const p = dateParts(closes.slice(0, 10), ctx.t); return `${p.monLong} ${p.dom}, ${p.year} at ${timeRange(closes.slice(11), null, ctx.t)}`; })() : null;
  const open = ctx.t(keys.open);
  /* Both applications live at the one application route now; the guide names the
     application's own track there, as every other link to it does. */
  const track = trackForForm(form.key);
  return html`<p>${deadline ? ctx.t("guide.apps.openThrough", { open, deadline }) : ctx.t("guide.apps.openPlain", { open })}</p><p>${link(ctx, track ? applyHref(track) : `/forms/${form.key}/`, ctx.t(keys.apply))}</p>`;
}

function recruitingHtml(ctx) {
  const forms = ctx.data.forms || {};
  return html`<h3>${ctx.t("guide.apps.volunteerHeading")}</h3>${statusHtml(ctx, forms["volunteer-application"], { open: "guide.apps.volunteerOpen", closed: "guide.apps.volunteerClosed", apply: "guide.apps.volunteerApply" })}<h3>${ctx.t("guide.apps.staffHeading")}</h3>${statusHtml(ctx, forms["staff-application"], { open: "guide.apps.staffOpen", closed: "guide.apps.staffClosed", apply: "guide.apps.staffApply" })}`;
}

export default {
  type: "guide",
  label: "Guide page",
  fields: { title: "text!", intro: "paragraphs!", links: "link[]", after: "paragraphs", jump: "link[]", now: "schedule", sections: "sections!" },
  data: ["events", "forms"],
  styles: "guide.css",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    return html`<section class="guide band" data-block="${b.id}"><div class="wrap">
  <h1>${b.title}</h1>
  ${paras(ctx, b.intro)}
  ${b.links?.length ? html`<p class="guide-toplinks">${b.links.map((l, i) => html`${i ? " · " : ""}${link(ctx, l.href, l.label)}`)}</p>` : ""}
  ${paras(ctx, b.after)}
  ${b.jump?.length ? html`<nav class="guide-jump" aria-label="${ctx.t("guide.onThisPage")}"><ul class="more-links">${b.jump.map((l) => html`<li>${link(ctx, l.href, l.label)}</li>`)}</ul></nav>` : ""}
</div></section>
${(b.sections || []).map((s) => html`<section class="guide-sec band" id="${s.anchor}" aria-labelledby="${b.id}-${s.anchor}-h" data-block="${b.id}-${s.anchor}"><div class="wrap">
  <h2 id="${b.id}-${s.anchor}-h">${s.title}</h2>
  ${paras(ctx, s.lead)}${s.insert === "schedule" ? scheduleHtml(b, ctx) : ""}${s.insert === "recruiting" ? recruitingHtml(ctx) : ""}${paras(ctx, s.body)}${bullets(ctx, s.bullets)}${paras(ctx, s.after)}
</div></section>`)}`;
  },
};
