/* Every API route, with its access tier declared on the route itself. The router refuses to
 * load a route with no tier (netlify-backend-local-first: a forgotten wrapper is how a private
 * read ships public). Tiers:
 *   public    anyone; posts must come from this site's own pages and are rate-limited
 *   director  someone signed in through Connect (staff.mjs). The tier only proves a session; each
 *             route then checks the scope it needs: forms.read:<key> to read a form's answers,
 *             forms.switch:<key> to open and close a form, site.edit to change words with the edit
 *             button (a save publishes them), site.edit or
 *             site.publish for Refresh now, site.publish to download the edits file. Pages (structure.mjs): site.edit
 *             to add or copy a draft page, preview, and change a page's title, search description or a draft's
 *             address; site.publish to put a page on, retire a live page, move a live page, switch a
 *             program's requesting on or off (which hides or restores that program's pages), change the menu,
 *             change the site's name, search description and accessibility email, change a room's words and
 *             step photos, and bring back an earlier version. Which roles hold which is a super admin's setting in Connect
 *             (Website Forms), not this site's.
 *             Maintenance (maintenance.mjs): any director may read the state; site.publish
 *             sets or lifts a standard hold, and only the owner the PUBLIC_OWNER_SUB setting
 *             names lifts a locked one. While a hold stands, the public routes below answer
 *             503 before any handler runs — sign-in and the health check excepted.
 *
 * Sign-in itself (/api/auth/*) is public: it is how a session starts. Its failures are pages,
 * since a person lands on them, not a script.
 */

import { json, htmlResponse, wantsJson, readBody, readBytes, sameOrigin, connectionHash, rateLimit, HttpError } from "./http.mjs";
import { errorReference } from "./error-reference.mjs";
import { currentForm, submit, answersForPerson, setSwitch } from "./intake.mjs";
import { fileQuestion, fileName, isPdfType, storeFile } from "./files.mjs";
import { recordMood, moodCounts } from "./mood.mjs";
import { serverContent } from "./content.mjs";
import { connectConfig, signinQuotes } from "./connect.mjs";
import { deliverDue } from "./deliver.mjs";
import { startRequest, exchange, sessionFor, sessionForToken, fileRequest, filedRefForSession, processRequest, processPendingRights, listForStaff, completeRequest, rightsWaiting, RIGHTS_COOKIE, RIGHTS_SESSION_SECONDS } from "./rights.mjs";
import { startSignIn, finishSignIn, refuseJunkCallback, sessionFrom, signOut, can, returnPath, publishCheck, PUBLISH_FRESH_MINUTES } from "./staff.mjs";
import { maintenanceNow, setMaintenance, isOwner, maySet, RETRY_AFTER_SECONDS } from "./maintenance.mjs";
import { one } from "./db.mjs";
import { deliveryDetail, formsFor, latestReceipts } from "./answers.mjs";
import { editSource, editEntry, editHistory, saveEdit, editScope, editsFile, waitingCount } from "./edits.mjs";
import { listNotes, saveNote, removeNote, clearNotes, markCopied } from "./notes.mjs";
import { forgetSharedEverywhere, teamPhotoResponse, teamPhotoRefreshResponse } from "./live-content.mjs";
import { eventSections, calendarFile, forgetEventsEverywhere } from "./live-events.mjs";
import { campusEventsNow } from "./campus-events.mjs";
import { resourcesDataNow } from "./resources-data.mjs";
import { refreshSearchIndex } from "./search-index.mjs";
import { geocodeAddress } from "./transit.mjs";
import { transitDepartures, transitVehicles } from "./transit-live.mjs";
import { publishRevision, currentRevision, purgeTags, listRevisions, readRevision, noteGet, noteSet } from "./published.mjs";
import { formTags, previewResponse } from "./pages.mjs";
import { drawStateNow } from "./draw-state.mjs";
import { structureNow, pagesList, sectionsList, changeStructure, restoreRevision, restoreToken, roomsList, scopeFor, eventsList, ribbonsList, mediaLibrary, recordsFile, recordsWaiting } from "./structure.mjs";
import { revisionEdits } from "./edits.mjs";
import { SECTION_ACTIONS, laySettings, layMood } from "../../src/shared/structure.mjs";
import { makeContext, chicagoDate } from "../../src/render/context.mjs";
import { renderPage } from "../../src/render/layout.mjs";
import { renderForm, renderDone, renderClosed } from "../../src/render/form.mjs";
import { formSection } from "../../src/render/blocks/form.mjs";
import { APPLY_FORMS } from "../../src/shared/apply-track.mjs";
import { RESOURCE_FEEDBACK_PATHS } from "../../src/shared/resource-feedback.mjs";
import { html } from "../../src/render/html.mjs";
import { readRaw, allQuestions, QUESTION_TYPES, proseText, questionById } from "../../src/shared/forms.mjs";
import { hiringContext } from "../../src/shared/identifiers.mjs";
import { staffClientFile } from "./staff-client.mjs";
import { clientTable } from "../../src/shared/text.mjs";
import { composeSite } from "../../src/render/site.mjs";
import { saveFormSettings, validateFormSettings, SWITCH_FIELDS } from "./form-settings.mjs";
import { saveStaffWords, WORD_FIELDS } from "./form-wording.mjs";
import { programsForStaff, setProgramState } from "./programs.mjs";
import { recordCaller, callerRows } from "./caller-log.mjs";
import { programByKey } from "../../src/shared/programs.mjs";

export const TIERS = new Set(["public", "director"]);
export const FORM_PER_HOUR = 40;

/* The shipped definition for a form key, or null. The form map is parsed JSON, a plain
   object: a key like "constructor" is not a form this site ships, but a plain lookup
   finds it on the prototype — so the check is own-property, never truthiness. Every
   public form door (state, submit, file) refuses through this, before any limiter
   write or store read. */
export const shippedForm = (key) => {
  const forms = serverContent().forms || {};
  return Object.hasOwn(forms, key) ? forms[key] : null;
};

/* `settings`: the site's saved settings (structure.mjs), laid over the build's site for a page this API draws. */
function renderContext(settings = null) {
  const c = serverContent();
  const site = settings ? laySettings(structuredClone(c.site), settings) : c.site;
  return makeContext({ site, media: c.media, builtPaths: c.builtPaths, routes: c.routes, data: { forms: c.forms, mood: c.mood }, text: c.text, prototype: c.prototype, assets: c.assets });
}

/* The site's settings as published now, for a page this API draws: none when the revision cannot be read, so a page
   about a failure still draws, with the build's name and address. */
async function settingsNow() {
  try { return (await currentRevision())?.structure?.settings || null; } catch { return null; }
}

/* pageInfo.titleKey names a text key for the <title> when the page has no content title. The site's name is added to
   the title when the page is drawn (layout.mjs), from the published settings. */
async function page(status, pageInfo, body, clients = []) {
  const ctx = renderContext(await settingsNow());
  const title = pageInfo.title || ctx.t(pageInfo.titleKey);
  return htmlResponse(status, String(renderPage(ctx, { analytics: "none", noindex: true, ...pageInfo, title }, { body: body(ctx), clients })));
}

async function formPage(def) {
  const c = serverContent();
  let p = c.formPages?.[def.key];
  // Replies use the same published page wording as a fresh GET, including closed introductions.
  if (c.render) try {
    const revision = await currentRevision();
    const site = composeSite(c.render, revision?.edits, revision?.structure, null, chicagoDate());
    const serves = (b) => (b.type === "form" && b.form === def.key && !b.preview) || (b.type === "applyform" && APPLY_FORMS.includes(def.key)) || (b.type === "resourceform" && Object.values(RESOURCE_FEEDBACK_PATHS).some((e) => e.key === def.key));
    const page = site.pages.find(p => p.blocks?.some(serves));
    const block = page?.blocks.find(serves);
    if (block) p = { id: page.id, path: page.path, title: page.title, blockId: block.id, blockTitle: block.title, closedIntro: block.type === "applyform" ? (def.key === "volunteer-application" ? block.volunteerClosedIntro : block.staffClosedIntro) : block.type === "resourceform" ? block[Object.values(RESOURCE_FEEDBACK_PATHS).find((e) => e.key === def.key).closedIntro] : block.closedIntro };
  } catch { /* The shipped metadata remains available when published wording cannot be read. */ }
  return { id: p?.id || `pg-form-${def.key}`, path: p?.path || `/forms/${def.key}/`, title: p?.title || def.title, blockId: p?.blockId, blockTitle: p?.blockTitle, closedIntro: p?.closedIntro };
}

const formReply = async (status, def, inner, { closed = false } = {}) => {
  const p = await formPage(def);
  const introduction = closed && p.closedIntro ? { ...def, intro: [p.closedIntro] } : def;
  return page(status, p, (ctx) => formSection(introduction, inner(ctx), { id: p.blockId, title: p.blockTitle, ctx }), ["form.js"]);
};

/* The signed-in person, or 401. configured tells the staff page whether signing in can work on
   this copy of the site at all. */
async function requireDirector(req) {
  const who = await sessionFrom(req);
  if (!who) throw new HttpError(401, "auth.required", { configured: !!connectConfig() });
  return who;
}

/* auth.again: the session held this scope, and a fresh sign-in gives it back (staff.mjs). */
function need(who, scope) {
  if (can(who, scope)) return;
  throw new HttpError(403, who.lapsed && can({ scopes: who.lapsed }, scope) ? "auth.again" : "staff.forbidden");
}

const readsForms = (who) => who.scopes.some((s) => s.startsWith("forms.read:"));
const switchesForms = (who) => who.scopes.some((s) => s.startsWith("forms.switch:"));

/* Work that should not hold up the reply. Netlify keeps the function alive for it (waitUntil); a
   local server simply carries on. A failure is logged, never shown to the person waiting. */
function afterReply(context, work) {
  const done = Promise.resolve().then(work).catch((e) => console.error("after reply:", e));
  context?.waitUntil?.(done);
  return done;
}

/* A running copy that read the revision just before a publish can draw the old words after the publish's clearing, and
   the CDN then keeps them. The same tags are cleared again SECOND_CLEAR_MS later, after the reply, which removes any such
   answer unless its draw took longer than that. The second clearing needs Netlify's waitUntil, inside the function's
   execution limit: with none (a local server, which has no CDN) there is no second clearing. Its failure is logged only;
   the first clearing's failure goes to the caller as before. */
export const SECOND_CLEAR_MS = 5_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pause = sleep;
export function usePause(p) { pause = p || sleep; }
async function clearTags(context, tags) {
  if (context?.waitUntil) afterReply(context, async () => { await pause(SECOND_CLEAR_MS); await purgeTags(tags); });
  await purgeTags(tags);
}

/* Public, and the same for everyone, so the CDN holds it a minute: a burst of asks does not wake the
   database. The browser asks each time; the server still decides at Send. A switch clears it by its tag
   (formSwitch): held, a "closed" answer would close a form the page had just drawn open. */
const stateCache = (key) => ({ "netlify-cdn-cache-control": "public, s-maxage=60", "netlify-cache-tag": `form:${key}` });
async function formState(req, [key]) {
  noQuery(req);
  /* A form this site does not ship is refused before anything is read: a junk poll
     at an invented address costs no store read and no statement. */
  if (!shippedForm(key)) throw new HttpError(404, "form.unknown");
  /* The state a tab polls is answered from the draw state the page draw uses
     (draw-state.mjs): the switch and settings rows the published store holds, emptied
     by every save that writes them. heldOnly: while a copy stands, however old, the
     poll answers from it at zero statements — the hourly refresh is the page draw's,
     never the poll's, so a standing tab cannot wake the database to learn nothing
     changed. A scheduled window still opens and closes at its exact minute, computed
     from the held rows. Only when no draw state can be had does this read the
     database live, as it always did. */
  let draw = null;
  try { draw = await drawStateNow({ heldOnly: true }); } catch { draw = null; }
  const f = await currentForm(key, { draw });
  if (!f) throw new HttpError(404, "form.unknown");
  return json(200, { ok: true, key, state: f.state, version: f.def.version, closedMessage: f.state === "closed" ? f.closedMessage : null, ...(f.stateReason === "retired" ? { stateReason: "retired" } : {}) }, f.settings.opensAt || f.settings.closesAt ? { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" } : stateCache(key));
}

async function formSubmit(req, [key], context) {
  const asJson = wantsJson(req);
  const body = await readBody(req);
  // A form this site does not ship is refused before the limiter writes anything: junk
  // posts to invented addresses must not cost a database statement each.
  if (!shippedForm(key)) throw new HttpError(404, "form.unknown");
  try {
    // 40 an hour per form per address: a class behind one campus address can all send it (cloud run §6)
    await rateLimit(`form:${key}:${connectionHash(req, context)}`, FORM_PER_HOUR, 3600);
  } catch (e) {
    if (e.code !== "rate.limited" || asJson) throw e;
    const f = await currentForm(key);
    if (!f) throw new HttpError(404, "form.unknown");
    const reference = errorReference("rate.limited", 429, "formSubmit");
    const reply = await formReply(429, f.def, (ctx) => renderForm(f.def, { t: ctx.t, ctx, values: readRaw(f.def, body), notice: { title: ctx.t("form.errors.title"), text: `${ctx.t("form.status.rateLimited")} ${ctx.t("error.reference", { id: reference })}` }, idemKey: body.get("_key") || "", nonce: body.get("_nonce") || "", submissionContext: hiringContext(key, body) }));
    for (const [k, v] of Object.entries(e.headers || {})) reply.headers.set(k, v);
    return reply;
  }
  const r = await submit(key, body);
  if (r.ok && !r.duplicate && !r.trapped) afterReply(context, () => deliverDue({ limit: 5 }));
  const reference = r.ok ? null : errorReference(r.error, r.error === "form.closed" ? 409 : 422, "formSubmit");
  const changed = r.versionSeen && r.versionSeen !== r.version;
  const corrected = (ctx) => renderForm(r.def, {
    t: ctx.t, ctx, values: r.raw, errors: r.errors, submissionContext: r.context,
    errorReference: reference,
    notice: changed ? { title: ctx.t("form.updated.title"), text: ctx.t("form.updated.body"), kept: r.gone, keptText: ctx.t("form.updated.gone") } : null,
    idemKey: typeof body.get === "function" ? body.get("_key") || "" : body._key || "",
    nonce: typeof body.get === "function" ? body.get("_nonce") || "" : body._nonce || "",
  });
  if (asJson) {
    if (r.ok) return json(200, { ok: true, ref: r.ref });
    if (r.error === "form.closed") return json(409, { ok: false, error: r.error, reference, closedMessage: r.closedMessage, ...(r.stateReason === "retired" ? { stateReason: "retired" } : {}) });
    // The questions changed since the page was loaded: the reply carries the form as it now stands,
    // with the answers that still fit and each problem marked, for the page to put in place of its
    // own (src/client/form.js). The page's copy cannot mark a question it has never heard of.
    return json(422, { ok: false, error: r.error, reference, errors: r.errors, version: r.version, ...(changed ? { form: String(corrected(renderContext())) } : {}) });
  }
  if (r.ok) return formReply(200, r.def, (ctx) => renderDone(r.def, r.ref, ctx.t));
  if (r.error === "form.closed") return formReply(409, r.def, (ctx) => renderClosed(r.def, ctx.t, { title: ctx.t("form.closedNow.title"), answers: answersForPerson(r.def, r.raw), note: html`<p class="error-reference">${ctx.t("error.reference", { id: reference })}</p>` }), { closed: true });
  return formReply(422, r.def, corrected);
}

/* One PDF for a file question, as soon as it is chosen (netlify/lib/files.mjs). Answered in JSON
   only: the page that uploads is the one with JavaScript, and without it the page says a file
   needs it. The checks cost nothing before the bytes are read. There is no route back out. */
async function formFile(req, [key], context) {
  // The checks that cost nothing run before the limiter writes: a file that is not a PDF,
  // or a form this site does not ship, is refused with no database statement.
  if (!isPdfType(req.headers.get("content-type"))) throw new HttpError(415, "file.notPdf");
  if (!shippedForm(key)) throw new HttpError(404, "form.unknown");
  /* A question that is not a file question on the shipped form is refused here too, before
     the limiter writes and currentForm reads: question ids and types are the shipped
     definition's, whatever words Connect has changed. The open check stays in fileQuestion. */
  const asked = questionById(shippedForm(key), new URL(req.url).searchParams.get("q") || "");
  if (!asked || asked.type !== "file") throw new HttpError(404, "file.question");
  await rateLimit(`file:${key}:${connectionHash(req, context)}`, 20, 3600);
  const form = await currentForm(key);
  if (!form) throw new HttpError(404, "form.unknown");
  const qn = fileQuestion(form, new URL(req.url).searchParams.get("q"));
  const bytes = await readBytes(req, QUESTION_TYPES.file.maxBytes);
  const fileId = await storeFile(form, qn, { name: fileName(req.headers.get("x-file-name")), bytes });
  return json(200, { ok: true, fileId });
}

/* Connect GOOGLE-SIGNIN, WORK item 20 — the staff page's optional quote, from Connect's one shared list (connect.mjs,
   signinQuotes). Public, read-only, names nobody; [] when Connect is not set up, the list is switched off or empty, or
   Connect does not answer. Never cached at the edge: a switch in Connect reaches the page within five minutes. */
async function signinQuotesRoute(req) {
  noQuery(req);
  return json(200, { ok: true, quotes: await signinQuotes(connectConfig()) }, { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" });
}

/* The check-in's set as published now: the build's, with a publisher's saved feelings laid over
   them (settingsNow reads the published revision's structure), so a tap answers with the same
   feelings the home page showed. */
async function moodCfg() {
  return layMood(serverContent().mood, await settingsNow());
}

async function moodRead(req) {
  noQuery(req);
  /* The counts are the same for everyone and a tap answers with its own fresh counts, so
     the CDN holds this answer a minute: a checker asking every minute does not reach the
     database on every turn. */
  return json(200, { ok: true, ...(await moodCounts(chicagoDate(), await moodCfg())) }, { "netlify-cdn-cache-control": "public, s-maxage=60" });
}

async function moodTap(req, _m, context) {
  const asJson = wantsJson(req);
  const body = await readBody(req);
  const id = typeof body.get === "function" ? body.get("mood") : body.mood;
  const token = typeof body.get === "function" ? body.get("token") : body.token;
  const cfg = await moodCfg();
  // A feeling this site does not offer is refused before the limiter writes anything.
  if (!cfg.moods.some((m) => m.id === String(id || ""))) throw new HttpError(400, "mood.unknown");
  await rateLimit(`mood:${connectionHash(req, context)}`, 30, 3600);
  const r = await recordMood(String(id || ""), new Date(), cfg, typeof token === "string" ? token : null);
  if (asJson) return json(200, r);
  return page(200, { id: "pg-mood", path: "/", titleKey: "mood.pageTitle" }, (ctx) => html`<section class="mood mood--page band" aria-labelledby="mood-h"><div class="wrap">
  <h1 id="mood-h">${ctx.t("mood.pageTitle")}</h1>
  <p class="msg">${r.message}</p>
  <p>${ctx.t(r.total === 1 ? "mood.count.one" : "mood.count.other", { n: r.total })}</p>
  <ul class="mood-counts">${r.counts.map((c) => html`<li class="mood-${c.id}"><span>${c.label}</span> <span class="n">${c.n}</span></li>`)}</ul>
  <p>${r.afterParts?.link ? html`${r.afterParts.before}<a href="${r.afterHref}">${r.afterParts.link}</a>${r.afterParts.rest}` : r.after}</p>
  <p><a href="/">${ctx.t("mood.back")}</a></p>
</div></section>`);
}

async function authLimit(req, context) {
  await rateLimit(`auth:${connectionHash(req, context)}`, 30, 3600);
}

async function authStart(req, _m, context) {
  /* Signing in not set up on this copy is refused before the limiter writes (startSignIn
     refuses the same way); a set-up copy still pays the limiter and the start row — that
     row is the sign-in's own state, and the residual is named in the round-3 record. */
  if (!connectConfig()) throw new HttpError(503, "auth.unavailable");
  await authLimit(req, context);
  return startSignIn(req);
}

async function authCallback(req, _m, context) {
  /* A return with no state, no code, or a state that is not the cookie's is refused with
     the same words finishSignIn uses, before the limiter writes anything (burn hunt
     round 3): junk callbacks must not cost a database statement each. */
  await refuseJunkCallback(req);
  await authLimit(req, context);
  return finishSignIn(req);
}

const authSignOut = (req) => signOut(req, { asJson: wantsJson(req) });

/* Whether anyone is signed in here, always 200, so the staff page can ask without the browser
   logging a refusal for every visitor who is not staff. */
const authStatus = async (req) => json(200, { ok: true, signedIn: !!(await sessionFrom(req)), configured: !!connectConfig() });

/* The revision the pages are drawn with now, for the editor: its number and time, or why it cannot be read. */
async function publishedNow() {
  try {
    const r = await currentRevision();
    return { published: r ? { n: r.n, at: r.at } : null };
  } catch (e) {
    return { published: null, publishError: e.code || "publish.unavailable" };
  }
}

async function staffMe(req, _m, _c, who) {
  const canEdit = can(who, "site.edit");
  const canPublish = can(who, "site.publish");
  return json(200, {
    ok: true, name: who.name, sub: who.sub, canEdit, canPublish, canPrograms: canPublish, canMaintain: canPublish, canRead: readsForms(who), canSwitch: switchesForms(who), readAgain: !!who.lapsed?.length,
    /* A publisher whose authentication is older than the step-up allows (staff.mjs, H-P1): the
       staff page says so by the publish actions, as it does for readAgain, rather than letting
       the first publish fail. */
    publishAgain: canPublish && (who.authAge ?? 0) > PUBLISH_FRESH_MINUTES,
    /* What the step-up's clock rests on (connect.mjs): "auth_time" when Connect's note carried
       the moment the person proved themselves, "iat" while it carries only the handoff's
       moment — the age above is then a handoff's age, not a fresh proof of credentials, and
       this answer says so rather than letting publishAgain imply otherwise. Null for a
       session minted before the basis was recorded. */
    authBasis: who.authBasis ?? null,
    connectUrl: connectConfig()?.url || null,
    waiting: canEdit || canPublish ? await waitingCount() : 0,
    recordsWaiting: canPublish ? await recordsWaiting() : 0,
    rightsWaiting: canPublish ? await rightsWaiting() : 0,
    ...(canEdit || canPublish ? await publishedNow() : {}),
    text: clientTable(serverContent().text, ["edit.js"]),
    /* The console's words ride this answer, not the page (source-exposure audit, F-1): the shell
       lays them into the page's words island before it loads the console (staff-signin.js). */
    staffText: clientTable(serverContent().text, ["staff.js"]),
  });
}

/* Maintenance mode (maintenance.mjs). Reading the state takes any staff session, so
   anyone signed in can see that the site is held, at which level, and who set it.
   Changing it is gated in maintenance.mjs (maySet): site.publish for standard, and
   only the owner — the person PUBLIC_OWNER_SUB names — lifts a locked hold. A change
   clears the "page" cache tag, so a page the CDN was holding cannot outlive the
   switch in either direction; a failed clear is reported, never hidden. */
async function maintenanceView(state) {
  let setByName = "";
  if (state.setBy) {
    try {
      const row = await one("SELECT name FROM staff_sessions WHERE sub = $1 AND name <> '' ORDER BY created_at DESC LIMIT 1", [state.setBy]);
      setByName = row?.name || "";
    } catch { /* the id alone still names who set it */ }
  }
  return { level: state.level, setBy: state.setBy, setByName, setAt: state.setAt };
}

async function staffMaintenance(req, _m, _c, who) {
  const state = await maintenanceNow();
  return json(200, { ok: true, maintenance: await maintenanceView(state), canControl: can(who, "site.publish"), isOwner: isOwner(who) });
}

async function maintenanceSetRoute(req, _m, _c, who) {
  const body = await readBody(req);
  const level = typeof body?.get === "function" ? body.get("level") : body?.level;
  if (!["off", "standard", "locked"].includes(level)) throw new HttpError(400, "maintenance.level");
  const current = await maintenanceNow();
  if (current.level === level) return json(200, { ok: true, maintenance: await maintenanceView(current), canControl: can(who, "site.publish"), isOwner: isOwner(who) });
  if (!maySet(who, current, level)) throw new HttpError(403, current.level === "locked" && !isOwner(who) ? "maintenance.locked" : "staff.forbidden");
  /* The store has no compare-and-swap, so the permission is checked again against a
     fresh read taken immediately before the write: a hold set by someone else in
     between — a locked one above all — is judged as it stands now, not as it stood
     when this request began. */
  const fresh = await maintenanceNow();
  if (fresh.level !== current.level && !maySet(who, fresh, level)) throw new HttpError(403, fresh.level === "locked" && !isOwner(who) ? "maintenance.locked" : "staff.forbidden");
  const next = await setMaintenance(level, who.sub);
  let purgeError = null;
  try { await purgeTags(["page"]); } catch (e) { purgeError = e.code || "purge.unavailable"; }
  return json(200, { ok: true, maintenance: await maintenanceView(next), canControl: can(who, "site.publish"), isOwner: isOwner(who), ...(purgeError ? { purgeError } : {}) });
}

/* The console's own code, served only behind this tier (source-exposure audit, F-1): the build
   holds these modules back from the published site (ops/build.mjs), and a browser with no staff
   session is refused by the tier before this runs. Never cached: a session's copy is its own. */
async function staffClient(_req, [name, ext]) {
  const code = staffClientFile(`${name}.${ext}`);
  if (code == null) throw new HttpError(404, "not.found");
  return new Response(code, { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

/* The records-request routes (netlify/lib/rights.mjs). The start route answers identically
   whether or not the address has records, and the work runs after the answer; the exchange
   route trades an emailed link for the request session cookie (a correction's new-address
   link instead applies the change and sets no cookie); filing spends the session and the
   handling runs after the answer. The staff pair is the director surface a request needing
   a person waits on, held to the site.publish scope like the records file. */
const rightsField = (body, name) => (typeof body?.get === "function" ? body.get(name) : body?.[name]);

/* The records-start address precheck, decided by length and index checks instead of a
   backtracking pattern (Q-1500 / DS-03): the pattern this replaces ran on an address of
   any length before the rate limiter, and its two domain runs could rescan a long dotted
   domain from every dot in it. The set accepted is exactly the pattern's set — one "@",
   no whitespace, a non-empty local part, and a domain holding a dot with at least one
   character on each side — with one bound added: an address is at most 254 characters,
   the form rules' own email maximum (src/shared/forms.mjs, QUESTION_TYPES.email). */
function rightsEmailShaped(value) {
  const s = String(value || "").trim();
  if (s.length < 3 || s.length > 254) return false;
  const at = s.indexOf("@");
  if (at < 1 || at !== s.lastIndexOf("@") || /\s/.test(s)) return false;
  return s.slice(at + 2, -1).includes(".");
}
function rightsCookieValue(req) {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === RIGHTS_COOKIE) {
      const v = part.slice(i + 1).trim();
      try { return decodeURIComponent(v); } catch { return v; }
    }
  }
  return null;
}
async function rightsStart(req, _m, context) {
  const body = await readBody(req);
  const email = rightsField(body, "email");
  // An address that is not shaped like one gets the same answer as any other, with no
  // limiter write behind it.
  if (!rightsEmailShaped(email)) return json(200, { ok: true });
  await rateLimit(`rights:${connectionHash(req, context)}`, 10, 3600);
  const origin = new URL(req.url).origin;
  afterReply(context, () => startRequest(email, { origin }));
  return json(200, { ok: true });
}
async function rightsExchange(req, _m, context) {
  const body = await readBody(req);
  /* A token not shaped like one this site mints (24 bytes, base64url) gets the same
     refusal as a spent one, before the limiter writes (burn hunt round 3). */
  if (!/^[A-Za-z0-9_-]{32}$/.test(String(rightsField(body, "token") || ""))) return json(400, { ok: false, error: "rights.session" });
  await rateLimit(`rights:${connectionHash(req, context)}`, 30, 3600);
  const out = await exchange(rightsField(body, "token"), { origin: new URL(req.url).origin });
  if (!out) return json(400, { ok: false, error: "rights.session" });
  /* A blocked swap changed nothing and spent nothing: the answer names the block, so the
     visitor is told to try again later rather than that the address changed. The link
     stays live, and the page's own recovery treats the answer as a try that did not land. */
  if (out.kind === "blocked") return json(200, { ok: true, state: "blocked" });
  if (out.kind === "swap") return json(200, { ok: true, state: "swapped" });
  return json(200, { ok: true, state: "form" }, { "set-cookie": `${RIGHTS_COOKIE}=${encodeURIComponent(out.session)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${RIGHTS_SESSION_SECONDS}` });
}
async function rightsSession(req) {
  const cookie = rightsCookieValue(req);
  const session = await sessionFor(cookie);
  /* A session that has filed is spent for filing, but its holder may never have seen
   * the filing's answer: the filed request's reference rides this answer so the page
   * can recover the confirmation instead of leaving a dead retry. */
  const filedRef = session ? null : await filedRefForSession(cookie);
  return json(200, { ok: true, verified: !!session, ...(filedRef ? { filedRef } : {}) });
}
/* The exchange recovery check: the session counts only when it belongs to
 * the address the presented link names, so a live session from an earlier
 * trade cannot open the form under its own address for this link. */
async function rightsSessionForToken(req, _m, context) {
  const body = await readBody(req);
  if (!/^[A-Za-z0-9_-]{32}$/.test(String(rightsField(body, "token") || ""))) return json(400, { ok: false, error: "rights.session" });
  await rateLimit(`rights:${connectionHash(req, context)}`, 30, 3600);
  const verified = await sessionForToken(rightsCookieValue(req), rightsField(body, "token"));
  return json(200, { ok: true, verified });
}
async function rightsFile(req, _m, context) {
  const body = await readBody(req);
  /* A kind this site does not file is refused before the session is looked up: the same
     422 fileRequest answers, at no statement (burn hunt round 3). */
  if (!["access", "correction", "deletion"].includes(rightsField(body, "kind"))) throw new HttpError(422, "rights.kind");
  const filed = await fileRequest(rightsCookieValue(req), { kind: rightsField(body, "kind"), details: rightsField(body, "details") });
  const origin = new URL(req.url).origin;
  afterReply(context, () => processRequest(filed.id, { origin }));
  return json(200, { ok: true, ref: filed.ref });
}
/* Both rights routes are publish-level acts, as every other site.publish route in this file
   is: the list hands over visitors' addresses and request words, and completing a request
   sends a notice from the site's verified sender and can purge the requester's sessions
   and links. They pass the publish gate (staff.mjs publishCheck) like the rest — Connect's
   word now, and a recent authentication — and the completion takes JSON only, as the other
   staff mutations do. */
async function staffRights(req, _m, _c, who) {
  need(who, "site.publish");
  who = await publishCheck(req, who);
  await processPendingRights().catch(() => {});
  return json(200, { ok: true, ...(await listForStaff()) });
}
async function staffRightsComplete(req, _m, _c, who) {
  need(who, "site.publish");
  who = await publishCheck(req, who);
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  const done = await completeRequest(Number(rightsField(body, "id")), who, { customNotice: rightsField(body, "customNotice") });
  return json(200, { ok: true, id: done.id });
}

/* Opening the staff page only reads. A new submission wakes delivery, and Try again sends the
   reader's own forms (owner ruling, 24 Oct 2026). */
async function staffForms(req, _m, _c, who) {
  return json(200, { ok: true, ...(await formsFor(who)) });
}

/* Try again sends only the forms this reader may read: every form for forms.read:*, otherwise the
   ones named. Someone else's waiting answers stay where they are. */
async function staffReceipts(req, [key], _c, who) {
  need(who, `forms.read:${key}`);
  const r = await latestReceipts(key);
  if (!r) throw new HttpError(404, "form.unknown");
  return json(200, { ok: true, ...r });
}

/* The delivery pop-up's read: this site's own held, failed and stuck rows for one form, with
   what Connect holds for the same answers, asked for live (answers.mjs, deliveryDetail). */
async function staffDelivery(req, [key], _c, who) {
  need(who, `forms.read:${key}`);
  const r = await deliveryDetail(key);
  if (!r) throw new HttpError(404, "form.unknown");
  return json(200, { ok: true, ...r });
}

async function staffRetry(req, _m, _c, who) {
  if (!readsForms(who)) throw new HttpError(403, who.lapsed?.length ? "auth.again" : "staff.forbidden");
  const forms = can(who, "forms.read:*") ? null
    : who.scopes.filter((s) => s.startsWith("forms.read:")).map((s) => s.slice("forms.read:".length));
  const r = await deliverDue({ limit: 20, force: true, forms });
  return json(200, { ok: true, ...r, ...(await formsFor(who)) });
}

/* Open or Close on the staff page: the switch row intake.mjs reads at every send, so a form opens or closes with
   no deploy. JSON from this site only, with forms.switch:<key>. Open needs the form's key sent back as `confirm`,
   the staff page's second yes, so a stray call cannot open an application; a form with no questions never opens.
   The form's state answer and the pages that show it are then cleared from the CDN. If that fails the switch
   still holds, the server goes by it at once, and the reply says the pages may lag (up to 30 minutes). */
async function formSwitch(req, [key], context, who) {
  need(who, `forms.switch:${key}`);
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  const state = body.state;
  if (state !== "open" && state !== "closed") throw new HttpError(400, "switch.state");
  const f = await currentForm(key);
  if (!f) throw new HttpError(404, "form.unknown");
  if (state === "open" && body.confirm !== key) throw new HttpError(409, "switch.confirm");
  if (state === "open" && (!allQuestions(f.def).length || allQuestions(f.def).some(({ q }) => q.type === "resource" && !q.resources?.length))) throw new HttpError(409, "switch.empty");
  await setSwitch(key, state, who.sub);
  let purgeError = null;
  /* The delayed second clear other save paths use (Q-3307): a running copy
     that read the form state just before the switch could otherwise redraw
     and re-cache the old state for its full cache life. */
  try { await clearTags(context, await formTags(key)); } catch (e) { purgeError = e.code || "purge.unavailable"; console.error("purge:", e.code || e.message); }
  const updated = await currentForm(key);
  return json(200, { ok: true, key, state: updated.state, ...(["scheduled", "ended"].includes(updated.stateReason) ? { manualState: updated.manualState, stateReason: updated.stateReason } : {}), ...(purgeError ? { purgeError } : {}) });
}

/* The programs with the state of the forms each is requested through, so the staff page's
   Programs view shows both layers of "can someone request this program now?" in one place
   (combine audit, 3 Dec 2026). The Programs switch stays the only program control; a form's
   layer here is read-only, and a form is named only for a reader the Forms view itself would
   show it to (the test formsFor makes in answers.mjs): its state for anyone who may read,
   switch or edit it, and its window and Google Form link only for someone who may switch or
   edit it, as the Forms view gives them. A program requested through forms the reader may not
   see at all is marked formsHidden, so the view never answers for a form it did not check. A
   form that cannot be read is left out, as formsFor leaves its state at closed. */
async function programsWithForms(who) {
  const programs = await programsForStaff();
  for (const p of programs) {
    const keys = [...new Set((programByKey(p.key)?.formOptions || []).map((fo) => fo.form))];
    if (!keys.length) continue;
    const forms = [];
    for (const key of keys) {
      const canRead = can(who, `forms.read:${key}`), canSwitch = can(who, `forms.switch:${key}`), canEdit = can(who, "site.edit");
      if (!canRead && !canSwitch && !canEdit) continue;
      const f = await currentForm(key).catch(() => null);
      if (!f) continue;
      forms.push({
        key, title: f.def.title || key,
        state: f.settings?.googleFormUrl ? "elsewhere" : f.state,
        stateReason: f.stateReason || null,
        ...((canSwitch || canEdit) ? { opensAt: f.settings.opensAt || "", closesAt: f.settings.closesAt || "", googleForm: !!f.settings.googleFormUrl } : {}),
      });
    }
    if (forms.length) p.forms = forms;
    else p.formsHidden = true;
  }
  return programs;
}

/* The programs and their requesting switches, for the staff page's Programs view. Reading the
   list takes a staff session; switching takes site.publish, the scope that retires a page, since
   switching a program off hides its pages. */
async function staffPrograms(req, _m, _c, who) {
  return json(200, { ok: true, canSwitch: can(who, "site.publish"), programs: await programsWithForms(who) });
}

/* On or Off on the staff page: the switch row programs.mjs reads at every draw, so a program's
   pages hide or come back with no deploy. Turning requesting off needs the program's key sent
   back as `confirm`, the staff page's second yes, as opening a form does. The site's pages are
   then cleared from the CDN; if that fails the switch still holds, the server goes by it at
   once, and the reply says the pages may lag (up to 30 minutes). */
async function programSwitch(req, [key], _c, who) {
  need(who, "site.publish");
  /* Switching is a publish-level act — it hides or restores a program's pages — so it passes
     the publish gate (staff.mjs publishCheck), as the pages, restore and export routes do:
     Connect's word now, and a recent authentication. The narrowed person the gate returns is
     the one who switches. */
  who = await publishCheck(req, who);
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  const state = body.state;
  if (state !== "on" && state !== "off") throw new HttpError(400, "switch.state");
  const program = programByKey(key);
  if (!program) throw new HttpError(404, "program.unknown");
  if (state === "off" && body.confirm !== key) throw new HttpError(409, "switch.confirm");
  await setProgramState(key, state, who.sub);
  let purgeError = null;
  try {
    const forms = [...new Set(program.formOptions.map((fo) => fo.form))];
    /* The search index's own tag rides along (Q-1486, T14-6): the unfiltered
       /search-index.json answer is cached under it, and without the clear a cached
       index keeps sending visitors to pages the switch has just hidden. */
    const tags = ["page", "search-index", ...(await Promise.all(forms.map((f) => formTags(f)))).flat()];
    await purgeTags([...new Set(tags)]);
  } catch (e) { purgeError = e.code || "purge.unavailable"; console.error("purge:", e.code || e.message); }
  const searchIndexError = (await refreshSearchIndex()) ? null : "search-index.unavailable";
  return json(200, { ok: true, canSwitch: true, programs: await programsWithForms(who), ...(purgeError ? { purgeError } : {}), ...(searchIndexError ? { searchIndexError } : {}) });
}

/* A save may carry a form's three word fields next to its settings. They are not settings: they
   are pulled out here and saved through Connect (form-wording.mjs), the one place a form's words
   live; what is left must be settings alone. A word field that only repeats the words the form
   already reads is not a change and is not sent. */
function pullWordFields(body, f) {
  const fields = {};
  if (!body || typeof body !== "object") return fields;
  const current = { title: f.def.title, introduction: proseText(f.def.intro).join("\n\n"), closedMessage: f.def.closedMessage };
  for (const k of WORD_FIELDS) {
    if (!(k in body)) continue;
    const v = body[k]; delete body[k];
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && v.trim() === (current[k] || "").trim()) continue;
    fields[k] = v;
  }
  return fields;
}

async function formSettings(req, [key], context, who) {
  const f = await currentForm(key);
  if (!f) throw new HttpError(404, "form.unknown");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  /* Every field the settings hold is the switch permission's, so every save is too. */
  need(who, `forms.switch:${key}`);
  const words = pullWordFields(body, f);
  /* The settings are checked before anything is written: the words go to Connect, an outside
     store this save cannot take back, so a save the settings check would refuse (a bad shape,
     date or order) must be refused before the wording write, not after it. saveFormSettings
     checks again inside its own write, exactly as before. */
  validateFormSettings(body);
  /* The version conflict is rejected here too, before the wording write (P19-26):
     saveFormSettings would find it only inside its own transaction, after the
     words had already been committed to Connect, where this save cannot take
     them back. f.settings is the version this tab read, so a mismatch is the
     same conflict, found before anything is written anywhere. */
  if (body.version !== f.settings.version) throw new HttpError(409, "settings.conflict");
  const wordsSaved = Object.keys(words).length > 0;
  if (wordsSaved) await saveStaffWords(key, words, who);
  let saved;
  try {
    saved = await saveFormSettings(key, body, who.sub);
  } catch (e) {
    /* A failure that lands only inside the settings save — a conflict from a
     * save by someone else during the awaited wording write above, or any
     * other failure — arrives after the words have committed to Connect,
     * where this save cannot take them back. The edit is partly landed
     * whatever the failure: the form's cache tags are still cleared, so the
     * cached pages stop serving the old words, and the reply names the words
     * as saved, so the editor can say what actually happened instead of
     * reporting a clean refusal. */
    if (!wordsSaved) throw e;
    let purgeError = null;
    try { await clearTags(context, await formTags(key)); } catch (pe) { purgeError = pe.code || "purge.unavailable"; }
    if (e?.code === "settings.conflict") throw new HttpError(409, "settings.conflict", { wordsSaved: true, ...(purgeError ? { purgeError } : {}) });
    throw new HttpError(e?.status || 500, e?.code || "settings.failed", { wordsSaved: true, ...(purgeError ? { purgeError } : {}) });
  }
  let purgeError = null;
  /* The delayed second clear, as in formSwitch (Q-3307). */
  try { await clearTags(context, await formTags(key)); } catch (e) { purgeError = e.code || "purge.unavailable"; }
  return json(200, { ok: true, ...(await formsFor(who)), ...(purgeError ? { purgeError } : {}), ...(saved.drawError ? { drawError: saved.drawError } : {}) });
}

async function editSourceRoute(req, _m, _c, who) {
  need(who, "site.edit");
  return json(200, { ok: true, entries: await editSource(new URL(req.url).searchParams.get("page")), media: mediaLibrary() });
}

/* Every version saved for one place, newest first; Restore in the edit box saves one of them again
   through editSave, so it passes the same checks and becomes the newest. */
async function editHistoryRoute(req, _m, _c, who) {
  need(who, "site.edit");
  return json(200, { ok: true, ...(await editHistory(new URL(req.url).searchParams.get("target"))) });
}

/* The cache tags a saved word touches: its own page and that page's event answer, whose blocks the page's script
   swaps in words and all (eventsPage); or every page and every feed for the menus, footer and shared lines. */
const tagsFor = (target) => {
  const m = String(target).match(/^page:(pg-[a-z0-9-]+):/);
  return m ? [`page:${m[1]}`, `events:${m[1]}`] : ["page", "events"];
};

/* A permitted save publishes (owner, 24 Oct 2026): the saved words become the next revision the pages are
   drawn with (published.mjs, pages.mjs), and the pages they touch are cleared from the CDN. It grants no
   scope and approves nothing else. If the revision cannot be written the save is still kept, and the reply
   says so; Refresh now tries again. */
async function editSave(req, _m, context, who) {
  need(who, "site.edit");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  /* A save publishes at once, so a target that changes what visitors can reach — the
     site's shared parts, a live block's switch or dates, a ribbons block's fields
     (edits.mjs, editScope) — is a publish-level save: it takes site.publish and passes
     the publish gate, and the gated person is the one the save and its publish are
     written for. Words on a page stay the edit scope's, as they were. */
  if ((await editScope(body?.target)) === "site.publish") {
    need(who, "site.publish");
    who = await publishCheck(req, who);
  }
  const r = await saveEdit(who, body);
  let published = null, publishError = null, purgeError = null, searchIndexError = null;
  if (r.changed) {
    try {
      published = await publishRevision(who);
      /* An incomplete search-index refresh and a failed page purge are the editor's to
         know (Q-1486, T14-3 and T14-8): both are named in the reply, as Refresh now
         already names its purge failure, instead of being logged only. */
      if (!(await refreshSearchIndex({ revision: published?.n }))) searchIndexError = "search-index.unavailable";
      try { await clearTags(context, tagsFor(body.target)); } catch (e) { purgeError = e.code || "purge.unavailable"; console.error("purge:", e.code || e.message); }
    } catch (e) {
      publishError = e.code || "publish.unavailable";
      console.error("publish:", e.message);
    }
  }
  return json(200, { ok: true, changed: r.changed, entry: await editEntry(body.target), waiting: await waitingCount(), published, publishError, ...(purgeError ? { purgeError } : {}), ...(searchIndexError ? { searchIndexError } : {}) });
}

/* Refresh now: the pages and the event feeds drawn again from now, for someone who may edit or publish
   words, checked here. JSON from this site only (a form elsewhere cannot send JSON without asking first),
   six an hour per person and one a minute for the whole site. It writes the revision again if the last
   write failed, makes every running copy forget the Connect list it holds, rebuilds the search index and clears its tag,
   and clears the `page` and `events` tags.
   A visitor has no way to ask for this: no query string, header or cookie on a public address does it. */
export const REFRESH_PER_PERSON = 6;
export const REFRESH_SITE_SECONDS = 60;
async function refreshRoute(req, _m, context, who) {
  if (!can(who, "site.edit") && !can(who, "site.publish")) throw new HttpError(403, "staff.forbidden");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  /* A refusal used to say when the site was last refreshed (WF89-86), but that time is the
     site-wide note: another editor's refresh, which may have completed before this editor's
     latest saves inside the window — presenting it as covering this editor's work was wrong
     (Q-3332), so a refusal now names only its scope and the client says to retry shortly.
     The per-person cap names itself as the cause. The last refresh is kept as a note beside
     the revision, written by every refresh that lands. */
  try {
    await rateLimit(`refresh:${who.sub}`, REFRESH_PER_PERSON, 3600);
  } catch (e) {
    if (e.status !== 429) throw e;
    return json(429, { ok: false, error: "refresh.soon", reference: errorReference("refresh.soon", 429, "refresh"), scope: "person" });
  }
  try {
    await rateLimit("refresh:site", 1, REFRESH_SITE_SECONDS);
  } catch (e) {
    if (e.status !== 429) throw e;
    return json(429, { ok: false, error: "refresh.soon", reference: errorReference("refresh.soon", 429, "refresh"), scope: "site" });  }
  let publishError = null, purgeError = null, searchIndexError = null, noteError = null, sharedError = null;
  /* The held catalogues are invalidated BEFORE the search index is rebuilt
     (P19-27): the rebuild draws the site from those catalogues, so forgetting
     them afterwards left the rebuilt index holding the pre-refresh copies.
     A failed invalidation is an incomplete refresh (P19-28): it is named in
     the reply and keeps the last-refresh note unwritten, like the other
     failures below, instead of being logged only. */
  await forgetSharedEverywhere().catch((e) => { sharedError = e.code || "refresh.forget-unavailable"; console.error("public content: refresh note unavailable", e.code || "error"); });
  await forgetEventsEverywhere().catch((e) => { sharedError = sharedError || e.code || "refresh.forget-unavailable"; console.error("events: the refresh note could not be written:", e.message); });
  try {
    const published = await publishRevision(who);
    if (!(await refreshSearchIndex({ revision: published?.n }))) searchIndexError = "search-index.unavailable";
  } catch (e) { publishError = e.code || "publish.unavailable"; }
  /* The Resources data tag rides with the page tags (P19-29): the refreshed
     resources catalogue is served under it, and without the clear a cached
     /api/resources answer keeps serving the pre-refresh list. */
  try { await clearTags(context, ["page", "events", "resources-data"]); } catch (e) { purgeError = e.code || "purge.unavailable"; }
  /* The last-refresh note is written only once the refresh has actually completed
     (Q-1486, T14-7): written earlier, a later site-limited 429 could name an attempt
     whose purge or index rebuild failed as the last refresh. A failed note write is
     reported in the reply, not swallowed. */
  if (!publishError && !purgeError && !searchIndexError && !sharedError) {
    try { await noteSet("last-refresh", { at: new Date().toISOString(), by: who.sub }); }
    catch (e) { noteError = e.code || "refresh-note.unavailable"; console.error("refresh note:", e.code || e.message); }
  }
  return json(200, { ok: true, ...(await publishedNow()), ...(publishError ? { publishError } : {}), ...(purgeError ? { purgeError } : {}), ...(searchIndexError ? { searchIndexError } : {}), ...(sharedError ? { sharedError } : {}), ...(noteError ? { noteError } : {}) });
}

const editsPages = (who) => { if (!can(who, "site.edit") && !can(who, "site.publish")) throw new HttpError(403, "staff.forbidden"); };

/* After a structure change or a restore: the next revision, and every page and feed cleared, since the menu is on each
   and an address that was the 404 page may be a page now. A failure leaves the change saved and says so. */
async function publishAll(who, context) {
  let published = null, publishError = null, purgeError = null, searchIndexError = null;
  try {
    published = await publishRevision(who);
    if (!(await refreshSearchIndex({ revision: published?.n }))) searchIndexError = "search-index.unavailable";
    try { await clearTags(context, ["page", "events"]); } catch (e) { purgeError = e.code || "purge.unavailable"; console.error("purge:", e.code || e.message); }
  } catch (e) {
    publishError = e.code || "publish.unavailable";
    console.error("publish:", e.message);
  }
  return { published, publishError, ...(purgeError ? { purgeError } : {}), ...(searchIndexError ? { searchIndexError } : {}) };
}

async function pagesRoute(req, _m, _c, who) {
  editsPages(who);
  return json(200, { ok: true, ...(await pagesList()) });
}

export const PAGE_ACTIONS = new Set(["add", "copy", "details", "publish", "retire", "putBack", "menu", "settings", "room", "event", "ribbons", ...SECTION_ACTIONS]);

/* One change to the pages, the menu or the site's settings. JSON from this site only; `expected` is the version the
   tab started from. Every change publishes and clears every page and feed (publishAll): the menu, the titles and the
   footer are on each. */
async function pagesChangeRoute(req, _m, context, who) {
  editsPages(who);
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  if (!PAGE_ACTIONS.has(body.action)) throw new HttpError(400, "pages.action");
  /* A change the structure itself calls publish-level (structure.mjs scopeFor) passes the
     publish gate (staff.mjs publishCheck): Connect's word now, and a recent authentication.
     Word-level changes do not. The gate runs inside changeStructure, classified from the
     same structure snapshot the change is applied from — a snapshot read here could call
     the change word-level while the snapshot the change lands on calls it publish-level
     (a draft made live in between), and the gate would never run (Q-1469). The person the
     gate returns is the person the change and its publish are written for. */
  let gated = who;
  const r = await changeStructure(who, body, async (scope, person) => {
    need(person, scope);
    gated = scope === "site.publish" ? await publishCheck(req, person) : person;
    return gated;
  });
  return json(200, { ok: true, version: r.version, ...(r.page ? { page: r.page } : {}), ...(r.section ? { section: r.section } : {}), ...(r.event ? { event: r.event } : {}), ...(await publishAll(gated, context)) });
}

/* Every room's words and step photos, for the Rooms part: a publisher's, as changing them is. */
/* Every Hub event as drawn now, for the Hub Events part: a publisher's, as changing them is. */
async function eventsRoute(req, _m, _c, who) {
  need(who, "site.publish");
  return json(200, { ok: true, ...(await eventsList()) });
}

/* Every ribbon as drawn now, for the Ribbons part: a publisher's, as changing them is. */
async function ribbonsRoute(req, _m, _c, who) {
  need(who, "site.publish");
  return json(200, { ok: true, ...(await ribbonsList()) });
}

async function roomsRoute(req, _m, _c, who) {
  need(who, "site.publish");
  return json(200, { ok: true, ...(await roomsList()) });
}

/* One page's sections, in order, and its retired ones. */
async function sectionsRoute(req, [pageId], _c, who) {
  editsPages(who);
  return json(200, { ok: true, ...(await sectionsList(pageId)) });
}

/* A page as it will be once published, drafts included, to look at in a frame at desktop and phone width. */
async function previewRoute(req, [pageId], _c, who) {
  editsPages(who);
  const { doc } = await structureNow();
  const res = await previewResponse(pageId, { edits: await revisionEdits(doc), structure: doc });
  if (!res) throw new HttpError(404, "page.unknown");
  return res;
}

/* The published versions, newest first, and the token a restore must send back. */
/* Who has been calling the timer and service doors (lib/caller-log.mjs). Publishers only —
 * the highest scope this site has; reads Blobs, no database. */
async function callersRoute(req, _m, _c, who) {
  need(who, "site.publish");
  return json(200, { ok: true, callers: await callerRows() }, { "cache-control": "no-store" });
}

async function versionsRoute(req, _m, _c, who) {
  editsPages(who);
  let versions = [], publishError = null;
  try { versions = await listRevisions(); } catch (e) { publishError = e.code || "publish.unavailable"; }
  return json(200, { ok: true, versions, expected: await restoreToken(), ...(publishError ? { publishError } : {}) });
}

/* Bring back an earlier published version as the newest: a publisher's, refused when anything changed since the list
   was read. */
async function restoreRoute(req, [n], context, who) {
  need(who, "site.publish");
  who = await publishCheck(req, who);
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  const revision = await readRevision(n);
  if (!revision) throw new HttpError(404, "versions.unknown");
  /* A revision record alone is not a published version (Q-3333): publishRevision writes
     revisions/<n> (setNew) before `current` moves, so a reserved-but-never-committed
     record can stand above the committed revision. Restore only what publication
     actually committed — a number above the current revision was never published. */
  const committed = await currentRevision();
  if (!committed || Number(revision.n ?? n) > Number(committed.n)) throw new HttpError(404, "versions.unknown");
  const r = await restoreRevision(who, revision, body.expected);
  return json(200, { ok: true, ...r, ...(await publishAll(who, context)) });
}

/* Notes mode (lib/notes.mjs): the notes editors pin to pages, behind the same scope as the edit
   button itself. A note is read and written only by someone who may edit; nothing here is served
   to a visitor, and no note is part of a page, an edit or a publish. */
async function notesListRoute(req, _m, _c, who) {
  need(who, "site.edit");
  return json(200, { ok: true, ...(await listNotes(who)) });
}

async function notesSaveRoute(req, _m, _c, who) {
  need(who, "site.edit");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  return json(200, { ok: true, ...(await saveNote(who, body)) });
}

async function notesRemoveRoute(req, _m, _c, who) {
  need(who, "site.edit");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  return json(200, { ok: true, ...(await removeNote(who, body)) });
}

async function notesClearRoute(req, _m, _c, who) {
  need(who, "site.edit");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  return json(200, { ok: true, ...(await clearNotes(who, body)) });
}

/* A file handed to a publish, as a download: the JSON at two spaces, never cached. */
const fileDownload = (name, file) => new Response(`${JSON.stringify(file, null, 2)}\n`, { status: 200, headers: {
  "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff",
  "content-disposition": `attachment; filename="${name}"`,
} });
/* The caller's own copied marker: written when they copy the notes, read back with the list. */
async function notesCopiedRoute(req, _m, _c, who) {
  need(who, "site.edit");
  const body = await readBody(req);
  if (body instanceof URLSearchParams) throw new HttpError(415, "body.type");
  return json(200, { ok: true, ...(await markCopied(who, body)) });
}

/* ?download=1 is the file a publish lays over the site: saved as content/edits.json. Changing words
   and handing them to a publish are separate permissions, so this needs site.publish. The whole
   file is the publish-level act in either representation — the plain JSON answer carries the
   same complete file as the download — so both pass the publish gate (staff.mjs publishCheck)
   before any of it is handed out (Q-1469). */
async function editsFileRoute(req, _m, _c, who) {
  need(who, "site.publish");
  who = await publishCheck(req, who);
  const file = await editsFile();
  if (new URL(req.url).searchParams.get("download") !== "1") return json(200, { ok: true, ...file, waiting: await waitingCount() });
  return fileDownload("edits.json", file);
}

/* ?download=1 is the records file a publish writes back into the content files: saved as
   content/records.json and run through ops/write-back.mjs, which writes each saved record into
   the file that holds it. Like the edits file, handing records to a publish is a separate
   permission from saving them, so this needs site.publish, and the whole file passes the
   publish gate in either representation, as the edits file does (Q-1469). */
async function recordsFileRoute(req, _m, _c, who) {
  need(who, "site.publish");
  who = await publishCheck(req, who);
  const file = await recordsFile();
  if (new URL(req.url).searchParams.get("download") !== "1") return json(200, { ok: true, ...file, waiting: await recordsWaiting() });
  return fileDownload("records.json", file);
}

/* The events between publishes (live-events.mjs). The same answer serves everyone, so the CDN holds
   it: five minutes when it came from Connect, half a minute when Connect could not be read and it is
   the publish's list. A query string is refused rather than ignored, so nobody can ask past the
   cache to Connect. The browser keeps none and asks the CDN each time, so a reload after a save or
   Refresh now shows what the CDN holds then. */
const LIVE_CACHE = { "cache-control": "public, max-age=0, must-revalidate", "netlify-cdn-cache-control": "public, durable, s-maxage=300, stale-while-revalidate=600", "netlify-cache-tag": "events" };
const STALE_CACHE = { "cache-control": "public, max-age=0, must-revalidate", "netlify-cdn-cache-control": "public, s-maxage=30", "netlify-cache-tag": "events" };

function noQuery(req) {
  if (new URL(req.url).search) throw new HttpError(400, "query.refused");
}

/* A page's event answer is also tagged for that page alone, so a save of a word on it clears the answer with the
   page (tagsFor). */
async function eventsPage(req, [pageId]) {
  noQuery(req);
  const r = await eventSections(pageId);
  if (!r) throw new HttpError(404, "not.found");
  return json(200, { ok: true, today: r.today, blocks: r.blocks }, { ...(r.stale ? STALE_CACHE : LIVE_CACHE), "netlify-cache-tag": `events,events:${pageId}` });
}

async function eventCalendar(req, [eventId]) {
  noQuery(req);
  const r = await calendarFile(eventId);
  if (!r) throw new HttpError(404, "not.found");
  return new Response(r.text, { status: 200, headers: { "content-type": "text/calendar; charset=utf-8", "x-content-type-options": "nosniff", ...(r.stale ? STALE_CACHE : LIVE_CACHE) } });
}


async function campusEventsRoute(req) {
  noQuery(req);
  const r = await campusEventsNow();
  return json(200, { ok: true, today: r.today, updated: r.updated, stale: r.stale, events: r.events, interests: r.interests, report: r.report || null }, { ...(r.stale ? STALE_CACHE : LIVE_CACHE), "netlify-cache-tag": "campus-events" });
}

/* The Resources page's whole list as it stands now (resources-data.mjs; workflow audit PF-4):
   the same held-back data the build writes beside the page, drawn at request time from the
   current catalogue, so the full list and the page's first screen cannot disagree. The
   client's fallback is the build's file, as before. */
async function resourcesDataRoute(req) {
  noQuery(req);
  const r = await resourcesDataNow();
  if (!r) return json(404, { ok: false, error: "not.found", reference: errorReference("not.found", 404, "resourcesData") });
  return json(200, r, { ...LIVE_CACHE, "netlify-cache-tag": "resources-data" });
}


async function geocodeRoute(req, _m, context) {
  /* Per-connection, like every other public route (workflow audit PF-7): the Census geocoder
     behind this is a shared public service, and an unthrottled door let one connection spend it
     — and this site's function budget — without limit. Thirty an hour fits an address lookup. */
  const q = new URL(req.url).searchParams.get("q") || "";
  if (!q.trim() || q.length > 200) return json(200, { ok: true, results: { ok: false, error: "no-match" } }, { "cache-control": "no-store" });
  await rateLimit(`geocode:${connectionHash(req, context)}`, 30, 3600);
  /* geocodeAddress throws when the Census service cannot be reached or answers
     badly; transit.mjs's contract is that this route turns that into a 502,
     not the router's generic 500. */
  let results;
  try { results = await geocodeAddress(q); }
  catch { return json(502, { ok: false, error: "geocode.unavailable" }, { "cache-control": "no-store" }); }
  return json(200, { ok: true, results }, { "cache-control": "no-store" });
}

/* The bus page's live answers: the static timetable merged with Metro's
 * GTFS-RT feeds inside transit-live.mjs, which holds the one shared read of
 * each feed. The browser keeps none (no-store: times are only useful current),
 * and the CDN holds each answer twenty seconds — inside the feed's own
 * twenty-five-second freshness window, so a crowd of tabs asking the same
 * stops costs one function call, and no answer is older than the sharing the
 * function already did. No database stands behind either answer. */
const transitCache = (vary) => ({
  "cache-control": "no-store",
  "netlify-cdn-cache-control": "public, s-maxage=20",
  "netlify-vary": vary,
});
async function transitDeparturesRoute(req) {
  const r = await transitDepartures(new URL(req.url).searchParams);
  return json(200, r, transitCache("query=stops|route"));
}

async function transitVehiclesRoute(req) {
  const r = await transitVehicles(new URL(req.url).searchParams);
  return json(200, r, transitCache("query=route"));
}

export const ROUTES = [
  ...["GET", "HEAD"].map(method => ({ name: "teamPhoto", method, pattern: /^\/api\/team-photo\/([A-Za-z0-9_-]{1,100})$/, tier: "public", run: (req, [id]) => teamPhotoResponse(req, id) })),
  { name: "teamPhotoRefresh", method: "POST", pattern: /^\/api\/team-photo-refresh$/, tier: "public", run: (req) => teamPhotoRefreshResponse(req) },
  { name: "health", method: "GET", pattern: /^\/api\/health$/, tier: "public", run: async (req) => {
      // Who is checking, by caller ID when they send one (lib/caller-log.mjs): Blobs only.
      await recordCaller({ action: "health", callerId: req.headers.get("x-badger-caller-id") || "unknown",
        token: req.headers.get("authorization") || "", userAgent: req.headers.get("user-agent") || "", verified: false });
      return json(200, { ok: true });
    } },
  { name: "formState", method: "GET", pattern: /^\/api\/forms\/([a-z0-9-]{2,40})\/state$/, tier: "public", run: formState },
  { name: "formSubmit", method: "POST", pattern: /^\/api\/forms\/([a-z0-9-]{2,40})\/submit$/, tier: "public", run: formSubmit },
  { name: "formFile", method: "POST", pattern: /^\/api\/forms\/([a-z0-9-]{2,40})\/files$/, tier: "public", run: formFile },
  { name: "eventsPage", method: "GET", pattern: /^\/api\/events\/(pg-[a-z0-9-]{2,80})$/, tier: "public", run: eventsPage },
  { name: "eventCalendar", method: "GET", pattern: /^\/api\/calendar\/([A-Za-z0-9_-]{1,120})\.ics$/, tier: "public", run: eventCalendar },
  { name: "campusEvents", method: "GET", pattern: /^\/api\/campus-events$/, tier: "public", run: campusEventsRoute },
  { name: "resourcesData", method: "GET", pattern: /^\/api\/resources$/, tier: "public", run: resourcesDataRoute },
  { name: "geocode", method: "GET", pattern: /^\/api\/geocode$/, tier: "public", run: geocodeRoute },
  { name: "transitDepartures", method: "GET", pattern: /^\/api\/transit\/departures$/, tier: "public", run: transitDeparturesRoute },
  { name: "transitVehicles", method: "GET", pattern: /^\/api\/transit\/vehicles$/, tier: "public", run: transitVehiclesRoute },
  { name: "moodRead", method: "GET", pattern: /^\/api\/mood$/, tier: "public", run: moodRead },
  { name: "moodTap", method: "POST", pattern: /^\/api\/mood$/, tier: "public", run: moodTap },
  { name: "authStart", method: "GET", pattern: /^\/api\/auth\/start$/, tier: "public", run: authStart },
  { name: "authCallback", method: "GET", pattern: /^\/api\/auth\/callback$/, tier: "public", run: authCallback },
  /* Connect's door sends its return as a form POST from Connect's own origin (H-C3), so this
     one POST is not held to the same-origin check in handle(): its guard is the state cookie,
     which finishSignIn checks before the start is spent or the code is traded. */
  { name: "authCallback", method: "POST", pattern: /^\/api\/auth\/callback$/, tier: "public", run: authCallback, formReturn: true },
  { name: "authSignOut", method: "POST", pattern: /^\/api\/auth\/signout$/, tier: "public", run: authSignOut },
  { name: "authStatus", method: "GET", pattern: /^\/api\/auth\/status$/, tier: "public", run: authStatus },
  { name: "signinQuotes", method: "GET", pattern: /^\/api\/signin-quotes$/, tier: "public", run: signinQuotesRoute },
  { name: "rightsStart", method: "POST", pattern: /^\/api\/rights\/start$/, tier: "public", run: rightsStart },
  { name: "rightsExchange", method: "POST", pattern: /^\/api\/rights\/exchange$/, tier: "public", run: rightsExchange },
  { name: "rightsSession", method: "GET", pattern: /^\/api\/rights\/session$/, tier: "public", run: rightsSession },
  { name: "rightsSessionForToken", method: "POST", pattern: /^\/api\/rights\/session$/, tier: "public", run: rightsSessionForToken },
  { name: "rightsFile", method: "POST", pattern: /^\/api\/rights\/file$/, tier: "public", run: rightsFile },
  { name: "staffMe", method: "GET", pattern: /^\/api\/staff\/me$/, tier: "director", run: staffMe },
  { name: "staffMaintenance", method: "GET", pattern: /^\/api\/staff\/maintenance$/, tier: "director", run: staffMaintenance },
  { name: "maintenanceSet", method: "POST", pattern: /^\/api\/staff\/maintenance$/, tier: "director", run: maintenanceSetRoute },
  { name: "staffRights", method: "GET", pattern: /^\/api\/staff\/rights$/, tier: "director", run: staffRights },
  { name: "staffRightsComplete", method: "POST", pattern: /^\/api\/staff\/rights\/complete$/, tier: "director", run: staffRightsComplete },
  { name: "staffClient", method: "GET", pattern: /^\/api\/staff\/client\/([a-z-]+)\.(js|mjs)$/, tier: "director", run: staffClient },
  { name: "staffForms", method: "GET", pattern: /^\/api\/staff\/forms$/, tier: "director", run: staffForms },
  { name: "staffReceipts", method: "GET", pattern: /^\/api\/staff\/forms\/([a-z0-9-]{2,40})\/receipts$/, tier: "director", run: staffReceipts },
  { name: "staffDelivery", method: "GET", pattern: /^\/api\/staff\/forms\/([a-z0-9-]{2,40})\/delivery$/, tier: "director", run: staffDelivery },
  { name: "formSwitch", method: "POST", pattern: /^\/api\/staff\/forms\/([a-z0-9-]{2,40})\/switch$/, tier: "director", run: formSwitch },
  { name: "formSettings", method: "POST", pattern: /^\/api\/staff\/forms\/([a-z0-9-]{2,40})\/settings$/, tier: "director", run: formSettings },
  { name: "staffPrograms", method: "GET", pattern: /^\/api\/staff\/programs$/, tier: "director", run: staffPrograms },
  { name: "programSwitch", method: "POST", pattern: /^\/api\/staff\/programs\/([a-z0-9-]{2,40})\/switch$/, tier: "director", run: programSwitch },
  { name: "staffRetry", method: "POST", pattern: /^\/api\/staff\/outbox\/retry$/, tier: "director", run: staffRetry },
  { name: "editSource", method: "GET", pattern: /^\/api\/staff\/edit\/source$/, tier: "director", run: editSourceRoute },
  { name: "editHistory", method: "GET", pattern: /^\/api\/staff\/edit\/history$/, tier: "director", run: editHistoryRoute },
  { name: "editSave", method: "POST", pattern: /^\/api\/staff\/edit\/save$/, tier: "director", run: editSave },
  { name: "editsFile", method: "GET", pattern: /^\/api\/staff\/edits$/, tier: "director", run: editsFileRoute },
  { name: "recordsFile", method: "GET", pattern: /^\/api\/staff\/records$/, tier: "director", run: recordsFileRoute },
  { name: "notesList", method: "GET", pattern: /^\/api\/staff\/notes$/, tier: "director", run: notesListRoute },
  { name: "notesSave", method: "POST", pattern: /^\/api\/staff\/notes\/save$/, tier: "director", run: notesSaveRoute },
  { name: "notesRemove", method: "POST", pattern: /^\/api\/staff\/notes\/remove$/, tier: "director", run: notesRemoveRoute },
  { name: "notesClear", method: "POST", pattern: /^\/api\/staff\/notes\/clear$/, tier: "director", run: notesClearRoute },
  { name: "notesCopied", method: "POST", pattern: /^\/api\/staff\/notes\/copied$/, tier: "director", run: notesCopiedRoute },
  { name: "refresh", method: "POST", pattern: /^\/api\/staff\/refresh$/, tier: "director", run: refreshRoute },
  { name: "pages", method: "GET", pattern: /^\/api\/staff\/pages$/, tier: "director", run: pagesRoute },
  { name: "pagesChange", method: "POST", pattern: /^\/api\/staff\/pages$/, tier: "director", run: pagesChangeRoute },
  { name: "preview", method: "GET", pattern: /^\/api\/staff\/preview\/(pg-[a-z0-9-]{1,60})$/, tier: "director", run: previewRoute },
  { name: "sections", method: "GET", pattern: /^\/api\/staff\/sections\/(pg-[a-z0-9-]{1,60})$/, tier: "director", run: sectionsRoute },
  { name: "rooms", method: "GET", pattern: /^\/api\/staff\/rooms$/, tier: "director", run: roomsRoute },
  { name: "staffEvents", method: "GET", pattern: /^\/api\/staff\/events$/, tier: "director", run: eventsRoute },
  { name: "staffRibbons", method: "GET", pattern: /^\/api\/staff\/ribbons$/, tier: "director", run: ribbonsRoute },
  { name: "versions", method: "GET", pattern: /^\/api\/staff\/versions$/, tier: "director", run: versionsRoute },
  { name: "callers", method: "GET", pattern: /^\/api\/staff\/callers$/, tier: "director", run: callersRoute },
  { name: "restore", method: "POST", pattern: /^\/api\/staff\/versions\/([1-9][0-9]{0,8})\/restore$/, tier: "director", run: restoreRoute },
  { name: "staffAny", method: "*", pattern: /^\/api\/staff(\/.*)?$/, tier: "director", run: async () => { throw new HttpError(404, "not.found"); } },
];

for (const r of ROUTES) if (!TIERS.has(r.tier)) throw new Error(`route ${r.name} declares no tier`);

/* What a person reads when signing in goes wrong, by error code. */
const AUTH_WHY = { "auth.unavailable": "unavailable", "auth.state": "state", "auth.expired": "expired", "auth.unreachable": "unreachable", "auth.refused": "refused", "rate.limited": "rateLimited" };

async function errorReply(req, status, code, extra = {}, headers = {}, reference = null) {
  const { pathname } = new URL(req.url);
  /* Script doors answer JSON whatever the caller asked for (burn hunt round 3): a junk
     hit on a known API address used to draw a whole page — a published-store read and a
     full render — where the JSON refusal costs neither. The person-landing flows keep
     their pages: sign-in returns, calendar files, and the no-JavaScript form and mood
     posts. */
  const personLanding = pathname.startsWith("/api/auth/") || pathname.startsWith("/api/calendar/")
    || (req.method === "POST" && (/^\/api\/forms\/[^/]+\/submit$/.test(pathname) || pathname === "/api/mood"));
  if (wantsJson(req) || (pathname.startsWith("/api/") && !personLanding)) return json(status, { ok: false, error: code, ...extra, reference }, headers);  if (pathname.startsWith("/api/calendar/") && status === 404) {
    return page(status, { id: "pg-calendar-gone", path: "/", titleKey: "calendar.gone.title" }, (ctx) => html`<section class="band" aria-labelledby="cal-h"><div class="wrap">
  <h1 id="cal-h">${ctx.t("calendar.gone.title")}</h1>
  <p>${ctx.t("calendar.gone.body")}</p>
  <p><a href="/">${ctx.t("calendar.gone.back")}</a></p>
  <p class="error-reference">${ctx.t("error.reference", { id: reference })}</p>
</div></section>`);
  }
  if (pathname.startsWith("/api/auth/")) {
    const why = AUTH_WHY[code] || "failed";
    // Back to the staff page, still carrying the page Sign in was to come back to.
    const onward = pathname === "/api/auth/start" ? returnPath(new URL(req.url).searchParams.get("return")) : "/staff/";
    const back = onward === "/staff/" ? "/staff/" : `/staff/?return=${encodeURIComponent(onward)}`;
    return page(status, { id: "pg-auth", path: "/staff/", titleKey: "auth.error.title" }, (ctx) => html`<section class="band" aria-labelledby="auth-h"><div class="wrap">
  <h1 id="auth-h">${ctx.t("auth.error.title")}</h1>
  <p>${ctx.t(`auth.error.${why}`)}</p>
  <p><a href="${back}">${ctx.t("auth.error.back")}</a></p>
  <p class="error-reference">${ctx.t("error.reference", { id: reference })}</p>
</div></section>`);
  }
  return page(status, { id: "pg-error", path: "/", titleKey: "errors.server.title" }, (ctx) => html`<section class="band" aria-labelledby="err-h"><div class="wrap">
  <h1 id="err-h">${ctx.t("errors.server.title")}</h1>
  <p>${ctx.t("errors.server.body")}</p>
  <p class="error-reference">${ctx.t("error.reference", { id: reference })}</p>
</div></section>`);
}

export async function handle(req, context) {
  const { pathname } = new URL(req.url);
  const matches = ROUTES.filter((r) => r.pattern.test(pathname));
  const route = matches.find((r) => r.method === "*" || r.method === req.method);
  if (!route) {
    const status = matches.length ? 405 : 404;
    const code = matches.length ? "method.not-allowed" : "not.found";
    return json(status, { ok: false, error: code, reference: errorReference(code, status, null) });
  }
  try {
    if (route.method === "POST" && !route.formReturn && !sameOrigin(req)) throw new HttpError(403, "origin.refused");
    /* Maintenance (maintenance.mjs): while it stands, public routes answer 503 before
       any handler runs — no database statement is made. Sign-in stays open, because it
       is how an admin gets in to lift the hold, and the health check keeps answering,
       as it never touches the database either. Director routes run as normal: a live
       staff session is the bypass, and the switch itself lives there. */
    if (route.tier === "public" && !["authStart", "authCallback", "authSignOut", "authStatus", "health"].includes(route.name)
      && (await maintenanceNow()).level !== "off") {
      return json(503, { ok: false, error: "maintenance" }, { "retry-after": String(RETRY_AFTER_SECONDS) });
    }
    const who = route.tier === "director" ? await requireDirector(req) : null;
    return await route.run(req, pathname.match(route.pattern).slice(1), context, who);
  } catch (e) {
    if (e instanceof HttpError) {
      const reply = await errorReply(req, e.status, e.code, e.extra, e.headers, errorReference(e.code, e.status, route.name));
      for (const [k, v] of Object.entries(e.headers || {})) reply.headers.set(k, v);
      return reply;
    }
    if (e?.code === "config.missing") return await errorReply(req, 503, "config.missing", {}, {}, errorReference("config.missing", 503, route.name));
    console.error(`api ${route.name}:`, e);
    return await errorReply(req, 500, "server.error", {}, {}, errorReference("server.error", 500, route.name));
  }
}
