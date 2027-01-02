/* The resource list: Connect's resource records, one card each, with a row of topics and a search
   above them. The card is Connect's own Find a Resource card (repo/assets/js/app.js findCardHTML
   and findMoreHTML) drawn in this site's colours, so a student who has used one can use the other:
   the name, what it is, who it is for, a topic and two plain chips, one button, the phone number
   beside it in the contact row, and Additional Details. At the foot of every card, outside the collapsed
   details, stand its two report links (Report a Problem, Suggest an Update) as icon
   buttons on the Additional Details line, so a wrong fact on a card can be reported
   without opening anything first (UX placement audit Finding 2, 16 Nov 2026; the pair
   set beside the details as icons, 23 Nov 2026). The card's controls stand in the order they are seen — the
   button, the phone number, Additional Details, then the report links — so keyboard
   focus walks them in that same order.

   The button follows Connect's rules. Its label is the record's own unless that label is a phone
   number, starts with "Call", is longer than eighteen characters or is missing; then it says View
   Details. One rule more than Connect: the button always opens a web page here, so a label for a
   call, a text or an email ("Email Slow Food UW", "Text 988") says View Details too, and the
   number or address stays in the card. A record with no https address gets no button. There is
   never a call button.

   The page carries the first set of cards — the set the script's reveal shows first, safety
   resources never held back — and Additional Details opens in place on them. The whole list
   rides in a data file the build writes beside the page (resources-data.json, registered with
   ctx.defer), and the script fetches it when the visitor first opens, scrolls to, searches or
   filters the list — the site search's pattern (src/render/blocks/sitesearch.mjs); the cards in
   the file are drawn by the same resourceCard as the ones on the page, so a card is written
   once. Since PF-4 the script asks /api/resources first: the same held-back data drawn at
   request time from the catalogue as it stands (netlify/lib/resources-data.mjs), so the full
   list cannot lag the page's first screen until the next deploy; the build's file is the
   fallback when that answer cannot be had. The search and the topic row under it (Connect's order) appear only when
   src/client/resources.js runs; it also turns Additional Details into a dialog. The tools
   card stands still at the head of the list: the topics and the filter groups fold together
   behind the one Filters button, so the card is compact from first paint and the list's
   first cards stand on the first screen. The records
   come from a named source: content/fixtures/resources.json until Connect publishes a list a
   director has approved for the public site.

   A record may name where it comes from (EXPLORE-C-RESOURCE-FINDER): `source` holds a `kind`
   ("kb" for a UW–Madison KnowledgeBase article, "badger-supports" for one of the organisation's
   own), the `publisher`, the official `url`, a `status` and the review (`reviewedAt`,
   `reviewedBy`, a role and never a name). A card whose record names a source says so, with the
   publisher and the last reviewed date, and its button opens the source's official page. A
   record from outside the organisation's own list shows only while its status is "approved":
   approval is Connect's, and an unapproved record in the export is left out here, never shown
   unlabelled. A record with no source keeps the card it has always had. */

import { html, attrs } from "../html.mjs";
import { link, go } from "../context.mjs";
import { dateParts } from "../events.mjs";
import { icon } from "../icons.mjs";
import { picture } from "../media.mjs";

/* Connect's sixteen resource categories (netlify/lib/builtin-resources.mjs). A topic names one. */
export const CATEGORIES = [
  "mental_emotional_health", "food_essential_needs", "housing", "safety_survivor_support", "financial_support",
  "physical_health", "academic_learning", "identity_belonging", "navigation_general", "career_employment",
  "parenting_child_care", "legal_rights", "disability_access", "technology_access", "transportation", "research_creation",
];
const CAMPUS = ["on_campus", "madison_community", "national"];
const COST = { free: "free", free_or_covered: "covered", reduced_cost: "reduced", paid: "paid", varies: "varies", unknown: "unknown" };
const WHERE = { on_campus: "onCampus", madison_community: "madison", national: "national" };
/* Connect's ways to reach a resource (its modality), as the Access filter's options. */
const HOW = { in_person: "person", virtual: "online", phone: "phone", text: "text", chat: "text", email: "email" };
/* Connect's audiences for a resource (its `audience` list, which its export has always carried),
   as the Audience filter's options, in the order they are offered. A value outside this list is
   not offered and does not filter, the way an unmapped cost or modality does not. */
const AUDIENCE = { students: "students", undergraduates: "undergraduates", graduate_students: "graduateStudents", first_generation: "firstGeneration", international_students: "internationalStudents", lgbtqia_students: "lgbtqiaStudents", disabled_students: "disabledStudents", military_connected: "militaryConnected", survivors: "survivors", limited_income: "limitedIncome", alumni: "alumni", faculty_staff: "facultyStaff", general_public: "generalPublic" };
/* The filters under the topics, after Badger SPILL's and Connect's Resources page: within a group any pressed
   option matches; across groups every group must. An option no card carries is not offered. */
const FILTERS = [
  { id: "cost", label: "resources.filters.cost", options: ["free", "covered", "reduced", "paid", "varies"], key: (o) => `resources.cost.${o}` },
  { id: "where", label: "resources.filters.where", options: ["onCampus", "madison", "national"], key: (o) => `resources.where.${o}` },
  { id: "how", label: "resources.filters.how", options: ["person", "online", "phone", "text", "email"], key: (o) => `resources.how.${o}` },
  { id: "audience", label: "resources.filters.audience", options: Object.values(AUDIENCE), key: (o) => `resources.audience.${o}` },
];
const valuesOf = (r) => ({ cost: [COST[r.cost?.code]].filter(Boolean), where: [WHERE[r.location?.campus]].filter(Boolean), how: [...new Set([].concat(r.modality || []).map((m) => HOW[m]).filter(Boolean))], audience: [...new Set([].concat(r.audience || []).map((a) => AUDIENCE[a]).filter(Boolean))] });

/* How many cards the page itself carries; the rest ride in the data file. The script's
   reveal page (src/client/resources.js, PAGE), so the first view is one set on both sides. */
const PAGE = 12;

const KEYPAD = { A: 2, B: 2, C: 2, D: 3, E: 3, F: 3, G: 4, H: 4, I: 4, J: 5, K: 5, L: 5, M: 6, N: 6, O: 6, P: 7, Q: 7, R: 7, S: 7, T: 8, U: 8, V: 8, W: 9, X: 9, Y: 9, Z: 9 };

/* A number spelt in letters ("414-939-HOPE") dials each letter as its key; Connect's digits-only
   rule would dial six digits. */
export const tel = (phone) => "tel:" + String(phone).toUpperCase().replace(/[A-Z]/g, (c) => KEYPAD[c]).replace(/[^0-9+]/g, "");

function buttonLabel(action, ctx) {
  const l = String(action?.label || "").trim();
  if (!l || /^call\b/i.test(l) || /\d{3}[-.\s]?\d{3}[-.\s]?\d{4}/.test(l) || l.length > 18) return ctx.t("resources.view");
  if (["call", "text", "email"].includes(action.channel) || /^(text|email)\b/i.test(l)) return ctx.t("resources.view");
  return l;
}

/* Additional Details, as Connect builds it: no fact twice. A line is left out when, with case,
   punctuation and a leading "Label:" removed, it repeats one already shown or adds nothing to
   one (it is only the beginning of one already shown). A line that begins with one already
   shown and then says more is kept: the added words are new information. Two of
   Connect's rows stay out for the same reason (Explore redesign, 15 Nov 2026): the phone
   number already stands on the card as its footnote, and the cost note repeats the card's
   cost tag or restates it — the details hold what the card does not already say. */
function details(r, ctx) {
  const seen = [];
  const norm = (s) => String(s || "").toLowerCase().replace(/^[a-z][a-z ]{0,18}:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const fresh = (s) => {
    const n = norm(s);
    if (!n || seen.some((x) => n === x || x.startsWith(n))) return false;
    seen.push(n);
    return true;
  };
  const row = (key, value) => html`<p><b>${ctx.t(`resources.detail.${key}`)}</b> ${value}</p>`;
  fresh(r.summary);
  fresh(r.bestFor);
  const out = [];
  const email = r.contact?.email;
  if (r.nextStep && fresh(r.nextStep)) out.push(html`<p>${r.nextStep}</p>`);
  if (r.limitations && fresh(r.limitations)) out.push(html`<p>${r.limitations}</p>`);
  if (r.eligibility && fresh(r.eligibility)) out.push(row("who", r.eligibility));
  if (r.hours && fresh(r.hours)) out.push(row("hours", r.hours));
  if (r.location?.where && fresh(r.location.where)) out.push(row("where", r.location.where));
  if (email) out.push(row("email", html`<a href="mailto:${email}">${email}</a>`));
  return out;
}

/* The button's words. View Details on sixty cards would be sixty links a screen reader lists alike,
   so a reader also hears whose details they are (WCAG 2.4.4's best practice). */
function button(r, ctx) {
  const label = buttonLabel(r.action, ctx);
  return label === ctx.t("resources.view") ? html`${label}<span class="sr-only">: ${r.name}</span>` : label;
}

/* A report about one resource opens its form's page with the resource chosen by the address
   (?resource=, src/client/form.js). Each link is its icon on its own — a flag for a problem,
   a pencil for an update — and the words ride as the link's label and its tooltip, so a
   screen reader hears which resource, as with View Details, a pointer resting on the icon
   reads the same words, and the pair stands as two small actions, not two more lines of
   the card's text. */
function reportLink(ctx, form, r, label, ic) {
  const to = ctx.link(`/forms/${form}/`);
  const href = to.pending ? to.href : `${to.href}?resource=${encodeURIComponent(r.id)}`;
  const name = `${label}: ${r.name}`;
  return html`<a${attrs({ href, "aria-label": name, title: name, "data-pending": to.pending ? "" : null })}>${icon(ic, "res-report-ic")}</a>`;
}

/* The facts a card itself prints beyond its summary, its best-for line and its topics, as
   words for the site-wide index (src/render/search-index.mjs): the cost and where tags,
   and the Additional Details rows (the next step, the limitations, who it suits, its
   hours, where it is). The index carries them so the site search hears the same card the
   list's own search reads. A fact the card does not print is not carried: the record's
   languages and accessibility notes appear nowhere on the card, and the contact block
   stands outside a card's searchable words in the list's search too. The email row of
   the details is likewise left out — the index is for subjects, not addresses. */
export function resourceFacts(r, t) {
  const out = [];
  const cost = COST[r.cost?.code];
  if (cost && cost !== "unknown") out.push(t(`resources.cost.${cost}`));
  const where = WHERE[r.location?.campus];
  if (where) out.push(t(`resources.where.${where}`));
  for (const v of [r.nextStep, r.limitations, r.eligibility, r.hours, r.location?.where]) if (typeof v === "string" && v.trim()) out.push(v);
  return out;
}

/* Whether a record shows at all: one naming a source shows only under Connect's approval
   (EXPLORE-C). No source, no condition: the record is one of the list's own, as before. */
export const resourceVisible = (r) => {
  const s = r?.source;
  if (!s || typeof s !== "object") return true;
  if (s.status != null) return s.status === "approved";
  return s.kind == null || s.kind === "badger-supports";
};

/* The crisis line as the page band prints it (src/render/layout.mjs, supportLine): the
   Site settings sentence with its numbers linked. Empty when the band is off. */
function crisisLine(ctx) {
  const sl = ctx.site?.supportLine;
  if (!sl?.enabled || !sl.text) return "";
  let parts = [sl.text];
  for (const l of sl.links || []) {
    parts = parts.flatMap((p) => {
      if (typeof p !== "string") return [p];
      const i = p.indexOf(l.label);
      if (i < 0) return [p];
      return [p.slice(0, i), html`<a href="${l.href}">${l.label}</a>`, p.slice(i + l.label.length)];
    });
  }
  return parts;
}

const SOURCE_NAMES = { kb: "resources.source.kb", "badger-supports": "resources.source.badger" };

/* The source line on a card whose record names one: the source, the publisher when it adds
   anything, and the date the record was last reviewed. */
function sourceLine(r, ctx) {
  const s = r.source;
  if (!s || typeof s !== "object") return "";
  const name = SOURCE_NAMES[s.kind] ? ctx.t(SOURCE_NAMES[s.kind]) : (s.publisher || "");
  if (!name) return "";
  const pub = s.publisher && s.publisher !== name ? ` · ${s.publisher}` : "";
  const reviewed = s.reviewedAt ? ` · ${ctx.t("resources.reviewed", dateParts(s.reviewedAt, ctx.t))}` : "";
  return html`<p class="res-source"><span class="res-lead">${ctx.t("resources.source")}</span> ${name}${pub}${reviewed}</p>`;
}

/* One card, two draws. In the list the card is a catalogue entry: it carries the hooks the
   list's script reads (data-res and the filter values). Floated in a page's opening
   (pagehead.mjs) the same card is drawn with { float: true }: the same face, but no hooks —
   a record stands in the list once, in the list's order, and the opening's copies are not
   second entries in it. Before this the floated copies were full entries, so the page's
   cards began with the opening's three, out of the catalogue's order and twice over.
   The card's name is an h3 in a list under its block's h2. A card floated into a page
   head is also called with heading "h3": the page's h1 stands above it and the list's
   own h2 section title follows, so a featured name sits one level below that title;
   blocks.css styles .res-card h2 exactly as .res-card h3, so the card looks the same. */
export function resourceCard(r, ctx, topicOf, { float = false, heading = "h3" } = {}) {
  /* The card's one button is a visit to the resource's website, so it stands only for an
     https address: a record whose address is a phone number, an email or an http page
     keeps its card (and its phone link below), without a button that would open a
     non-web link. */
  const rawHref = r.source?.url || r.action?.url || r.url;
  const href = typeof rawHref === "string" && /^https:\/\//i.test(rawHref) ? rawHref: null;
  const phone = r.contact?.phone;
  const topic = topicOf.get(r.primaryCategory);
  const where = WHERE[r.location?.campus];
  const detailRows = details(r, ctx);
  const v = valuesOf(r);
  /* The card's other topics, after its primary one: quiet tags, so a card that sits in
     several topics says so without shouting in several colours. */
  const extraTopics = (r.categories || []).filter((c) => c !== r.primaryCategory && topicOf.get(c));
  return html`<li${attrs(float ? { class: "res-card" } : { class: "res-card", "data-res": r.id, "data-cat": r.primaryCategory || null, "data-cats": (r.categories || []).join(" "), "data-aka": r.aka || null, "data-cost": v.cost.join(" ") || null, "data-where": v.where.join(" ") || null, "data-how": v.how.join(" ") || null, "data-audience": v.audience.join(" ") || null })}>
    ${r.photo && ctx.media.has(r.photo) ? html`<div class="photo res-photo">${picture(ctx, r.photo, { sizes: "(max-width: 560px) calc(100vw - 2rem), 23rem" })}</div>` : ""}
    <${heading}>${r.name}</${heading}>
    ${r.summary ? html`<p class="res-what">${r.summary}</p>` : ""}
    ${r.bestFor ? html`<p class="res-fit"><span class="res-lead">${ctx.t("resources.fit")}</span> ${r.bestFor}</p>` : ""}
    ${sourceLine(r, ctx)}
    <p class="res-tags">${topic ? html`<span class="res-tag res-topic">${topic}</span>` : ""}${extraTopics.map((c) => html` <span class="res-tag res-tag--quiet">${topicOf.get(c)}</span>`)}${COST[r.cost?.code] && COST[r.cost.code] !== "unknown" ? html` <span class="res-tag">${ctx.t(`resources.cost.${COST[r.cost.code]}`)}</span>` : ""}${where ? html` <span class="res-tag">${ctx.t(`resources.where.${where}`)}</span>` : ""}</p>
    <div class="res-foot">
      <div class="res-contact">
        ${href ? link(ctx, href, button(r, ctx), { class: "btn res-go", icon: "out" }) : ""}
        ${phone ? html`<p class="res-tel"><a href="${tel(phone)}">${phone}</a></p>` : ""}
      </div>
      <div class="res-detail-row">
        ${detailRows.length ? html`<details class="res-more"><summary>${ctx.t("resources.more")}</summary><div class="res-more-body">${detailRows}</div></details>` : ""}
        <p class="res-report">${reportLink(ctx, "resource-problem", r, ctx.t("resources.report.problem"), "flag")}${reportLink(ctx, "resource-update", r, ctx.t("resources.report.update"), "pencil")}</p>
      </div>
    </div>
  </li>`;
}

export default {
  type: "resources",
  label: "Resource list",
  fields: { title: "text!", lead: "text", source: "source!", topics: "resourcetopics!", feedback: "paragraphs", feedbackLink: "link" },
  data: ["resources", "resourcesSample", "resourcesUpdated", "resourcesState"],
  client: "resources.js",
  analytics: "none",
  loading: "lazy",
  render(b, ctx) {
    const all = (ctx.data.resources || []).filter((r) => r && r.id && r.name && resourceVisible(r));
    if (!all.length) {
      /* An empty catalogue still registers its data payload: the data route
         answers from this registration, and without it the route 404s and the
         page's script falls back to the build's file, restoring cards the
         catalogue no longer holds. */
      ctx.defer({
        file: "resources-data.json",
        body: JSON.stringify({ schema: "bss.resources-data/2", total: 0, groups: [], entries: [] }) + "\n",
      });
      return html`<section class="resources band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap">
      <h2 id="${b.id}-h">${b.title}</h2>
      <p>${ctx.t(ctx.data.resourcesState?.stale ? "resources.unavailable" : "resources.empty")}</p>
      <p>${go(ctx, "mailto:directors@badgersupports.org", ctx.t("resources.contact"))}</p>
    </div></section>`;
    }
    const topics = (b.topics || []).filter((tp) => all.some((r) => (r.categories || []).includes(tp.category)));
    /* Q-1271 chunking (): the 16 topics in
       four labelled groups; labels are editor text keys. Any topic not in a
       group renders ungrouped after the groups, so a future topic stays
       visible. */
    const TOPIC_GROUPS = [
      { key: "essentials", label: ctx.t("resources.topics.group.essentials"), topics: ["basic-needs", "housing", "financial", "transportation"] },
      { key: "health", label: ctx.t("resources.topics.group.health"), topics: ["mental-health", "physical-health", "safety", "disability"] },
      { key: "study", label: ctx.t("resources.topics.group.study"), topics: ["academic", "career", "community", "research", "technology"] },
      { key: "help", label: ctx.t("resources.topics.group.help"), topics: ["student-assistance", "legal", "family-care"] },
    ];
    const topicOf = new Map(topics.map((tp) => [tp.category, tp.label]));
    const rank = (r) => { const i = CAMPUS.indexOf(r.location?.campus); return i < 0 ? CAMPUS.length : i; };
    const list = all.slice().sort((a, z) => rank(a) - rank(z) || a.name.localeCompare(z.name, "en"));
    const n = list.length;
    /* The first set the page itself carries: the set the script's reveal (src/client/
       resources.js, PAGE) shows first — the first PAGE in order, a safety resource never
       held back by the count. The whole list is held back for the script to fetch on first
       use, its cards drawn by the same resourceCard. */
    let seen = 0;
    const first = list.filter((r) => {
      if ((r.categories || []).includes("safety_survivor_support")) return true;
      seen++;
      return seen <= PAGE;
    });
    /* The catalogue rides in chunks, as the courses catalogue does (Q-1331): one
       file per topic group under resources-data/, holding that group's cards, and
       resources-data.json itself a slim index — every card's place in the order,
       its group, its filter values and the words of its name, its other names, its
       topics and its summary, once. The script fetches the index first and then
       only the group files the visitor's topic, filters or search actually reach;
       a card under two topic groups rides in both groups' files, as a course
       under two interests does. */
    const groupOf = (r) => {
      const cats = new Set(r.categories || []);
      const found = TOPIC_GROUPS.filter((g) => topics.some((tp) => cats.has(tp.category) && g.topics.includes(tp.id)));
      return found.length ? found.map((g) => g.key) : ["more"];
    };
    const groupIds = [...TOPIC_GROUPS.map((g) => g.key), "more"];
    const slimWords = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    for (const gid of groupIds) {
      const members = list.filter((r) => groupOf(r).includes(gid));
      if (!members.length) continue;
      ctx.defer({
        file: `resources-data/${gid}-data.json`,
        body: JSON.stringify({ schema: "bss.resources-group/1", group: gid, cards: members.map((r) => String(resourceCard(r, ctx, topicOf))) }) + "\n",
      });
    }
    ctx.defer({
      file: "resources-data.json",
      body: JSON.stringify({
        schema: "bss.resources-data/2",
        total: list.length,
        groups: groupIds.map((gid) => ({
          id: gid,
          file: `resources-data/${gid}-data.json`,
          topics: gid === "more" ? topics.filter((tp) => !TOPIC_GROUPS.some((g) => g.topics.includes(tp.id))).map((tp) => tp.id) : TOPIC_GROUPS.find((g) => g.key === gid).topics.filter((id) => topics.some((tp) => tp.id === id)),
          cards: list.filter((r) => groupOf(r).includes(gid)).map((r) => r.id),
        })).filter((g) => g.cards.length),
        entries: list.map((r) => {
          const v = valuesOf(r);
          return {
            id: r.id, g: groupOf(r), cats: (r.categories || []).filter((c) => topicOf.has(c)),
            cost: v.cost, where: v.where, how: v.how, audience: v.audience,
            name: r.name || "", aka: r.aka || "",
            hay: slimWords([r.name || "", r.aka || "", (r.categories || []).map((c) => topicOf.get(c) || "").join(" "), r.summary || "", r.bestFor || ""].join(" ")),
          };
        }),
      }) + "\n",
    });
    const updated = ctx.data.resourcesUpdated;
    const carried = Object.fromEntries(FILTERS.map((g) => [g.id, new Set(list.flatMap((r) => valuesOf(r)[g.id]))]));
    const groups = FILTERS.map((g) => ({ ...g, options: g.options.filter((o) => carried[g.id].has(o)) })).filter((g) => g.options.length);
    return html`<section class="resources band" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}" data-resources data-res-src="/api/resources" data-res-file="${ctx.path || ""}resources-data.json"><div class="wrap">
  <h2 id="${b.id}-h">${b.title}</h2>
  ${b.lead ? html`<p class="lead">${b.lead}</p>` : ""}
  ${ctx.data.resourcesState?.stale ? html`<p class="sample-note">${ctx.t("resources.stale")}</p>` : ""}
  ${ctx.data.resourcesSample ? html`<p class="sample-note">${ctx.data.resourcesSample}</p>` : ""}
  <div class="res-tools" data-res-tools hidden>
    <div class="res-search">
      <label for="${b.id}-q">${ctx.t("resources.search.label")}</label>
      <p class="res-hint" id="${b.id}-qh">${ctx.t("resources.search.hint")}</p>
      <div class="res-search-row">
        <div class="res-field">${icon("search", "res-field-ic")}<input id="${b.id}-q" type="search" autocomplete="off" spellcheck="false" aria-describedby="${b.id}-qh" data-res-q><button type="button" class="res-qclear" aria-label="${ctx.t("resources.search.clear")}" title="${ctx.t("resources.search.clear")}" data-res-clear hidden>${icon("close")}</button></div>
        ${topics.length || groups.length ? html`<button type="button" class="res-filter-toggle" aria-expanded="false" aria-controls="${b.id}-filters" data-res-ftoggle>${icon("sliders", "res-ftoggle-ic")}<span>${ctx.t("resources.filters.toggle")}</span><span class="res-fcount" data-res-fcount hidden></span></button>` : ""}
      </div>
    </div>
    ${topics.length || groups.length ? html`<div class="res-filters">
      <div class="res-filter-panel" id="${b.id}-filters" data-res-fpanel>
      ${topics.length ? html`<div class="res-fgroup res-fgroup--topics" role="group" aria-labelledby="${b.id}-f-topics"><p class="res-flabel" id="${b.id}-f-topics">${ctx.t("resources.topics.label")}</p>
      <div class="res-topics">
        <button type="button" class="res-topic-btn" aria-pressed="true" data-topic="">${ctx.t("resources.topics.all")}</button>
        ${TOPIC_GROUPS.map((g, gi) => { const gt = topics.filter((tp) => g.topics.includes(tp.id)); return gt.length ? html`<div class="res-tgroup" role="group" aria-labelledby="${b.id}-tg-${gi}"><p class="res-tgroup-label" id="${b.id}-tg-${gi}">${g.label}</p><div class="res-tgroup-btns">${gt.map((tp) => html`<button${attrs({ type: "button", class: "res-topic-btn", "aria-pressed": "false", "data-topic": tp.id, "data-category": tp.category, "data-aliases": (tp.aliases || []).join(" ") || null })}>${tp.label}</button>`)}</div></div>` : ""; })}
        ${topics.filter((tp) => !TOPIC_GROUPS.some((g) => g.topics.includes(tp.id))).map((tp) => html`<button${attrs({ type: "button", class: "res-topic-btn", "aria-pressed": "false", "data-topic": tp.id, "data-category": tp.category, "data-aliases": (tp.aliases || []).join(" ") || null })}>${tp.label}</button>`)}
      </div></div>` : ""}
      ${groups.map((g) => html`<div class="res-fgroup" role="group" aria-labelledby="${b.id}-f-${g.id}"><p class="res-flabel" id="${b.id}-f-${g.id}">${ctx.t(g.label)}</p><div class="res-fopts">${g.options.map((o) => html`<button type="button" class="res-topic-btn res-fopt" aria-pressed="false" data-fgroup="${g.id}" data-fopt="${o}">${ctx.t(g.key(o))}</button>`)}</div></div>`)}
      </div>
    </div>` : ""}
    <div class="res-active" data-res-active hidden><p class="res-active-label">${ctx.t("resources.active")}</p><ul class="res-chips" data-res-chips><li aria-hidden="true"><span class="res-chip res-chip-ph">&nbsp;</span></li></ul><button type="button" class="btn btn--quiet res-clearall" data-res-clearall>${ctx.t("resources.clearAll")}</button></div>
  </div>
  <div class="res-status" aria-live="polite"><p class="res-count" data-res-count tabindex="-1">${n === 1 ? ctx.t("resources.count.one") : ctx.t("resources.count.all", { n })}</p><p class="res-again" data-res-again hidden><button type="button" class="btn btn--quiet" data-res-retry>${ctx.t("resources.retry")}</button></p><p class="res-relaxed" data-res-relaxed hidden>${ctx.t("resources.relaxed")}</p></div>
  <ul class="res-list">${first.map((r) => resourceCard(r, ctx, topicOf))}</ul>
  <noscript><p class="res-noscript">${ctx.t("resources.noscript")}</p></noscript>
  <p class="res-more-row" data-res-more-row hidden><button type="button" class="btn res-more-btn" data-res-more>${ctx.t("resources.showMore")}</button></p>
  <div class="res-none" data-res-none hidden>
    <h3>${ctx.t("resources.none.title")}</h3>
    <p>${ctx.t("resources.none.body")}</p>
    ${topics.length ? html`<p class="res-none-topics-label">${ctx.t("resources.none.topics")}</p>
    <div class="res-none-topics">${topics.map((tp) => html`<button type="button" class="res-topic-btn" data-res-none-topic="${tp.id}">${tp.label}</button>`)}</div>` : ""}
    <p class="res-none-actions">${link(ctx, "/search/", ctx.t("resources.none.sitesearch"), { class: "btn btn--quiet", attrs: { "data-res-none-search": "" } })}${link(ctx, "/forms/resource-suggestion/", ctx.t("resources.report.suggest"), { class: "btn btn--quiet" })}<button type="button" class="btn btn--quiet" data-res-reset>${ctx.t("resources.none.reset")}</button></p>
    <p class="res-crisis-line">${crisisLine(ctx)}</p>
  </div>
  <div class="res-closing">
    <p class="res-scope">${ctx.t("resources.scope")}${updated ? html` <span class="res-updated">${ctx.t("resources.updated", dateParts(updated, ctx.t))}</span>` : ""}</p>
    <p class="res-suggest">${link(ctx, "/forms/resource-suggestion/", ctx.t("resources.report.suggest"), { class: "btn" })}</p>
    ${(b.feedback || []).map((p) => html`<p>${p}</p>`)}
    ${b.feedbackLink ? html`<p class="res-feedback-link">${link(ctx, b.feedbackLink.href, b.feedbackLink.label, { class: "btn btn--quiet" })}</p>` : ""}
  </div>
  <dialog class="res-dialog" aria-labelledby="${b.id}-dh" data-res-dialog>
    <div class="res-dialog-head"><p class="res-dialog-title" id="${b.id}-dh" data-res-dtitle></p><button type="button" class="btn btn--quiet res-close" data-res-close>${ctx.t("resources.close")}</button></div>
    <div class="res-dialog-body" data-res-dbody></div>
  </dialog>
</div></section>`;
  },
};

/* Why a resource list cannot be published, as a list of reasons. */
export function resourceProblems(b) {
  const out = [];
  const ids = new Set();
  const cats = new Set();
  if (!Array.isArray(b.topics) || !b.topics.length) return [`${b.id}: a resource list needs its topics`];
  for (const [i, tp] of b.topics.entries()) {
    const at = `${b.id}: topics[${i}]`;
    if (!tp || typeof tp !== "object") { out.push(`${at}: a topic is an object`); continue; }
    /* The aliases' shape is settled before they are spread into the id list: a value that
       is not a list would spread as its characters (a string) or throw (anything else),
       and the renderer joins the same list into the chip's data-aliases. */
    if (tp.aliases != null && !Array.isArray(tp.aliases)) out.push(`${at}: aliases are a list`);
    const aliases = Array.isArray(tp.aliases) ? tp.aliases : [];
    for (const id of [tp.id, ...aliases]) {
      if (!/^[a-z][a-z0-9-]{1,40}$/.test(id || "")) out.push(`${at}: "${id}" must be lower-case letters, digits and hyphens (it is the topic's web address)`);
      else if (ids.has(id)) out.push(`${at}: "${id}" names two topics`);
      ids.add(id);
    }
    if (typeof tp.label !== "string" || !tp.label.trim()) out.push(`${at}: a topic needs a label`);
    if (!CATEGORIES.includes(tp.category)) out.push(`${at}: category must be one of ${CATEGORIES.join(", ")}`);
    else if (cats.has(tp.category)) out.push(`${at}: two topics name ${tp.category}`);
    cats.add(tp.category);
  }
  return out;
}
