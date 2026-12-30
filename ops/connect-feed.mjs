/* Connect's public lists, read at build time: the events a director made public and the resources a
 * director approved. The production build reads these in place of the hand-typed fixtures, so the
 * published site shows what Connect holds on the day it was built.
 *
 * Signed calls (netlify/lib/connect.mjs, the same signature the forms use):
 *   publicEvents          { events, weekly } from today to 56 days ahead, and `recent`, the last few that
 *                         have ended, once Connect sends it (Exchange PUBLIC-EVENTS-RECENT-2026-10-23)
 *   publicResourceExport  { resources, sourceUpdatedAt }
 *   publicTeam            { people }: the profiles members made public themselves (bss.team/1;
 *                         Exchange PUBLIC-TEAM-PROFILES-2026-10-30)
 *   publicWallNotes       { notes }: Wall of Support notes a moderator approved (bss.wall/1;
 *                         Exchange PUBLIC-WALL-OF-SUPPORT-2026-10-30)
 * The first two carry only what a director ticked in Admin › Resources › Public Website List, and never a
 * description, a contact, who an event is for, volunteers or sign-ups.
 *
 * The last two are read only when `exports` in content/connect-feed.json turns them on. Connect answers an
 * action it does not have exactly as it answers a refused one ("Unknown action."), so the build cannot tell
 * "not built yet" from "refused"; with one turned on, a refusal builds nothing, as it does for events.
 *
 * Configuration is environment only, as for the forms:
 *   CONNECT_URL, PUBLIC_SITE_SERVICE_KEY_ID, PUBLIC_SITE_SERVICE_SECRET (32 characters or more)
 * The sign-in secret is not needed here.
 *
 * How an event becomes a row on this site is content/connect-feed.json: its type names the program,
 * words in its title name a series (a page's own events, such as Dogs on Call), and words in its
 * room name one of content/places. Every public event is something people attend (owner, 20 Oct
 * 2026), so every one is a drop-in. Connect's `full` is left out: sign-ups are the team's, so a full
 * event is one with enough volunteers, which says nothing to someone deciding whether to come.
 */

import fs from "node:fs";
import path from "node:path";
import { call, connectUrlAllowed, serviceConfig } from "../netlify/lib/connect.mjs";
import { addDays } from "../src/render/events.mjs";
import { chicagoDate } from "../src/render/context.mjs";
import { validChicagoInstant } from "../src/shared/chicago-time.mjs";
import { photoProblems } from "../src/render/media.mjs";
import { canonicalPlaceName } from "../src/shared/place-names.mjs";
import { TEAM_SCHEMA, GROUPS, publicTeamOrder } from "../src/render/team.mjs";

export const FEED_SCHEMA = "bss.connect-feed/1";
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// An event id becomes a file name (`calendar/connect-<id>.ics`) and a calendar UID, so it must fit the live
// calendar route, /api/calendar/[A-Za-z0-9_-]{1,120}.ics, after the 8 characters of "connect-".
const EVENT_ID = /^[A-Za-z0-9_-]{1,112}$/;
// A weekly identity is prefixed "connect-weekly-" (15 characters) before it reaches the same
// route, so a weekly id may use at most 105 characters for the identity to fit the route's 120.
const WEEKLY_ID = /^[A-Za-z0-9_-]{1,105}$/;
// The longest run an event's endDate is believed for; past it the event shows on its first day only.
export const LONGEST_DAYS = 14;
export const TEAM_EXPORT = "bss.team/1";
export const WALL_EXPORT = "bss.wall/1";
// A Wall note longer than this is left out whole, never cut.
export const WALL_NOTE_MAX = 280;
// The only fields of a public profile that reach this site. Anything else Connect sends is dropped unread,
// so a field Connect adds later reaches no page until it is named here.
const PROFILE_FIELDS = ["id", "slug", "name", "pronouns", "classYear", "title", "role", "group", "bio", "contact"];

/* A build run on the laptop never gets the key as Netlify holds it: Netlify hands it a short stand-in for every
   secret, and that stand-in wins over a variable of the same name (measured 23 Oct 2026). So the owner's publish
   file passes the key as PUBLISH_SERVICE_SECRET, a name Netlify does not hold, and it wins here. */
const buildEnv = (env) => (env.PUBLISH_SERVICE_SECRET ? { ...env, PUBLIC_SITE_SERVICE_SECRET: env.PUBLISH_SERVICE_SECRET } : env);

/* Connect's address and key from the environment, or null when any is missing. */
export const feedConfig = (env = process.env) => serviceConfig(buildEnv(env));

/* Which of the three serviceConfig needs is missing or malformed, by name only: a value is never shown. */
export function feedConfigGaps(given = process.env) {
  const env = buildEnv(given);
  const out = [];
  const url = String(env.CONNECT_URL || "");
  if (!connectUrlAllowed(url.replace(/\/+$/, ""))) out.push(url ? "CONNECT_URL is not an address such as https://connect.example.org" : "CONNECT_URL is missing");
  if (!env.PUBLIC_SITE_SERVICE_KEY_ID) out.push("PUBLIC_SITE_SERVICE_KEY_ID is missing");
  const secret = String(env.PUBLIC_SITE_SERVICE_SECRET || "");
  const hint = given.PUBLISH_SERVICE_SECRET ? "" : " (on the laptop the publish file passes it as PUBLISH_SERVICE_SECRET)";
  if (secret.length < 32) out.push(`PUBLIC_SITE_SERVICE_SECRET is ${secret ? "shorter than 32 characters" : "missing"}${hint}`);
  return out;
}

export function readFeedRules(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "content/connect-feed.json"), "utf8"));
}

/* What is wrong with the rules file, as sentences. */
export function feedRuleProblems(rules, places) {
  const out = [];
  if (rules?.schema !== FEED_SCHEMA) return [`schema is ${FEED_SCHEMA}`];
  for (const [type, t] of Object.entries(rules.types || {})) if (!["peer", "craft", "workshops", "other"].includes(t?.program)) out.push(`types.${type}: program is peer, craft, workshops or other`);
  const ids = new Set();
  for (const s of rules.series || []) {
    if (!/^[a-z0-9-]+$/.test(s?.id || "") || ids.has(s.id)) out.push(`series: each has its own id, in lower case`);
    ids.add(s?.id);
    if (!Array.isArray(s?.words) || !s.words.length || s.words.some((w) => typeof w !== "string")) out.push(`series ${s?.id}: needs words to match in an event's title`);
  }
  if (rules.weekly?.place && !places[rules.weekly.place]) out.push(`weekly.place "${rules.weekly.place}" is not a room in content/places/`);
  for (const r of rules.rooms || []) if (!places[r?.place]) out.push(`rooms: "${r?.place}" is not a room in content/places/`);
  const ex = rules.exports;
  if (ex !== undefined && (!ex || typeof ex !== "object" || Array.isArray(ex))) out.push("exports: team and wall, each true or false");
  else for (const [k, v] of Object.entries(ex || {})) if (k !== "review" && (!["team", "wall"].includes(k) || typeof v !== "boolean")) out.push(`exports.${k}: only team and wall, each true or false`);
  return out;
}

export const seriesIds = (rules) => (rules.series || []).map((s) => s.id);

/* Lower case, accents off, anything not a letter or digit a single space. */
export const words = (s) => ` ${String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/* The room the words name, by the longest phrase found whole in them, or null. */
export function roomFor(rules, room) {
  const w = words(room);
  let best = null;
  for (const r of rules.rooms || []) for (const phrase of r.words || []) {
    const p = words(phrase);
    if (p.trim() && w.includes(p) && (!best || p.length > best.len)) best = { place: r.place, len: p.length };
  }
  return best?.place || null;
}

function seriesFor(rules, title) {
  const w = words(title);
  return (rules.series || []).find((s) => (Array.isArray(s.words) ? s.words : []).some((p) => w.includes(words(p)))) || null;
}

/* Connect's two lists as the site's event source (src/render/events.mjs): recurring rows from the
   weekly groups, dated rows from the events. Words that name no room become a place of their own,
   shown unlinked under the full form of its name (src/shared/place-names.mjs). Returns { events, dropped, unnamed }, `dropped` naming each event left out and why, and `unnamed` each
   event type the rules do not name, sorted by type, with the events of that type and the program each was shown as. */
/* The stretches a weekly group does not meet at all (Connect's `breaks`, Q-1505/Q-1506).
   A range is believed only when both days are dates in shape and the last is not before
   the first; anything else is left behind, the way a malformed skipped date is. The label
   is the group's own words for the stretch, capped the way Connect caps it. A Connect
   that does not send breaks sends none, and nothing here changes. */
const breaksFor = (w) => (Array.isArray(w?.breaks) ? w.breaks : [])
  .map((b) => (b && DAY.test(b.from || "") && DAY.test(b.until || "") && b.until >= b.from
    ? { from: b.from, until: b.until, ...(typeof b.label === "string" && b.label.trim() ? { label: b.label.trim().slice(0, 60) } : {}) }
    : null))
  .filter(Boolean)
  .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  .slice(0, 12);

export function mapEvents(reply, rules) {
  const recurring = [];
  const dated = [];
  const dropped = [];
  const unknown = new Map(); // event type -> program -> event ids, for the types the rules do not name
  const rooms = {};
  const placeFor = (room, fallback) => {
    const id = roomFor(rules, room);
    if (id) return id;
    const text = canonicalPlaceName(String(room || "").trim());
    if (!text) return fallback || null;
    const key = `connect-room:${words(text).trim().replace(/ /g, "-")}`;
    rooms[key] = { name: text.slice(0, 120), detail: "", href: null };
    return key;
  };
  const wk = rules.weekly || {};
  for (const w of reply.weekly || []) {
    if (!Number.isInteger(w?.weekday) || w.weekday < 0 || w.weekday > 6 || !HM.test(w.start || "")) { dropped.push(`weekly ${w?.id || "?"}: no weekday or start time`); continue; }
    // A weekly id becomes a file name too (`calendar/connect-weekly-<id>.ics`), so it takes the same
    // allowlist as a dated id above: anything else is left out, never written outside the calendar folder.
    if (!WEEKLY_ID.test(String(w.id || ""))) { dropped.push(`weekly ${JSON.stringify(String(w.id || "?").slice(0, 40))}: id is not letters, digits, - or _ within the length the calendar route accepts`); continue; }
    recurring.push({
      id: `connect-weekly-${w.id}`, program: wk.program || "peer", title: wk.title || w.title || "Peer support group",
      weekday: w.weekday, start: w.start, ...(HM.test(w.end || "") ? { end: w.end } : {}),
      place: placeFor(w.room, wk.place), signup: "none",
      ...(w.from ? { from: w.from } : {}), ...(w.until ? { until: w.until } : {}), ...(w.skip?.length ? { skip: w.skip } : {}),
      ...(breaksFor(w).length ? { breaks: breaksFor(w) } : {}),
      ...(wk.href ? { href: wk.href } : {}),
    });
  }
  // `recent` is the last few public events that have ended, newest first, for a page's "Recent" list
  // (Exchange PUBLIC-EVENTS-RECENT-2026-10-23). A Connect that does not send it leaves those lists empty.
  const seen = new Set();
  const recent = (Array.isArray(reply.recent) ? reply.recent : []).map((e) => ({ e, past: true }));
  // These types never appear on the public website, whatever Connect sends: Student Supporter
  // Training is for accepted supporters, and meetings are staff meetings.
  const neverPublic = new Set(["sstraining", "meeting"]);
  for (const { e, past } of [...(reply.events || []).map((e) => ({ e, past: false })), ...recent]) {
    if (!e?.id || !e.title || !DAY.test(e.date || "")) { dropped.push(`event ${e?.id || "?"}: no id, title or date`); continue; }
    if (!EVENT_ID.test(String(e.id))) { dropped.push(`event ${JSON.stringify(String(e.id).slice(0, 40))} (${e.date}): id is not letters, digits, - or _`); continue; }
    if (seen.has(e.id)) { dropped.push(`event ${e.id} (${e.date}): listed twice`); continue; }
    if (past && DAY.test(reply.today || "") && e.date >= reply.today) { dropped.push(`event ${e.id} (${e.date}): listed as recent but not before today`); continue; }
    if (neverPublic.has(e.type)) { dropped.push(`event ${e.id} (${e.date}): type "${e.type}" never appears on the public website`); continue; }
    // The last day of an event that runs over several days. An end before the start, or more than LONGEST_DAYS
    // on, is not believed: the event shows on its first day and the build names it.
    let endDate = null;
    if (DAY.test(e.endDate || "") && e.endDate > e.date) {
      if (e.endDate <= addDays(e.date, LONGEST_DAYS)) endDate = e.endDate;
      else dropped.push(`event ${e.id} (${e.date}): end date ${e.endDate} is more than ${LONGEST_DAYS} days on, so it shows on its first day only`);
    } else if (DAY.test(e.endDate || "") && e.endDate < e.date) dropped.push(`event ${e.id} (${e.date}): end date ${e.endDate} is before it starts, so it shows on its first day only`);
    if (past && DAY.test(reply.today || "") && (endDate || e.date) >= reply.today) { dropped.push(`event ${e.id} (${e.date}): listed as recent but not over before today`); continue; }
    // A row needs a start time to sit in the timetable; an event saved without one is left out.
    if (!HM.test(e.start || "")) { dropped.push(`event ${e.id} (${e.date}): no start time`); continue; }
    seen.add(e.id);
    const typeRule = rules.types && Object.hasOwn(rules.types, e.type) ? rules.types[e.type] : undefined;
    const t = typeRule || { program: rules.otherProgram || "other" };
    const s = seriesFor(rules, e.title);
    if (!typeRule) {
      const type = e.type ? String(e.type).slice(0, 40) : "(no type)";
      const shown = unknown.get(type) || new Map();
      const program = s?.program || t.program;
      shown.set(program, [...(shown.get(program) || []), String(e.id)]);
      unknown.set(type, shown);
    }
    const href = s?.href || t.href || null;
    dated.push({
      id: `connect-${e.id}`, program: s?.program || t.program, ...(s ? { series: s.id } : {}),
      title: String(e.title).slice(0, 160), short: String(e.short || e.title).slice(0, 160),
      ...(typeof e.note === "string" && e.note.trim() ? { note: String(e.note).slice(0, 300) } : {}),
      ...(typeof e.tagline === "string" && e.tagline.trim() ? { tagline: String(e.tagline).slice(0, 160) } : {}),
      ...(["cancelled", "changed", "moved"].includes(e.status) ? { status: e.status } : {}),
      date: e.date, ...(endDate ? { endDate } : {}), start: e.start, ...(HM.test(e.end || "") ? { end: e.end } : {}),
      ...(validChicagoInstant(e.startUtc, e.date, e.start) ? { startUtc: e.startUtc } : {}),
      ...(validChicagoInstant(e.endUtc, endDate || e.date, e.end) ? { endUtc: e.endUtc } : {}),
      place: placeFor(e.room, null), signup: "none", ...(href ? { href } : {}),
    });
  }
  const unnamed = [...unknown].sort(([a], [b]) => a.localeCompare(b)).map(([type, shown]) => ({ type, shown: [...shown].map(([program, events]) => ({ program, events })) }));
  return { events: { schema: "bss.events-fixture/1", fixture: false, source: "connect", timezone: reply.tz || "America/Chicago", recurring, dated, rooms }, dropped, unnamed };
}

/* The resource footer needs a calendar day. Connect sends a timestamp; keep date-only values as
   written, and put instants on their Chicago day. Unknown optional metadata leaves the date off. */
function resourceDay(value) {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00Z`);
  if (!DAY.test(day) || !Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return null;
  if (value === day) return day;
  // An instant needs its own offset; never interpret it in the build machine's timezone.
  if (!/^T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value.slice(10))) return null;
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? chicagoDate(instant) : null;
}

/* Connect's approved resources, in the fixture's shape (Connect projects them as the fixture does). */
export function mapResources(reply) {
  const resources = Array.isArray(reply.resources) ? reply.resources.filter((r) => r && r.id && r.name) : [];
  return { schema: "bss.resources-fixture/1", fixture: false, source: "connect", sourceUpdatedAt: resourceDay(reply.sourceUpdatedAt), resources };
}

/* Connect's public team export in the site's team shape (src/render/team.mjs). A person comes only from
   their own profile: one Connect marks published, carrying PROFILE_FIELDS and a photo Connect serves,
   nothing else. A profile not marked published is left out and named; any other field is dropped and named
   by its key, never its value. */
export function mapTeam(reply) {
  const people = [], dropped = [], ids = new Set(), slugs = new Set();
  for (const p of Array.isArray(reply?.people) ? reply.people : []) {
    const at = typeof p?.id === "string" && p.id ? p.id : "?";
    if (!p || typeof p !== "object" || p.published !== true) { dropped.push(`profile ${at}: not marked published`); continue; }
    if (typeof p.id !== "string" || typeof p.slug !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(p.id || "") || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug || "") || ids.has(p.id) || slugs.has(p.slug) || !GROUPS.includes(p.group)) {
      dropped.push(`profile ${at}: invalid or duplicate identity`); continue;
    }
    ids.add(p.id); slugs.add(p.slug);
    const person = { published: true, id: p.id, slug: p.slug, name: "", title: "", role: "", bio: [] };
    for (const k of PROFILE_FIELDS) if (typeof p[k] === "string") person[k] = p[k].trim();
    person.group = p.group;
    const order = publicTeamOrder(p.order);
    if (order !== null) person.order = order;
    else if (Object.hasOwn(p, "order")) dropped.push(`profile ${at}: invalid public order omitted`);
    person.bio = Array.isArray(p.bio) ? p.bio.filter(x => typeof x === "string").map(x => x.trim()).filter(Boolean) : [];
    if (person.contact && !/@(badgersupports\.org|wisc\.edu|example\.org|example\.com)$/.test(person.contact)) {
      delete person.contact; dropped.push(`profile ${at}: invalid public contact omitted`);
    }
    if (p.photo != null) {
      if (typeof p.photo?.url === "string" && !photoProblems({ link: p.photo.url }, { production: true }).length) person.photo = { link: p.photo.url, ...(typeof p.photo.alt === "string" && p.photo.alt.trim() ? { alt: p.photo.alt.trim() } : {}) };
      else dropped.push(`profile ${at}: photo has no approved url, so none is shown`);
    }
    // Compatibility aliases are public addresses only, never arbitrary account fields.
    if (Array.isArray(p.aliases)) person.aliases = [...new Set(p.aliases.filter(a => typeof a === "string" && a.length <= 400 && /^\/about\/our-team\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(a)))];
    const extra = Object.keys(p).filter(k => k !== "published" && k !== "photo" && k !== "aliases" && k !== "order" && !PROFILE_FIELDS.includes(k)).sort();
    if (extra.length) dropped.push(`profile ${at}: ignored ${extra.join(", ")}`);
    people.push(person);
  }
  return { team: { schema: TEAM_SCHEMA, fixture: false, source: "connect", people }, dropped };
}

/* Connect's approved Wall of Support notes as the wall block's list of words. Only the words cross: a note's
   id, approval time or anything else never reaches a page. A note with no words, longer than WALL_NOTE_MAX,
   or repeating an id or the words of one already taken is left out and named by its id. */
export function mapWall(reply) {
  const notes = [];
  const dropped = [];
  const ids = new Set();
  const texts = new Set();
  for (const n of Array.isArray(reply?.notes) ? reply.notes : []) {
    const at = typeof n?.id === "string" && n.id ? n.id : "?";
    const text = typeof n?.text === "string" ? n.text.replace(/\s+/g, " ").trim() : "";
    if (!text) { dropped.push(`note ${at}: no text`); continue; }
    if (text.length > WALL_NOTE_MAX) { dropped.push(`note ${at}: longer than ${WALL_NOTE_MAX} characters`); continue; }
    if ((at !== "?" && ids.has(at)) || texts.has(text)) { dropped.push(`note ${at}: listed twice`); continue; }
    ids.add(at);
    texts.add(text);
    notes.push(text);
  }
  return { wall: { schema: "bss.wall-fixture/1", fixture: false, source: "connect", notes }, dropped };
}

/* Connect's lists, or a problem saying why not. The team and the wall are read only when `exports` in the
   rules turns them on; otherwise they are null and the build shows neither. Never throws. */
export async function readConnectFeed(cfg, rules, env = process.env) {
  if (!cfg) return { problem: `Connect is not set up for this build (${feedConfigGaps(env).join("; ") || "no Connect address and key were given"}): CONNECT_URL, PUBLIC_SITE_SERVICE_KEY_ID and PUBLIC_SITE_SERVICE_SECRET are needed in the build's environment` };
  let step = "publicEvents";
  try {
    const ev = await call(cfg, { action: step });
    step = "publicResourceExport";
    const res = await call(cfg, { action: step });
    if (ev.schema !== 1 || !Array.isArray(ev.events) || !Array.isArray(ev.weekly)) return { problem: "Connect's event list was not in the shape this site reads (schema 1)" };
    if (res.schema !== 1 || !Array.isArray(res.resources)) return { problem: "Connect's resource list was not in the shape this site reads (schema 1)" };
    const want = rules?.exports || {};
    const more = [];
    let team = null;
    let wall = null;
    if (want.team === true) {
      step = "publicTeam";
      const t = await call(cfg, { action: step });
      if (t.schema !== TEAM_EXPORT || !Array.isArray(t.people)) return { problem: `Connect's team export was not in the shape this site reads (${TEAM_EXPORT})` };
      const m = mapTeam(t);
      team = m.team;
      more.push(...m.dropped);
    }
    if (want.wall === true) {
      step = "publicWallNotes";
      const w = await call(cfg, { action: step });
      if (w.schema !== WALL_EXPORT || !Array.isArray(w.notes)) return { problem: `Connect's Wall of Support notes were not in the shape this site reads (${WALL_EXPORT})` };
      const m = mapWall(w);
      wall = m.wall;
      more.push(...m.dropped);
    }
    const { events, dropped, unnamed } = mapEvents(ev, rules);
    return { events, resources: mapResources(res), team, wall, dropped: [...dropped, ...more], unnamed, version: { events: ev.version || null, resources: res.catalogVersion || null }, today: ev.today || null };
  } catch (e) {
    const which = { publicTeam: "team", publicWallNotes: "wall" }[step];
    const hint = which && e.code === "connect.refused" ? `. Connect answers this way when it does not have ${step} yet; until it does, set exports.${which} to false in content/connect-feed.json` : "";
    return { problem: `Connect could not be read (${e.code || "error"}, ${step}): ${e.message}${hint}` };
  }
}
