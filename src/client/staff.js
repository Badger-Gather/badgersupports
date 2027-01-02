/* The staff page's tools, drawn once someone is signed in (netlify/lib/staff.mjs). This module is
 * the console half of the split the source-exposure audit prescribed (F-1, 15 November 2026): it is
 * never published with the site's pages. The build holds it back (.build/staff-client/, ops/build.mjs)
 * and the API serves it only to a signed-in staff session (/api/staff/client/, netlify/lib/router.mjs),
 * so the console's code and words are no longer public reading. The public half — the states before
 * sign-in, and the loading of this half once /api/staff/me answers — is src/client/staff-signin.js;
 * this half's words arrive with that answer (staffText in netlify/lib/router.mjs), not in the page.
 * Sent here with ?return=/some/page/, Sign in comes back to that page. With someone signed in:
 *   - who they are, and Sign out (a plain form, so it works however the page is);
 *   - the forms their Connect role lets them read, each with how many answers it holds and
 *     whether those reached Connect, and a button to send any still waiting; the answers
 *     themselves are read and worked in Connect, not here; and the forms it lets them open
 *     and close, with Open (asked twice) or Close;
 *   - for anyone who may change words, how to, and how many saved changes are not on the site yet;
 *   - for anyone who may change or publish words: that changes take up to 30 minutes to show, when
 *     the site last updated (or that the last update failed), and Refresh now (router.mjs, refresh);
 *   - for anyone who may publish, the edits file, for a build (netlify/lib/edits.mjs);
 *   - for anyone who may change or publish words, the pages (structure.mjs): add or copy a draft, preview it at desktop
 *     and phone width, change its title, search description and address; for a publisher, put a draft on, retire a
 *     page, reorder the menu, and change the site's name, search description and accessibility email (one save for
 *     the three); for a publisher, each room's words and its steps' words and photos; and the published versions, with
 *     Bring back for a publisher, asked twice.
 * Only what the account may use is drawn. Reading answers ends sooner than the rest of a session
 * (netlify/lib/staff.mjs, sessionFrom); after that the forms part asks for a fresh sign-in instead.
 * The shell's check that is run again wins over one still on its way, and leaving the page takes
 * the tools off it, so a page a browser keeps for Back holds no answers; coming back to it checks
 * again. Nothing here is counted, and nothing is kept in the browser.
 */

import { t } from "./text.js";

const app = document.querySelector("[data-staff-app]");
const WHEN = { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" };

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
};
const when = (iso) => new Date(iso).toLocaleString("en-US", WHEN);
const timeOnly = (iso) => new Date(iso).toLocaleTimeString("en-US", { timeZone: WHEN.timeZone, timeStyle: "short" });
const offline = () => ({ status: 0, body: {} });

/* A button at work: busy at once, so a second press does nothing. Its own words never change:
   once the wait is long enough to notice, the working words go to the page's status line
   instead, as a public form's Send keeps its word and puts "Sending…" in its status line.
   Returns the undo. */
function busy(button, words) {
  button.setAttribute("aria-busy", "true");
  const timer = setTimeout(() => { say(words); }, 200);
  return () => { clearTimeout(timer); button.removeAttribute("aria-busy"); };
}
const isBusy = (button) => button.getAttribute("aria-busy") === "true";

/* A form at work: inert for its save's flight, the lock the public form takes
   (form.js) while its send is in flight. Words typed during the flight could
   not be in the body already sent and the redraw on success would discard
   them without a word. Inert leaves every control in the form's data, so a
   read of the form during the flight still sees the answers as they stand.
   The returned undo restores editing, and every send below calls it when its
   request settles, on success and failure alike, before any redraw. */
function lockFlight(container) {
  if (!container) return () => {};
  container.inert = true;
  container.setAttribute("aria-busy", "true");
  return () => { container.inert = false; container.removeAttribute("aria-busy"); };
}

async function call(url, { method = "GET", body } = {}) {
  const res = await fetch(url, {
    method, credentials: "same-origin",
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const parsed = await res.json().catch(() => null);
  /* An unparseable body on a success status is not an empty success (Q-3355): callers key on
     status alone, so it is reported on the failure path (status 0, like offline) instead. An
     unparseable body on an error status keeps its status; the status already signals failure. */
  if (parsed === null) return res.ok ? { status: 0, body: { error: "unreadable" } } : { status: res.status, body: {} };
  return { status: res.status, body: parsed };
}

const noteBox = (words, ...more) => el("div", { className: "staff-note" }, el("p", { textContent: words }), ...more);
/* Sign in again returns to the view being worked in (WF89-84): the view is the address's
   hash, and the server keeps only a path with a view-name hash (staff.mjs, returnPath). */
const signInAgain = () => el("p", {}, el("a", { className: "btn", href: `/api/auth/start?return=${encodeURIComponent(`/staff/${location.hash || ""}`)}`, textContent: t("staff.signInAgain") }));
/* In place of the forms, once reading needs a fresh sign-in. */
const readAgain = () => noteBox(t("staff.readAgain"), signInAgain());
const isAgain = (r) => r.status === 403 && r.body.error === "auth.again";
/* In place of a publish action, once publishing needs a fresher sign-in (H-P1). */
const publishAgain = () => noteBox(t("staff.publishAgain"), signInAgain());
const isFresh = (r) => r.status === 403 && r.body.error === "auth.fresh";

/* What stands in place of something the server would not give, with its words for saying aloud:
   a fresh sign-in, the reason, or that it failed. */
function refused(r) {
  if (isAgain(r)) return [readAgain(), t("staff.readAgain")];
  if (isFresh(r)) return [publishAgain(), t("staff.publishAgain")];
  if (r.status === 401) return [noteBox(t("staff.ended"), signInAgain()), t("staff.ended")];
  if (r.status === 403) return [noteBox(t("staff.forbidden")), t("staff.forbidden")];
  return [noteBox(t("staff.loadError")), t("staff.loadError")];
}

const status = el("p", { className: "sr-only" });
status.setAttribute("role", "status");
app?.after(status);
function say(words) {
  status.textContent = "";
  // A fresh line each time, so a screen reader reads the same words twice in a row.
  requestAnimationFrame(() => { status.textContent = words; });
}

/* PUB-L10 — a panel loading again: while a part already holds content, that
   content stands and "Refreshing…" shows beside its heading; the new content
   swaps in only when its response lands. A first load (nothing standing)
   keeps the part's own loading line. Each load takes the next sequence
   number for its panel, and a response whose number is no longer the newest
   is dropped, so an older answer can never replace newer work. Unsaved
   edits stand in the way of a swap: the values a panel's controls hold are
   remembered when content is applied (and when a form in the panel is
   submitted, at which point its values are the ones being saved); if they
   have changed since, the landing response is dropped and the person's
   typing stays. The caller calls applied() once new content stands. */
function panelRefresh(section, body) {
  const heading = section.querySelector("h2");
  /* The note stands inside the heading, beside its words, and carries its
     text only while it shows: a hidden note adds nothing to the heading. */
  const note = el("span", { className: "staff-refreshing", hidden: true });
  if (heading) heading.append(" ", note);
  let seq = 0;
  let has = false;
  let snap = null;
  const values = () => [...body.querySelectorAll("input, textarea, select")].map((f) => (f.type === "checkbox" || f.type === "radio" ? (f.checked ? "1" : "0") : f.value));
  body.addEventListener("submit", () => { snap = values(); }, true);
  const showNote = () => { note.textContent = t("staff.refreshing"); note.hidden = false; };
  const hideNote = () => { note.hidden = true; note.textContent = ""; };
  return {
    begin() { const mine = ++seq; if (has) showNote(); return mine; },
    land(mine) {
      if (mine !== seq) return false;
      hideNote();
      if (!has || !snap) return true;
      const v = values();
      return v.length === snap.length && v.every((x, i) => x === snap[i]);
    },
    applied() { has = true; snap = values(); hideNote(); },
  };
}

/* ---------- forms ---------- */

/* A delivery error code in plain words (WF89-20): the codes the outbox keeps are mapped to
   the registry's lines. A code with no line adds no line of its own — the row's state already
   says the delivery stopped — and the raw code is never shown. */
function deliveryReason(code) {
  if (!code) return "";
  const key = String(code).replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, "");
  return t(`staff.delivery.reason.${key}`) || "";
}

function deliveryLine(f, connect, deliveryState = {}) {
  const d = f.delivery;
  if (!connect) return null;
  const parts = [];
  if (d.sent) parts.push(t("staff.delivery.sent", { n: d.sent }));
  if (d.pending) parts.push(t("staff.delivery.waiting", { n: d.pending }));
  if (d.failed) parts.push(t("staff.delivery.failed", { n: d.failed }));
  if (d.stuck) parts.push(t("staff.delivery.stuck", { n: d.stuck }));
  /* The other kinds beside the ingest line (WF89-19): receipts and notices held for want of a
     verified sender, with how many wait; and failed or stuck mail and backup rows, counted the
     same way as the ingest's. */
  const others = [];
  if (d.heldMail) others.push(t(deliveryState.senderVerified ? "staff.delivery.heldMail.sent" : "staff.delivery.heldMail", { n: d.heldMail }));
  if (d.mailFailed) others.push(t("staff.delivery.mailFailed", { n: d.mailFailed }));
  if (d.mailStuck) others.push(t("staff.delivery.mailStuck", { n: d.mailStuck }));
  if (d.backupFailed) others.push(t("staff.delivery.backupFailed", { n: d.backupFailed }));
  if (d.backupStuck) others.push(t("staff.delivery.backupStuck", { n: d.backupStuck }));
  const lines = [];
  if (parts.length) lines.push(el("p", { className: d.failed || d.stuck ? "staff-delivery is-failing" : "staff-delivery", textContent: parts.join(" · ") }));
  if (others.length) lines.push(el("p", { className: d.mailFailed || d.mailStuck || d.backupFailed || d.backupStuck ? "staff-delivery is-failing" : "staff-delivery", textContent: others.join(" · ") }));
  /* The one blocker the counts cannot name (3 December 2026): an answer Connect refused for
     its agreements waits for a director, and the card says so plainly. Every other stop is per
     answer, and the delivery pop-up behind View carries it, fetched live from Connect — the
     old line here, which could only repeat the one kept code in plainer words, is gone. */
  if ((d.failed || d.stuck) && d.lastError === "agreement.out-of-date")
    lines.push(el("p", { className: "staff-delivery is-failing", textContent: t("staff.delivery.blockerAgreement") }));
  return lines.length ? el("div", {}, ...lines) : null;
}

/* Open or Close for one form (router.mjs, formSwitch). Open asks again, naming the form, before anything is
   sent; Close goes at once. The chip and the button follow the server's answer, never the click. */
function switchControl(f, chip) {
  const box = el("div", { className: "staff-switch" });
  const shown = () => box.querySelector("button");
  function draw() {
    chip.className = `staff-chip is-${f.state}`;
    chip.textContent = t(f.stateReason === "scheduled" ? "staff.formSettings.scheduled" : f.stateReason === "ended" ? "staff.formSettings.ended" : `staff.forms.state.${f.state}`);
    const enabled = (f.manualState || f.state) === "open";
    const button = el("button", { type: "button", className: "btn", textContent: t(enabled ? "staff.switch.close" : "staff.switch.open") });
    button.addEventListener("click", () => (enabled ? send(button, "closed") : ask()));
    /* The button stands straight in the box: in the card the box is display:contents, so the
       button takes its place in the card's one action row, beside Work in Connect. */
    box.replaceChildren(button);
  }
  /* The seven setup fields as they will stand, for a form being opened for the first time
     (workflow review P1): the review step the retired Setup wizard ended on, kept on the card
     now that the card is the only editor. The words fall back to the form's own wording where
     no changed wording is saved, exactly as the form will show them. */
  function firstOpenReview() {
    if (!f.firstOpen || !f.settings || !f.defaults) return null;
    const value = (k) => ["opensAt", "deadline", "closesAt", "googleFormUrl"].includes(k) ? (f.settings[k] || "") : (f.settings[k] ?? f.defaults[k] ?? "");
    const label = (k) => k === "deadline" && f.key === "staff-application" ? "priority" : k === "title" ? "titleLabel" : k;
    const rows = ["title", "introduction", "closedMessage", "opensAt", "deadline", "closesAt", "googleFormUrl"].map((k) =>
      el("div", {}, el("dt", { textContent: t(`staff.formSettings.${label(k)}`) }), el("dd", { textContent: value(k) || t("staff.switch.blank") })));
    return el("div", {}, el("p", { textContent: t("staff.switch.review") }), el("dl", { className: "staff-setup-review" }, ...rows));
  }
  function ask() {
    const review = firstOpenReview();
    if (review) { askInPopUp(review); return; }
    const yes = el("button", { type: "button", className: "btn", textContent: t("staff.switch.yes") });
    const no = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.switch.cancel") });
    yes.addEventListener("click", () => send(yes, "open"));
    no.addEventListener("click", () => { draw(); shown().focus(); });
    box.replaceChildren(noteBox(t("staff.switch.confirm", { title: f.title }), el("div", { className: "staff-actions" }, no, yes)));
    yes.focus();
  }
  /* A first opening is asked in a pop-up: the same question, the same review of the seven fields as they will stand, and
     the same two answers, in the site's dialog pattern — a native dialog shown modal, as the
     edit box and the delivery pop-up are — so the card keeps its size instead of stretching
     around the review. The card underneath is not touched while the pop-up stands: Keep It
     Closed, or Escape, closes it and focus goes back to the button that was pressed; Yes,
     Open It sends as it does from the card, and the pop-up closes once the server has
     answered, leaving the card to show the result as it does today. */
  function askInPopUp(review) {
    const opener = shown();
    const yes = el("button", { type: "button", className: "btn", textContent: t("staff.switch.yes") });
    const no = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.switch.cancel") });
    const heading = el("p", { id: `switch-ask-${f.key}`, textContent: t("staff.switch.confirm", { title: f.title }) });
    const pop = el("dialog", { className: "staff-dialog" }, heading, review, el("div", { className: "staff-actions" }, no, yes));
    pop.setAttribute("aria-labelledby", heading.id);
    let sent = false;
    no.addEventListener("click", () => pop.close());
    yes.addEventListener("click", async () => {
      if (isBusy(yes)) return;
      sent = true;
      await send(yes, "open");
      if (pop.open) pop.close();
      shown()?.focus();
    });
    pop.addEventListener("close", () => { pop.remove(); const back = sent ? shown() : opener; if (back?.isConnected) back.focus(); });
    document.body.append(pop);
    pop.showModal();
    yes.focus();
  }
  async function send(button, state) {
    if (isBusy(button)) return;
    const done = busy(button, t(state === "open" ? "staff.switch.opening" : "staff.switch.closing"));
    const r = await call(`/api/staff/forms/${encodeURIComponent(f.key)}/switch`, { method: "POST", body: state === "open" ? { state, confirm: f.key } : { state } }).catch(offline);
    done();
    if (!box.isConnected) return;
    if (r.status !== 200) {
      const [why, words] = r.body.error === "switch.empty" ? [noteBox(t("staff.switch.empty")), t("staff.switch.empty")] : refused(r);
      draw();
      box.append(why);
      shown().focus();
      say(words);
      return;
    }
    f.state = r.body.state;
    f.manualState = r.body.manualState || r.body.state;
    f.stateReason = r.body.stateReason;
    draw();
    const words = [t(f.stateReason === "scheduled" ? "staff.formSettings.enabledLater" : f.stateReason === "ended" ? "staff.formSettings.ended" : f.state === "open" ? "staff.switch.opened" : "staff.switch.closed", { title: f.title }), r.body.purgeError ? t("staff.switch.slow") : ""].filter(Boolean).join(" ");
    box.append(el("p", { textContent: words }));
    shown().focus();
    say(words);
  }
  draw();
  return box;
}

function formSettingsControl(f, connect, saved) {
  if (!f.settings || !f.canSwitch) return null;
  const summary = el("summary", { textContent: t("staff.formSettings.title") });
  const box = el("details", { className: "staff-form-settings" }, summary);
  const inputs = {}, initial = {}, fields = [];
  for (const k of ["title", "introduction", "closedMessage", "opensAt", "deadline", "closesAt", "googleFormUrl"]) {
    const date = ["opensAt", "closesAt", "deadline"].includes(k);
    /* The Google Form link is the switch's field, not the wording's: gated and read like the dates.
       The word fields are the switch's too, and show only while Connect is on: they save through
       to Connect's wording store, which is the one place a form's words live. */
    const switched = date || k === "googleFormUrl";
    if (!switched && !connect) continue;
    /* An introduction carrying structured blocks is not offered as a text
       field: its flattened text cannot be mapped back onto its parts, so any
       change the field appeared to accept would be refused at the save. */
    if (k === "introduction" && f.introEditable === false) continue;
    const value = switched ? f.settings[k] : f.settings[k] ?? f.defaults[k];
    const input = el(date || k === "title" || k === "googleFormUrl" ? "input" : "textarea", { ...(date ? { type: "datetime-local" } : k === "title" ? { type: "text", maxLength: 200 } : k === "googleFormUrl" ? { type: "text", maxLength: 2000 } : { rows: 4, maxLength: 8000 }), value: value || "" });
    input.id = `settings-${f.key}-${k}`; inputs[k] = input; initial[k] = input.value;
    const label = k === "deadline" && f.key === "staff-application" ? "priority" : k === "title" ? "titleLabel" : k;
    fields.push(el("div", { className: "field" }, el("label", { htmlFor: input.id, textContent: t(`staff.formSettings.${label}`) }), input));
  }
  const note = el("p", { textContent: t("staff.formSettings.help") });
  /* What the retired Setup wizard showed around these same fields, kept on the card: the
     caution for this form's kind, who receives its answers, what saving here does not do, and
     the form itself. The wizard's caution choice moves with them. */
  const warning = f.key === "email-list" ? "membership" : ["staff-application", "volunteer-application", "recommendation-letter"].includes(f.key) ? "recruitment" : f.key === "resource-request" ? "materials" : "delivery";
  const setupLines = el("div", { className: "staff-form-setup-lines" },
    el("p", { className: "staff-note", textContent: t(`staff.setup.warning.${warning}`) }),
    f.workflow ? el("p", { textContent: t("staff.setup.receiving", { owner: f.workflow.owner, destination: t(`staff.setup.destination.${f.workflow.destination}`) }) }) : null,
    el("p", { className: "staff-note", textContent: t("staff.setup.deliveryNote") }),
    el("p", {}, el("a", { href: `/forms/${encodeURIComponent(f.key)}/`, target: "_blank", rel: "noopener", textContent: t("staff.setup.viewForm") })));
  const error = el("p", { role: "alert", hidden: true });
  const reloadBox = el("div", { className: "staff-actions", hidden: true });
  const button = el("button", { type: "submit", className: "btn", textContent: t("staff.formSettings.save") });
  const cancel = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel") });
  cancel.addEventListener("click", () => { for (const [k, input] of Object.entries(inputs)) input.value = initial[k]; error.hidden = true; reloadBox.hidden = true; box.open = false; summary.focus(); });
  const form = el("form", { noValidate: true }, note, setupLines, ...fields, error, reloadBox, el("div", { className: "staff-actions" }, cancel, button));
  /* Each settings code names its field (WF89-85): the message names the field and focus goes to it. */
  const FIELD_FOR = { "settings.date": ["opensAt", "closesAt", "deadline"], "settings.order": ["closesAt", "opensAt"], "settings.url": ["googleFormUrl"], "settings.words": ["title", "introduction", "closedMessage"] };
  /* The in-place reload, for a conflict: the current settings are read again, fields
     nobody typed in take the new values, and typed entries stay — no page reload. */
  async function reloadSettings(btn) {
    if (isBusy(btn)) return;
    const done = busy(btn, t("staff.formSettings.reloading"));
    const r = await call("/api/staff/forms").catch(offline); done();
    if (!form.isConnected) return;
    const fresh = r.status === 200 && r.body.forms?.find(x => x.key === f.key);
    if (!fresh?.settings) { error.textContent = t("staff.loadError"); say(error.textContent); return; }
    for (const [k, input] of Object.entries(inputs)) {
      const switched = ["opensAt", "closesAt", "deadline", "googleFormUrl"].includes(k);
      const freshValue = (switched ? fresh.settings[k] : fresh.settings[k] ?? fresh.defaults?.[k]) || "";
      if (input.value === initial[k]) input.value = freshValue;
      initial[k] = freshValue;
    }
    f.settings = fresh.settings;
    error.hidden = true; reloadBox.hidden = true;
    say(t("staff.formSettings.reloaded"));
  }
  form.addEventListener("submit", async e => {
    e.preventDefault(); if (isBusy(button)) return;
    const body = { ...f.settings };
    for (const [k,input] of Object.entries(inputs)) if (input.value !== initial[k]) body[k] = input.value;
    const done = busy(button, t("staff.formSettings.saving"));
    const unlock = lockFlight(form);
    const r = await call(`/api/staff/forms/${encodeURIComponent(f.key)}/settings`, { method: "POST", body }).catch(offline); done(); unlock();
    if (!form.isConnected) return;
    if (r.status !== 200) {
      error.hidden = false;
      const code = r.body.error || "";
      const fieldKey = (FIELD_FOR[code] || []).find(k => inputs[k]);
      error.textContent = t(code === "settings.conflict" ? (r.body.wordsSaved ? "staff.formSettings.conflictWordsSaved" : "staff.formSettings.conflict") : FIELD_FOR[code] ? `staff.formSettings.error.${code.split(".")[1]}` : code.startsWith("settings.") ? "staff.formSettings.invalid" : r.status === 403 ? "staff.forbidden" : "staff.loadError");
      reloadBox.hidden = code !== "settings.conflict";
      if (code === "settings.conflict") {
        const rb = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.formSettings.reload") });
        rb.addEventListener("click", () => reloadSettings(rb));
        reloadBox.replaceChildren(rb);
      }
      say(error.textContent);
      if (fieldKey) inputs[fieldKey].focus();
      return;
    }
    saved(r.body.forms.find(x => x.key === f.key));
    say(t("staff.formSettings.saved") + (r.body.purgeError ? " " + t("staff.switch.slow") : "") + (r.body.drawError ? " " + t("staff.formSettings.drawStale") : ""));
  });
  box.append(form); return box;
}

/* A form's saved dates are Chicago wall times (netlify/lib/form-settings.mjs), not instants:
   they are shown as written, so the line reads the same in any browser. */
const whenLocal = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || "");
  if (!m) return v || "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
};

/* The delivery receipts for one form: reference, time, and delivery state — never the answers
   themselves, which are read and worked only in Connect. This is the arrival check: a director
   who sends a test submission can see that it arrived and how its delivery stands. */
function receiptsTable(r) {
  const cols = [{ id: "#ref", label: t("staff.receipts.ref") }, { id: "#at", label: t("staff.receipts.received") }, { id: "#to", label: t("staff.receipts.delivery") }];
  const head = el("tr", {}, ...cols.map((c) => el("th", { scope: "col", textContent: c.label })));
  const rows = r.items.map((it) => el("tr", {},
    el("th", { scope: "row", textContent: it.ref }),
    el("td", { textContent: when(it.receivedAt) }),
    el("td", { textContent: t(`staff.receipts.state.${it.delivery}`) })));
  const caption = el("caption", { textContent: t("staff.receipts.caption", { title: r.title, shown: r.items.length, total: r.total }) });
  const box = el("div", { className: "staff-table", tabIndex: 0 }, el("table", {}, caption, el("thead", {}, head), el("tbody", {}, ...rows)));
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", t("staff.receipts.region", { title: r.title }));
  return box;
}

/* ---------- the delivery pop-up ---------- */

/* Why a form's answers stopped, in a pop-up on this page. View fetches the detail live:
   this site's own held, failed and stuck rows for the form, and what Connect holds for the same
   answers — its state there, its files, and the mail Connect queued for it, with the failure
   reason Connect's mailer recorded, word for word. No answer content is in either read. Where
   the fix is this site's to make, the pop-up offers it (Send Waiting Answers Now); where the
   fix is a person's elsewhere — a verified sender the owner sets, agreements a director reviews
   in Connect — the pop-up says so in plain words and offers no button away. */
const DETAIL_STATUS = { new: "new", seen: "seen", done: "done", archived: "archived", sent: "sent", pending: "pending", subscribed: "subscribed", not_joined: "notJoined" };
let detailBox = null;
function openDeliveryDetail(f) {
  /* A dialog the pagehide cleanup removed is recreated (Q-2557): a detached
     node is never re-appended by showModal on the stale reference. */
  if (!detailBox || !detailBox.box.isConnected) {
    const body = el("div", { className: "staff-detail" });
    /* The pop-up's actions share one row at its foot: Send Waiting Answers Now stands beside
       Close from the start, hidden until the fetched detail says a stopped delivery can be
       tried again — a row's buttons sit on one line, never stacked. */
    const again = el("button", { type: "button", className: "btn", hidden: true, textContent: t("staff.retry") });
    const close = el("button", { type: "button", className: "btn", textContent: t("staff.delivery.detail.close") });
    const heading = el("h3", { textContent: t("staff.delivery.detail.title") });
    const refreshNote = el("span", { className: "staff-refreshing", textContent: t("staff.refreshing"), hidden: true });
    const box = el("dialog", { className: "staff-dialog" },
      heading, refreshNote, body,
      el("div", { className: "staff-actions" }, again, close));
    close.addEventListener("click", () => box.close());
    again.addEventListener("click", async () => {
      if (isBusy(again)) return;
      const done = busy(again, t("staff.retrying"));
      const r = await call("/api/staff/outbox/retry", { method: "POST", body: {} }).catch(offline);
      done();
      if (!again.isConnected) return;
      if (r.status !== 200) { const [, words] = refused(r); say(words); return; }
      say(t("staff.retried", { sent: r.body.sent || 0, failed: r.body.failed || 0 }));
      loadDeliveryDetail(detailBox.form, detailBox.body);
    });
    document.body.append(box);
    detailBox = { box, body, again, form: f, refreshNote, seq: 0, hasContent: false, shownFor: null };
  }
  const { box, body, again } = detailBox;
  detailBox.form = f;
  again.hidden = true;
  /* PUB-L10: reopened for the form whose detail already stands, the detail
     stays and "Refreshing…" shows beside the heading until the new answer
     lands; a first opening, or one for another form, takes the loading line. */
  if (detailBox.hasContent && detailBox.shownFor === f) detailBox.refreshNote.hidden = false;
  else body.replaceChildren(el("p", { textContent: t("staff.delivery.detail.loading") }));
  if (!box.open) box.showModal();
  loadDeliveryDetail(f, body);
}

async function loadDeliveryDetail(f, body) {
  const mine = detailBox ? ++detailBox.seq : 0;
  const r = await call(`/api/staff/forms/${encodeURIComponent(f.key)}/delivery`).catch(offline);
  if (!body.isConnected) return;
  /* The pop-up is one shared dialog: a response lands only in the opening that
     asked for it (Q-1407). Reopened for another form while this read was in
     flight, the dialog no longer shows the form this answer describes, and
     the answer is dropped rather than drawn over the new form's loading line.
     A read superseded by a newer one for the same opening is dropped the
     same way (PUB-L10 sequencing). */
  if (detailBox && detailBox.seq !== mine) return;
  if (!detailBox || detailBox.form !== f) return;
  detailBox.refreshNote.hidden = true;
  if (r.status !== 200) { const [why, words] = refused(r); detailBox.again.hidden = true; body.replaceChildren(why); detailBox.hasContent = true; detailBox.shownFor = f; say(words); return; }
  const view = deliveryDetailView(r.body, f);
  body.replaceChildren(...view.nodes);
  detailBox.hasContent = true;
  detailBox.shownFor = f;
  detailBox.again.hidden = !view.canRetry;
  say(t("staff.delivery.detail.title"));
}

/* The pop-up's insides: the form's name, then one block per stopped answer. Each block is
   the answer's reference over a facts list — short labelled rows in the site's label-and-value
   pattern: when it arrived, the cycle link it arrived by (recommendation letters), where it
   stands here, where it stands in Connect, its files and
   Connect's mail where there are any, and why it stopped where a reason is recorded (this
   site's reason in plain words; Connect's recorded reason word for word). A row with no fact
   behind it is not shown. At the foot, what would fix it, one line per fix. The view also
   says whether a stopped delivery can be tried again; the retry button itself stands in the
   pop-up's foot, beside Close. */
function deliveryDetailView(d, f) {
  const nodes = [el("p", { className: "staff-detail-form", textContent: d.title })];
  if (d.connectAsked && !d.connect) nodes.push(el("p", { textContent: t("staff.delivery.detail.noConnect") }));
  let senderFix = false, agreementFix = false, backupFix = false, canRetry = false;
  const stack = (list) => list.flatMap((line, i) => (i ? [el("br"), line] : [line]));
  for (const a of d.answers) {
    const here = [], whys = [];
    for (const row of a.rows) {
      const kind = t(`staff.delivery.detail.kind.${row.kind}`);
      if (row.state === "failed") { here.push(t(row.attempts === 1 ? "staff.delivery.detail.failed.one" : "staff.delivery.detail.failed.other", { kind, n: row.attempts, time: timeOnly(row.nextAt) })); canRetry = true; }
      else if (row.state === "stuck") { here.push(t("staff.delivery.detail.stuck", { kind, n: row.attempts })); canRetry = true; }
      else if (row.state === "held") {
        here.push(t("staff.delivery.detail.held", { kind }));
        if (row.holdReason === "sender-unverified") senderFix = true;
      }
      const reason = row.lastError ? deliveryReason(row.lastError)
        : row.holdReason && row.holdReason !== "sender-unverified" ? deliveryReason(row.holdReason) : "";
      if (reason && !whys.includes(reason)) whys.push(reason);
      if (row.lastError === "agreement.out-of-date" || row.holdReason === "agreement.out-of-date") agreementFix = true;
      if (row.kind === "backup" && !d.backupSet) backupFix = true;
    }
    const rows = [];
    const fact = (label, ...value) => rows.push(el("dt", { textContent: label }), el("dd", {}, ...value));
    fact(t("staff.delivery.detail.received"), when(a.receivedAt));
    if (a.cycle) fact(t("staff.delivery.detail.label.cycle"),
      a.cycle.state === "cycle" ? a.cycle.id : t(`staff.delivery.detail.cycle.${a.cycle.state}`));
    if (here.length) fact(t("staff.delivery.detail.label.here"), ...stack(here));
    const c = d.connect?.[a.ref];
    if (d.connect) {
      if (!c?.held) fact(t("staff.delivery.detail.label.connect"), t("staff.delivery.detail.notHeld"));
      else {
        const statusWord = t(`staff.delivery.detail.status.${DETAIL_STATUS[c.status] || "none"}`) || c.status;
        fact(t("staff.delivery.detail.label.connect"), t("staff.delivery.detail.stateLine", { status: statusWord, time: timeOnly(c.updatedAt) }));
        const fileParts = [];
        if (c.files?.listed) fileParts.push(t(c.files.arrived >= c.files.listed ? "staff.delivery.detail.filesAll" : "staff.delivery.detail.filesSome", { n: c.files.listed, arrived: c.files.arrived }));
        if (c.files?.arriving) fileParts.push(t(c.files.arriving === 1 ? "staff.delivery.detail.filesArriving.one" : "staff.delivery.detail.filesArriving.other", { n: c.files.arriving }));
        if (fileParts.length) fact(t("staff.delivery.detail.label.files"), fileParts.join(" · "));
        const mail = [];
        for (const m of c.mail || []) {
          const kind = t(`staff.delivery.detail.ckind.${m.kind}`);
          if (m.heldAt) mail.push(t("staff.delivery.detail.held", { kind }));
          else if (m.state === "sent") mail.push(t("staff.delivery.detail.sentAt", { kind, time: timeOnly(m.sentAt) }));
          else if (m.state === "failed") { mail.push(t("staff.delivery.detail.cfailed", { kind })); if (m.error && !whys.includes(m.error)) whys.push(m.error); }
          else if (m.state === "sending") mail.push(t("staff.delivery.detail.sending", { kind }));
          else if (m.state === "removed") mail.push(t("staff.delivery.detail.removed", { kind }));
          else mail.push(t("staff.delivery.detail.queued", { kind }));
        }
        if (mail.length) fact(t("staff.delivery.detail.label.mail"), ...stack(mail));
      }
    }
    if (whys.length) fact(t("staff.delivery.detail.label.why"), ...stack(whys));
    nodes.push(el("div", { className: "staff-detail-answer" },
      el("h4", { textContent: a.ref }),
      el("dl", { className: "facts" }, ...rows)));
  }
  if (!d.answers.length) nodes.push(el("p", { textContent: t("staff.delivery.detail.empty") }));
  const fixes = [];
  if (senderFix) fixes.push(el("p", { textContent: t("staff.delivery.detail.fixSender") }));
  if (agreementFix) fixes.push(el("p", { textContent: t("staff.delivery.detail.fixAgreement") }));
  if (backupFix) fixes.push(el("p", { textContent: t("staff.delivery.detail.fixBackup") }));
  if (fixes.length) nodes.push(el("div", { className: "staff-detail-fixes" }, el("h4", { textContent: t("staff.delivery.detail.fixTitle") }), ...fixes));
  return { nodes, canRetry };
}

function formCard(f, connect, connectUrl, deliveryState = {}) {
  const panel = el("div", { className: "staff-answers", id: `receipts-${f.key}`, hidden: true });
  const toggle = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.receipts.show") });
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", panel.id);
  toggle.addEventListener("click", async () => {
    if (isBusy(toggle)) return;
    const open = toggle.getAttribute("aria-expanded") === "true";
    if (open) {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.textContent = t("staff.receipts.show");
      return;
    }
    const done = busy(toggle, t("staff.receipts.loading"));
    const r = await call(`/api/staff/forms/${encodeURIComponent(f.key)}/receipts`).catch(offline);
    done();
    if (!toggle.isConnected) return; // the page was left or drawn again meanwhile
    if (r.status !== 200) {
      // The reason shows where the receipts would be; Show receipts again tries again.
      const [box, words] = refused(r);
      panel.replaceChildren(box);
      panel.hidden = false;
      say(words);
      return;
    }
    panel.replaceChildren(r.body.items.length ? receiptsTable(r.body) : el("p", { textContent: t("staff.receipts.none") }));
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    toggle.textContent = t("staff.receipts.hide");
  });
  const state = el("span", { className: `staff-chip is-${f.state}`, textContent: t(`staff.forms.state.${f.state}`) });
  // A form someone may switch but not read shows its title and switch only: no counts.
  const read = f.canRead !== false;
  /* View, when any delivery on this form has stopped: the pop-up above, which asks Connect
     itself. There is no Work in Connect button on this card any more; the section's own link at the foot stays for the whole queue. */
  const d = f.delivery || {};
  const stopped = (d.failed || 0) + (d.stuck || 0) + (d.held || 0) + (d.heldMail || 0) + (d.mailFailed || 0) + (d.mailStuck || 0) + (d.backupFailed || 0) + (d.backupStuck || 0);
  const view = read && stopped > 0 ? el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.delivery.view") }) : null;
  view?.addEventListener("click", () => openDeliveryDetail(f));
  /* The saved start and stop on the card's face, beside the switch they govern, so neither has
     to be opened out of the fold to be checked. Only for a form whose dates are set. */
  /* Each date a labelled fact — its name in bold, then the date — never two dates joined
     into one prose line. */
  const dateFact = (label, v) => el("span", { className: "staff-fact" }, el("span", { className: "staff-fact-label", textContent: `${label}:` }), ` ${whenLocal(v)}`);
  const dates = f.settings && (f.settings.opensAt || f.settings.closesAt)
    ? el("p", { className: "staff-form-dates" },
        ...(f.settings.opensAt ? [dateFact(t("staff.formSettings.opensAt"), f.settings.opensAt)] : []),
        ...(f.settings.closesAt ? [dateFact(t("staff.formSettings.closesAt"), f.settings.closesAt)] : []))
    : null;
  /* A form sending people to a Google Form has no Open or Close: the link in its settings is its switch. */
  const switchEl = f.canSwitch && f.state !== "elsewhere" ? switchControl(f, state) : null;
  /* One action row for the card (action buttons that
     belong to one row sit on ONE line): the answers toggle, the delivery view button and
     the switch stand together. The switch used to stand in its own row under the Connect
     link, so the two read as one stacked pair. The saved dates keep their own line under
     the panel. */
  const actionsRow = (read && (f.total || view)) || switchEl
    ? el("div", { className: "staff-actions" }, read && f.total ? toggle : null, view, switchEl) : null;
  const card = el("li", { className: "staff-form" },
    el("h3", {}, el("span", { textContent: f.title }), " ", state),
    read ? el("p", { textContent: f.total ? `${t(f.total === 1 ? "staff.forms.count.one" : "staff.forms.count.other", { n: f.total })} · ${t("staff.forms.latest", { when: when(f.latest) })}` : t("staff.forms.none") }) : null,
    read ? deliveryLine(f, connect, deliveryState) : null,
    actionsRow,
    read ? panel : null,
    dates,
    formSettingsControl(f, connect, updated => { const next = formCard(updated, connect, connectUrl, deliveryState); card.replaceWith(next); next.querySelector("summary")?.focus(); }));
  card.dataset.formCard = f.key;
  return card;
}

function formsSection(me, onData) {
  const list = el("ul", { className: "staff-forms" });
  /* First-time setup, as reading only: the card below is the editor, and this names the order
     its controls are used in. It edits nothing itself, and it stands only for someone who may
     configure a form, as the Setup launch it replaces did. */
  const guide = el("details", { className: "staff-guide", hidden: true },
    el("summary", { textContent: t("staff.forms.guideTitle") }),
    el("ol", {},
      el("li", { textContent: t("staff.forms.guideStep1") }),
      el("li", { textContent: t("staff.forms.guideStep2") }),
      el("li", { textContent: t("staff.forms.guideStep3") })));
  /* Show only the forms carrying a failed or stuck delivery. The tick stands only while some
     form does, and a list drawn again with none left clears it, so the filter never hides the
     whole list behind a problem that has gone. */
  let onlyProblems = false;
  const problems = new Map();
  const problemsTick = el("input", { type: "checkbox" });
  const problemsWrap = el("div", { className: "staff-actions", hidden: true },
    el("label", {}, problemsTick, " ", t("staff.forms.problemsOnly")));
  problemsTick.addEventListener("change", () => {
    onlyProblems = problemsTick.checked;
    for (const card of list.querySelectorAll("[data-form-card]")) card.hidden = onlyProblems && !problems.get(card.dataset.formCard);
    say(t("staff.forms.problemsOnly"));
  });
  const off = el("p", { className: "staff-note", textContent: t("staff.delivery.off"), hidden: true });
  const retry = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.retry"), hidden: true });
  const retryProblem = el("div", { hidden: true });
  const again = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.tryAgain") });
  const work = me.connectUrl ? el("a", { className: "btn btn--quiet", href: `${me.connectUrl}/`, textContent: t("staff.answers.openConnect") }) : null;

  function draw(r) {
    problems.clear();
    for (const f of r.forms) problems.set(f.key, !!(f.delivery?.failed || f.delivery?.stuck || f.delivery?.mailFailed || f.delivery?.mailStuck || f.delivery?.backupFailed || f.delivery?.backupStuck));
    problemsWrap.hidden = !r.forms.some((f) => problems.get(f.key));
    if (problemsWrap.hidden) onlyProblems = false;
    problemsTick.checked = onlyProblems;
    list.replaceChildren(...r.forms.map((f) => { const card = formCard(f, r.connect, me.connectUrl, r.deliveryState); card.hidden = onlyProblems && !problems.get(f.key); return card; }));
    guide.hidden = !r.forms.some(f => f.settings && (f.canEdit || f.canSwitch));
    if (!r.forms.length) list.replaceChildren(el("li", { textContent: t("staff.forms.empty") }));
    off.hidden = r.connect;
    retry.hidden = !r.connect || !r.forms.some((f) => f.delivery?.pending || f.delivery?.failed || f.delivery?.stuck);
    /* The overview hears what the forms are carrying: answers waiting, failed or stuck, or no Connect at all. */
    onData?.({ connect: !!r.connect, pending: r.forms.reduce((n, f) => n + (f.delivery?.pending || 0), 0), failed: r.forms.reduce((n, f) => n + (f.delivery?.failed || 0), 0), stuck: r.forms.reduce((n, f) => n + (f.delivery?.stuck || 0), 0),
      heldMail: r.forms.reduce((n, f) => n + (f.delivery?.heldMail || 0), 0), senderVerified: !!r.deliveryState?.senderVerified,
      otherFailed: r.forms.reduce((n, f) => n + (f.delivery?.mailFailed || 0) + (f.delivery?.backupFailed || 0), 0),
      otherStuck: r.forms.reduce((n, f) => n + (f.delivery?.mailStuck || 0) + (f.delivery?.backupStuck || 0), 0) });
  }
  retry.addEventListener("click", async () => {
    if (isBusy(retry)) return;
    const done = busy(retry, t("staff.retrying"));
    const r = await call("/api/staff/outbox/retry", { method: "POST", body: {} }).catch(offline);
    done();
    if (!retry.isConnected) return;
    if (r.status !== 200) {
      const [box, words] = refused(r);
      if (isAgain(r) || r.status === 401) retry.hidden = true;
      retryProblem.replaceChildren(box);
      retryProblem.hidden = false;
      say(words);
      return;
    }
    retryProblem.hidden = true;
    draw(r.body);
    say(t("staff.retried", { sent: r.body.sent, failed: r.body.failed }));
  });

  /* The list, and Try again in its place when it fails to load. */
  async function load() {
    const mine = panel.begin();
    const had = document.activeElement === again;
    const done = busy(again, t("staff.tryAgain"));
    const r = await call("/api/staff/forms").catch(offline);
    done();
    if (!section.isConnected) return; // the page was left meanwhile
    if (!panel.land(mine)) return;
    if (r.status === 200) { draw(r.body); panel.applied(); return; }
    const [box, words] = refused(r);
    if (r.status !== 401 && r.status !== 403) box.append(el("p", {}, again));
    list.replaceChildren(el("li", {}, box));
    panel.applied();
    if (had) again.focus();
    say(words);
  }
  again.addEventListener("click", () => { if (!isBusy(again)) load(); });

  const section = el("section", { className: "staff-part" }, el("h2", { id: "staff-forms-h", textContent: t("staff.forms.title") }),
    el("p", { textContent: t("staff.forms.how") }), me.readAgain ? readAgain() : null, off, guide, problemsWrap, list, retryProblem,
    el("div", { className: "staff-actions" }, retry, ...(work ? [work] : [])));
  section.setAttribute("aria-labelledby", "staff-forms-h");
  const panel = panelRefresh(section, list);
  load();
  return section;
}

/* ---------- programs ---------- */

/* On or Off for one program's requesting (router.mjs, programSwitch). Off asks again, naming the
   program, before anything is sent; On goes at once. The chip and the button follow the server's
   answer, never the click. */
function programSwitchControl(p, chip, onChange) {
  const box = el("div", { className: "staff-switch" });
  const shown = () => box.querySelector("button");
  function draw() {
    chip.className = `staff-chip is-${p.requesting ? "open" : "closed"}`;
    chip.textContent = t(p.requesting ? "staff.programs.state.on" : "staff.programs.state.off");
    const button = el("button", { type: "button", className: "btn btn--quiet", textContent: t(p.requesting ? "staff.programs.switch.off" : "staff.programs.switch.on") });
    button.addEventListener("click", () => (p.requesting ? ask() : send(button, "on")));
    box.replaceChildren(el("div", { className: "staff-actions" }, button));
  }
  function ask() {
    const yes = el("button", { type: "button", className: "btn", textContent: t("staff.programs.yes") });
    const no = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.programs.cancel") });
    yes.addEventListener("click", () => send(yes, "off"));
    no.addEventListener("click", () => { draw(); shown().focus(); });
    box.replaceChildren(noteBox(t("staff.programs.confirm", { name: p.name }), el("div", { className: "staff-actions" }, no, yes)));
    yes.focus();
  }
  async function send(button, state) {
    if (isBusy(button)) return;
    const done = busy(button, t(state === "off" ? "staff.programs.turningOff" : "staff.programs.turningOn"));
    const r = await call(`/api/staff/programs/${encodeURIComponent(p.key)}/switch`, { method: "POST", body: state === "off" ? { state, confirm: p.key } : { state } }).catch(offline);
    done();
    if (!box.isConnected) return;
    if (r.status !== 200) {
      const [why, words] = refused(r);
      draw();
      box.append(why);
      shown().focus();
      say(words);
      return;
    }
    const next = r.body.programs?.find((x) => x.key === p.key);
    if (next) {
      p.requesting = next.requesting;
      if (next.forms) { p.forms = next.forms; delete p.formsHidden; }
      else if (next.formsHidden) { p.formsHidden = true; delete p.forms; }
    }
    draw();
    onChange?.();
    const words = [t(p.requesting ? "staff.programs.turnedOn" : "staff.programs.turnedOff", { name: p.name }), r.body.purgeError ? t("staff.switch.slow") : "", r.body.searchIndexError ? t("staff.edit.staleSearch") : ""].filter(Boolean).join(" ");
    box.append(el("p", { textContent: words }));
    shown().focus();
    say(words);
  }
  draw();
  return box;
}

/* One form a program is requested through, as the Programs view shows it: its title, its own
   state chip, and its saved window when the reader may see it — the same face the form's card
   in the Forms view wears. Read-only: the form's switch and settings stay in the Forms view. */
function programFormRow(f) {
  const chip = el("span", { className: `staff-chip is-${f.state}`, textContent: t(`staff.forms.state.${f.state}`) });
  const dates = (f.opensAt || f.closesAt)
    ? el("p", { className: "staff-form-dates", textContent: [f.opensAt && `${t("staff.formSettings.opensAt")}: ${whenLocal(f.opensAt)}`, f.closesAt && `${t("staff.formSettings.closesAt")}: ${whenLocal(f.closesAt)}`].filter(Boolean).join(" · ") })
    : null;
  return el("li", {}, el("p", {}, el("span", { textContent: f.title }), " ", chip), dates);
}

/* Whether someone can request this program now, from both layers the Programs view shows:
   the program's own switch, and the state of the forms that carry its choices (router.mjs,
   programsWithForms). A program whose forms the reader may not see gets no answer here —
   the formsHidden note stands in its place — and a program no form carries is answered by
   its switch alone, which its chip already states. */
function programNow(p) {
  if (!p.forms?.length) return null;
  if (!p.requesting) return t("staff.programs.now.off");
  const open = p.forms.find((f) => f.state === "open");
  if (open) return t("staff.programs.now.formOpen", { form: open.title });
  const elsewhere = p.forms.find((f) => f.state === "elsewhere");
  if (elsewhere) return t("staff.programs.now.formElsewhere", { form: elsewhere.title });
  return t("staff.programs.now.formClosed", { form: p.forms[0].title });
}

/* The form layer under one program's switch: the answer line, then the forms themselves.
   Redrawn whenever the switch moves, from the answer the switch itself brought back. */
function programLayers(p) {
  if (p.formsHidden) return [el("p", { textContent: t("staff.programs.formsHidden") })];
  if (!p.forms?.length) return [];
  const now = programNow(p);
  return [
    ...(now ? [el("p", { className: "staff-program-now", textContent: now })] : []),
    el("p", { className: "staff-program-through", textContent: t("staff.programs.through") }),
    el("ul", { className: "staff-program-forms" }, ...p.forms.map(programFormRow)),
  ];
}

function programCard(p, canSwitch) {
  const chip = el("span", { className: `staff-chip is-${p.requesting ? "open" : "closed"}`, textContent: t(p.requesting ? "staff.programs.state.on" : "staff.programs.state.off") });
  const layers = el("div", { className: "staff-program-layers" });
  const drawLayers = () => layers.replaceChildren(...programLayers(p));
  const card = el("li", { className: "staff-form" },
    el("h3", {}, el("span", { textContent: p.name }), " ", chip),
    canSwitch ? programSwitchControl(p, chip, drawLayers) : null,
    layers);
  drawLayers();
  return card;
}

function programsSection(me) {
  const list = el("ul", { className: "staff-forms" });
  const again = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.tryAgain") });
  function draw(r) {
    list.replaceChildren(...r.programs.map((p) => programCard(p, r.canSwitch)));
  }
  async function load() {
    const mine = panel.begin();
    const had = document.activeElement === again;
    const done = busy(again, t("staff.tryAgain"));
    const r = await call("/api/staff/programs").catch(offline);
    done();
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status === 200) { draw(r.body); panel.applied(); return; }
    const [box, words] = refused(r);
    if (r.status !== 401 && r.status !== 403) box.append(el("p", {}, again));
    list.replaceChildren(el("li", {}, box));
    panel.applied();
    if (had) again.focus();
    say(words);
  }
  again.addEventListener("click", () => { if (!isBusy(again)) load(); });
  const section = el("section", { className: "staff-part" }, el("h2", { id: "staff-programs-h", textContent: t("staff.programs.title") }), el("p", { textContent: t("staff.programs.how") }), list);
  section.setAttribute("aria-labelledby", "staff-programs-h");
  const panel = panelRefresh(section, list);
  load();
  return section;
}

function readAgainSection() {
  const section = el("section", { className: "staff-part" }, el("h2", { id: "staff-forms-h", textContent: t("staff.forms.title") }), readAgain());
  section.setAttribute("aria-labelledby", "staff-forms-h");
  return section;
}

/* ---------- words ---------- */

/* When the pages were last drawn with new words, or why the last update did not reach them.
   Any of the reply's failure fields means the update did not fully reach the site. */
const updateLine = (me) => (me.publishError || me.purgeError || me.searchIndexError || me.sharedError || me.noteError ? t("staff.edit.updateFailed")
  : t("staff.edit.timing", { when: me.published ? when(me.published.at) : t("staff.edit.neverUpdated") }));

/* A save's spoken result: the done line, plus the partial failure the reply
   names — a save is never reported complete while a step it needed failed. */
const publishNote = (body, done) => (body.publishError ? t("staff.edit.updateFailed")
  : [done, body.purgeError ? t("staff.edit.stalePages") : "", body.searchIndexError ? t("staff.edit.staleSearch") : ""].filter(Boolean).join(" "));

function editSection(me) {
  const line = el("p", { textContent: me.waiting ? t(me.waiting === 1 ? "staff.edit.waiting.one" : "staff.edit.waiting.other", { n: me.waiting }) : t("staff.edit.none") });
  const update = el("p", { textContent: updateLine(me) });
  const refresh = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.edit.refresh") });
  const problem = el("div", { hidden: true });
  const download = me.canPublish && !me.publishAgain && el("a", { className: "btn", href: "/api/staff/edits?download=1", download: "edits.json", textContent: t("staff.edit.download") });
  /* The records file stands with the edits file: both are handed to a publish, and a publish
     that misses either leaves saved work out — words out of the site, records out of the files. */
  const recordsLine = me.recordsWaiting ? el("p", { textContent: t(me.recordsWaiting === 1 ? "staff.edit.recordsWaiting.one" : "staff.edit.recordsWaiting.other", { n: me.recordsWaiting }) }) : null;
  const recordsDownload = me.canPublish && !me.publishAgain && me.recordsWaiting > 0 && el("a", { className: "btn", href: "/api/staff/records?download=1", download: "records.json", textContent: t("staff.edit.recordsDownload") });
  refresh.addEventListener("click", async () => {
    if (isBusy(refresh)) return;
    const done = busy(refresh, t("staff.edit.refreshing"));
    const r = await call("/api/staff/refresh", { method: "POST", body: {} }).catch(offline);
    done();
    if (!refresh.isConnected) return;
    if (r.status !== 200) {
      /* A refused refresh says why, from the answer: the per-person cap names itself; a site
         refusal carries no timestamp (Q-3332), so the plain retry line stands for it. */
      const soon = r.status === 429
        ? (r.body.scope === "person" ? t("staff.edit.refreshPerson") : t("staff.edit.refreshSoon"))
        : null;
      const [box, words] = soon ? [noteBox(soon), soon] : refused(r);
      problem.replaceChildren(box);
      problem.hidden = false;
      say(words);
      return;
    }
    problem.hidden = true;
    update.textContent = updateLine(r.body);
    /* The waiting count is refreshed with the update line: the reply carries
       the count as it now stands, and the overview reads the same me.waiting
       when it next draws. On failure both stand as they were. */
    me.waiting = r.body.waiting;
    line.textContent = me.waiting ? t(me.waiting === 1 ? "staff.edit.waiting.one" : "staff.edit.waiting.other", { n: me.waiting }) : t("staff.edit.none");
    say(r.body.publishError || r.body.purgeError || r.body.noteError || r.body.sharedError ? t("staff.edit.updateFailed")
      : r.body.searchIndexError ? t("staff.edit.refreshedSearch")
      : t("staff.edit.refreshed"));
  });
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-edit-h", textContent: t("staff.edit.title") }),
    me.canEdit && el("p", { textContent: t("staff.edit.how") }),
    /* Refresh Now stands with the waiting line it answers, not a line below it. */
    el("div", { className: "staff-actions" }, line, refresh),
    update,
    problem,
    me.publishAgain && publishAgain(),
    download && el("p", {}, download),
    download && el("p", { className: "staff-note", textContent: t("staff.edit.publish") }),
    recordsLine,
    recordsDownload && el("p", {}, recordsDownload),
    recordsDownload && el("p", { className: "staff-note", textContent: t("staff.edit.recordsPublish") }));
  section.setAttribute("aria-labelledby", "staff-edit-h");
  return section;
}

/* ---------- pages ---------- */

/* Set by the versions part: a change saved in the pages part lists its new version there too. */
let published = () => {};
/* Set by the pages part: a change saved elsewhere (a room) draws the pages list again, so its version is the newest. */
let pagesChanged = () => {};

/* Each change names the version of the pages it started from; a refusal keeps what was typed and says why. */
const PAGE_ERRORS = { "page.path": "path", "page.path.reserved": "reserved", "page.path.taken": "taken", "page.title": "title",
  "page.description": "description", "page.fixed": "fixed", "page.retireTo": "retireTo", "menu.entry": "menu", "menu.group": "menu",
  "settings.name": "siteName", "settings.description": "description", "settings.email": "email", "settings.safetyExitUrl": "safetyExit", "settings.mood": "mood", "settings.craftPhotoCount": "craftCount", "settings.craftLayout": "craftLayout" };
const STATE_CHIP = { live: "is-open", draft: "is-closed", retired: "is-closed" };
let fieldCount = 0;
/* A labelled field; `help`, when given, goes between the label and the control and is read with the control. */
function field(label, input, help = null) {
  input.id = `staff-field-${++fieldCount}`;
  const note = help && el("div", { className: "field-help", id: `${input.id}-help` }, el("p", { textContent: help }));
  if (note) input.setAttribute("aria-describedby", note.id);
  return el("div", { className: "field" }, el("label", { htmlFor: input.id, textContent: label }), note, input);
}
const textInput = (value = "", extra = {}) => el("input", { type: "text", value, autocomplete: "off", ...extra });
function choice(options, value) {
  const s = el("select", {}, ...options.map(([v, words]) => el("option", { value: v, textContent: words })));
  s.value = value;
  return s;
}

/* Choosing one library photo, or none. The choice is shown, not listed: the chosen photo stands at
   reading size with its whole caption under it, and the library opens as a grid of the photos
   themselves, each with its caption, the chosen one ringed. The element reads and writes like the
   select it replaces: `.value` is the photo's id ("" for no photo), and a choice fires `change`. */
function photoPick(photos, noneWords, value = "") {
  const pick = el("div", { className: "photo-pick" });
  let current = value || "";
  const chosenImg = el("img", { className: "photo-pick-img", alt: "", width: 192, height: 144 });
  const chosenCap = el("p", { className: "photo-pick-cap" });
  const chosen = el("div", { className: "photo-pick-chosen" }, chosenImg, chosenCap);
  const grid = el("div", { className: "photo-pick-grid", hidden: true });
  grid.setAttribute("role", "radiogroup");
  const tiles = [];
  const draw = () => {
    const p = photos.find((x) => x.id === current);
    chosenImg.hidden = !p;
    if (p) chosenImg.src = p.src;
    chosenCap.textContent = p ? (p.alt || p.id) : noneWords;
    for (const [id, tile] of tiles) {
      tile.classList.toggle("is-chosen", id === current);
      tile.setAttribute("aria-checked", String(id === current));
    }
  };
  const toggle = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.photo.choose") });
  toggle.setAttribute("aria-expanded", "false");
  toggle.addEventListener("click", () => { grid.hidden = !grid.hidden; toggle.setAttribute("aria-expanded", String(!grid.hidden)); });
  const addTile = (id, kids, label) => {
    const tile = el("button", { type: "button", className: "photo-tile" }, ...kids);
    tile.setAttribute("role", "radio");
    tile.setAttribute("aria-checked", "false");
    if (label) { tile.title = label; tile.setAttribute("aria-label", label); }
    tile.addEventListener("click", () => {
      if (current !== id) { current = id; draw(); pick.dispatchEvent(new Event("change", { bubbles: true })); }
      grid.hidden = true; toggle.setAttribute("aria-expanded", "false");
    });
    tiles.push([id, tile]); grid.append(tile);
  };
  addTile("", [el("span", { className: "photo-tile-none", textContent: noneWords })], noneWords);
  for (const p of photos) {
    addTile(p.id, [el("img", { src: p.src, alt: "", width: 144, height: 108, loading: "lazy" }),
      el("span", { className: "photo-tile-cap", textContent: p.alt || p.id })], p.alt || p.id);
  }
  pick.append(chosen, el("div", { className: "staff-actions" }, toggle), grid);
  pick.focusTarget = toggle;
  Object.defineProperty(pick, "value", { get: () => current, set: (v) => { current = v || ""; draw(); } });
  pick.refresh = draw;
  draw();
  return pick;
}

/* The page as it will look once on the site, in a frame at desktop or phone width, scaled to fit. */
function previewBox() {
  const frame = el("iframe", { title: t("staff.pages.previewFrame") });
  const holder = el("div", { className: "staff-preview-frame" }, frame);
  const label = el("p");
  const open = el("a", { className: "btn btn--quiet", target: "_blank", rel: "noopener", textContent: t("staff.pages.previewOpen") });
  const sizes = [["desktop", 1280, 860], ["phone", 390, 760]];
  let size = sizes[0];
  const fit = () => {
    const [, w, h] = size;
    const k = Math.min(1, holder.clientWidth / w || 1);
    Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `scale(${k})` });
    holder.style.height = `${Math.round(h * k)}px`;
  };
  const buttons = sizes.map(([key], i) => {
    const b = el("button", { type: "button", className: "btn btn--quiet", textContent: t(`staff.pages.preview.${key}`) });
    b.setAttribute("aria-pressed", String(i === 0));
    b.addEventListener("click", () => { size = sizes[i]; buttons.forEach((x, j) => x.setAttribute("aria-pressed", String(j === i))); fit(); });
    return b;
  });
  addEventListener("resize", fit);
  const box = el("div", { className: "staff-preview", hidden: true }, el("div", { className: "staff-preview-head" }, label, el("div", { className: "staff-actions" }, ...buttons, open)), holder);
  return { box, show(p) { label.textContent = t("staff.pages.previewOf", { title: p.title }); frame.src = open.href = `/api/staff/preview/${p.id}`; box.hidden = false; fit(); box.scrollIntoView({ block: "nearest" }); } };
}

/* One page's sections: move them with the arrows and save the order; copy, retire, put back and add each save at
   once. Every change names the version of the pages it started from, as the pages part does. */
const SECTION_ERRORS = { "section.head": "head", "section.kind": "kind", "section.linked": "linked", "section.words": "words", "section.title": "title", "section.notice": "notice", "section.link": "link", "section.window": "window" };
function sectionsBox(me, changed) {
  const heading = el("h3", { id: "staff-sections-h", tabIndex: -1 });
  const refreshNote = el("span", { className: "staff-refreshing", textContent: t("staff.refreshing"), hidden: true });
  let shownFor = null;
  const problem = el("div", { hidden: true });
  const list = el("ol", { className: "staff-menu staff-sections" });
  const save = el("button", { type: "button", className: "btn", textContent: t("staff.sections.save") });
  const confirm = el("div", { className: "staff-drawer", hidden: true });
  const retired = el("div");
  const addWrap = el("div");
  const box = el("div", { className: "staff-form staff-sections-box", hidden: true }, heading, refreshNote, problem, list, el("div", { className: "staff-actions" }, save), confirm, retired, addWrap);
  box.setAttribute("role", "region");
  box.setAttribute("aria-labelledby", "staff-sections-h");
  let page = null, now = null, order = [];
  const named = (x) => x.name || t(`staff.sections.kind.${x.type}`);
  const show = (words) => { problem.replaceChildren(noteBox(words)); problem.hidden = false; say(words); };

  /* The editor's unsaved sections work, captured before a conflict reload and laid back
     over the fresh state (Q-3355): the reordering in `order` and the add-section form's
     typed values, in field order. */
  const captureDraft = () => ({
    orderIds: order.map((x) => x.id),
    addValues: [...addWrap.querySelectorAll("input, textarea, select")].map((f) => f.value),
  });
  const restoreDraft = (draft) => {
    if (!draft) return;
    const byId = new Map(order.map((x) => [x.id, x]));
    const kept = draft.orderIds.filter((id) => byId.has(id)).map((id) => byId.get(id));
    order = [...kept, ...order.filter((x) => !draft.orderIds.includes(x.id))];
    draw();
    const fields = [...addWrap.querySelectorAll("input, textarea, select")];
    draft.addValues.forEach((v, i) => { if (fields[i]) fields[i].value = v; });
    for (const f of fields) if (f.tagName === "SELECT") f.dispatchEvent(new Event("change"));
  };
  async function load(focus, draft = null) {
    const asked = page;
    const r = await call(`/api/staff/sections/${asked.id}`).catch(offline);
    if (!box.isConnected) return;
    /* A response for a previous page selection is not this page's (Q-1407):
       the selection moved on while it was in flight, and the old page's
       version must never stand behind a send for the page now shown. */
    if (page !== asked) return;
    if (r.status !== 200) { const [b] = refused(r); list.replaceChildren(el("li", {}, b)); return; }
    now = r.body;
    shownFor = asked;
    order = [...now.sections];
    if (draft) restoreDraft(draft); else draw(focus);
  }
  async function send(button, change, done, focus) {
    if (isBusy(button)) return false;
    const undo = busy(button, t("staff.pages.saving"));
    const unlock = lockFlight(box);
    const r = await call("/api/staff/pages", { method: "POST", body: { ...change, page: page.id, expected: now.version } }).catch(offline);
    undo(); unlock();
    if (!box.isConnected) return false;
    if (r.status !== 200) {
      if (r.status === 409) { show(t("staff.pages.conflict")); await load(null, captureDraft()); return false; }
      if (r.status === 422 || r.status === 400 || r.status === 404) { show(t(`staff.sections.error.${SECTION_ERRORS[r.body.error] || "changed"}`)); return false; }
      const [b, words] = r.status === 0 ? [noteBox(t("staff.pages.error.failed")), t("staff.pages.error.failed")] : refused(r);
      problem.replaceChildren(b); problem.hidden = false; say(words);
      return false;
    }
    problem.hidden = true;
    confirm.hidden = true;
    say(publishNote(r.body, done));
    published();
    changed();
    await load(focus);
    return true;
  }
  const iconButton = (words, label, onclick, extra = {}) => {
    const b = el("button", { type: "button", className: "btn btn--quiet", textContent: words, onclick, ...extra });
    b.setAttribute("aria-label", label);
    return b;
  };
  const mayRetire = () => (page.state === "draft" ? me.canEdit : me.canPublish);
  function row(x, i) {
    const fixedAt = (j) => !order[j] || order[j].head;
    const move = (by) => { const j = i + by; [order[i], order[j]] = [order[j], order[i]]; draw(`${x.id}:${by}`); };
    const arrow = (by, sign) => {
      const b = iconButton(sign, t(by < 0 ? "staff.sections.up" : "staff.sections.down", { name: named(x) }), () => move(by), { disabled: x.head || fixedAt(i + by) });
      b.dataset.key = `${x.id}:${by}`;
      return b;
    };
    const label = el("span", {}, named(x), el("span", { className: "staff-kind", textContent: ` · ${t(`staff.sections.kind.${x.type}`)}` }));
    if (x.head) return el("li", {}, label);
    return el("li", {}, label,
      arrow(-1, "↑"), arrow(1, "↓"),
      x.copy && iconButton(t("staff.sections.copy"), t("staff.sections.copyName", { name: named(x) }), (e) => send(e.currentTarget, { action: "sectionCopy", section: x.id }, t("staff.sections.done.copy"))),
      mayRetire() && iconButton(t("staff.sections.retire"), t("staff.sections.retireName", { name: named(x) }), () => {
        const yes = el("button", { type: "button", className: "btn", textContent: t("staff.pages.retire.yes") });
        yes.addEventListener("click", () => send(yes, { action: "sectionRetire", section: x.id }, t("staff.sections.done.retire")));
        const no = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel"), onclick: () => { confirm.hidden = true; } });
        confirm.replaceChildren(el("p", { textContent: t("staff.sections.retire.confirm", { name: named(x) }) }),
          el("div", { className: "staff-actions" }, no, yes));
        confirm.hidden = false;
        yes.focus();
      }));
  }
  function addForm() {
    const kind = choice([["text", t("staff.sections.kind.text")], ["banner", t("staff.sections.kind.announcement")], ["popup", t("staff.sections.kind.popup")]], "text");
    const title = textInput(), words = el("textarea", { rows: 4 });
    const text = textInput(), linkLabel = textInput(), linkHref = textInput();
    const starts = el("input", { type: "datetime-local" }), ends = el("input", { type: "datetime-local" });
    const after = choice(now.sections.map((x) => [x.id, named(x)]).filter((_, i) => i >= now.sections.reduce((n, x, k) => (x.head ? k : n), 0)), now.sections.at(-1)?.id || "");
    const go = el("button", { type: "submit", className: "btn", textContent: t("staff.sections.add.button") });
    const textFields = el("div", {}, field(t("staff.sections.field.title"), title), field(t("staff.sections.field.words"), words));
    const noticeFields = el("div", { hidden: true },
      field(t("staff.sections.field.text"), text), field(t("staff.sections.field.linkLabel"), linkLabel), field(t("staff.sections.field.linkHref"), linkHref),
      field(t("staff.sections.field.starts"), starts), field(t("staff.sections.field.ends"), ends));
    kind.addEventListener("change", () => { const notice = kind.value !== "text"; textFields.hidden = notice; noticeFields.hidden = !notice; });
    const f = el("form", { className: "staff-add" }, el("h4", { textContent: t("staff.sections.add.title") }),
      field(t("staff.sections.field.kind"), kind), textFields, noticeFields, field(t("staff.sections.field.after"), after), el("div", { className: "staff-actions" }, go));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const change = kind.value === "text"
        ? { action: "sectionAdd", title: title.value, words: words.value, after: after.value }
        : { action: "sectionAdd", kind: kind.value, text: text.value, linkLabel: linkLabel.value, linkHref: linkHref.value, startsAt: starts.value, endsAt: ends.value, after: after.value };
      await send(go, change, t("staff.sections.done.add"));
    });
    return f;
  }
  function draw(focus) {
    heading.textContent = t("staff.sections.title", { title: page.title });
    list.replaceChildren(...order.map(row));
    const moved = order.some((x, i) => x.id !== now.sections[i].id);
    save.disabled = !moved;
    retired.replaceChildren(...(now.retired.length ? [el("h4", { textContent: t("staff.sections.retired") }),
      el("ul", { className: "staff-menu" }, ...now.retired.map((x) => el("li", {}, el("span", { textContent: named(x) }),
        iconButton(t("staff.sections.back"), t("staff.sections.backName", { name: named(x) }), (e) => send(e.currentTarget, { action: "sectionBack", section: x.id }, t("staff.sections.done.back"))))))] : []));
    addWrap.replaceChildren(...(me.canEdit ? [addForm()] : []));
    if (!focus) return;
    const [id, by] = focus.split(":");
    const b = [`${id}:${by}`, `${id}:${-by}`].map((k) => list.querySelector(`[data-key="${k}"]`)).find((x) => x && !x.disabled);
    (b || save).focus();
  }
  save.addEventListener("click", () => send(save, { action: "sectionOrder", order: order.map((x) => x.id) }, t("staff.sections.done.order")));
  return {
    box,
    async show(p) {
      /* PUB-L10: shown again for the page whose sections already stand, the
         list stays and "Refreshing…" shows beside the heading; the reload
         carries the editor's draft (order and add-form typing) over the
         fresh state, as the conflict reload already did. Another page's
         sections are a first load for that page and take the loading line. */
      const revisit = shownFor === p && !!now;
      page = p;
      problem.hidden = true;
      confirm.hidden = true;
      box.hidden = false;
      heading.textContent = t("staff.sections.title", { title: p.title });
      if (revisit) refreshNote.hidden = false;
      else list.replaceChildren(el("li", { textContent: t("staff.pages.loading") }));
      box.scrollIntoView({ block: "nearest" });
      heading.focus();
      await load(null, revisit ? captureDraft() : null);
      refreshNote.hidden = true;
    },
  };
}

function pagesSection(me, onData) {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const problem = el("div", { hidden: true });
  const preview = previewBox();
  const sections = sectionsBox(me, () => load());
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-pages-h", textContent: t("staff.pages.title") }),
    el("p", { textContent: t("staff.pages.how") }), problem, body, sections.box, preview.box);
  section.setAttribute("aria-labelledby", "staff-pages-h");
  const panel = panelRefresh(section, body);
  let now = null;

  /* `where`: the box a refusal is shown in, the part's own or the one at the top of the pages. */
  const show = (box, words, where = problem) => { where.replaceChildren(box); where.hidden = false; say(words); };
  function failed(r, where) {
    if (r.status === 409) return show(noteBox(t("staff.pages.conflict")), t("staff.pages.conflict"), where);
    if (r.status === 422 || r.status === 400) { const w = t(`staff.pages.error.${PAGE_ERRORS[r.body.error] || "failed"}`); return show(noteBox(w), w, where); }
    const [box, words] = r.status === 0 ? [noteBox(t("staff.pages.error.failed")), t("staff.pages.error.failed")] : refused(r);
    return show(box, words, where);
  }
  async function load() {
    const mine = panel.begin();
    const r = await call("/api/staff/pages").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    now = r.body;
    draw();
    panel.applied();
  }
  /* A conflict refreshes only the version the next send is checked against
     (Q-1408): redrawing the list would destroy the drawer the person is typing
     their page details into, so their words stay where they are and the retry
     is checked against the version as it now stands. */
  async function refreshVersion() {
    const r = await call("/api/staff/pages").catch(offline);
    if (!section.isConnected || r.status !== 200 || !now) return;
    now.version = r.body.version;
    /* The refreshed record lands in place (Q-2557): the page objects the
       cards already hold take the server's fields, and every other open
       drawer is closed, so no drawer keeps stale fields to send under the
       refreshed version. The drawer in use keeps its typing (Q-1408) and
       reopens against the refreshed record. */
    if (Array.isArray(r.body.pages) && Array.isArray(now.pages)) {
      for (const fresh of r.body.pages) { const held = now.pages.find((x) => x.id === fresh.id); if (held && held !== fresh) Object.assign(held, fresh); }
    }
    for (const d of section.querySelectorAll(".staff-drawer")) {
      if (!d.hidden && !(document.activeElement && d.contains(document.activeElement))) d.hidden = true;
    }
  }
  /* Open drawers and what they hold, captured before a post-save redraw and
     restored after it: a save on one page must not discard another page's
     open drawer and its unsaved words (the 409 path already keeps them, via
     refreshVersion). A drawer is named by the card it stands on and the
     action that opened it; its fields are carried by position, as the
     rebuilt drawer offers the same fields in the same order. */
  const drawerFields = (drawer) => [...drawer.querySelectorAll("input, textarea, select")];
  const snapshotDrawers = (exceptButton) => {
    const except = exceptButton?.closest?.(".staff-drawer");
    const snaps = [];
    body.querySelectorAll("ul.staff-forms > li").forEach((cardEl, ci) => {
      const drawer = cardEl.querySelector(".staff-drawer");
      if (!drawer || drawer.hidden || drawer === except || !drawer.dataset.opener) return;
      snaps.push({ ci, opener: drawer.dataset.opener, values: drawerFields(drawer).map((f) => (f.type === "checkbox" ? f.checked : f.value)) });
    });
    return snaps;
  };
  const restoreDrawers = (snaps) => {
    const cards = body.querySelectorAll("ul.staff-forms > li");
    for (const snap of snaps) {
      const cardEl = cards[snap.ci];
      const opener = cardEl && [...cardEl.querySelectorAll("button")].find((b) => b.textContent === snap.opener);
      if (!opener) continue;
      opener.click();
      const drawer = cardEl.querySelector(".staff-drawer");
      if (!drawer || drawer.hidden) continue;
      drawerFields(drawer).forEach((f, i) => { if (i < snap.values.length) { if (f.type === "checkbox") f.checked = snap.values[i]; else f.value = snap.values[i]; } });
    }
  };

  /* Send one change; on success the list is drawn again from the server. Returns whether it saved. */
  async function send(button, change, done) {
    if (isBusy(button)) return false;
    const undo = busy(button, t("staff.pages.saving"));
    const unlock = lockFlight(section);
    const r = await call("/api/staff/pages", { method: "POST", body: { ...change, expected: now.version } }).catch(offline);
    undo(); unlock();
    if (!section.isConnected) return false;
    if (r.status !== 200) { failed(r); if (r.status === 409) await refreshVersion(); return false; }
    const snaps = snapshotDrawers(button);
    problem.hidden = true;
    say(publishNote(r.body, done));
    published();
    await load();
    restoreDrawers(snaps);
    return true;
  }

  const addTitle = textInput();
  const addPath = textInput("/", { spellcheck: false });
  const addButton = el("button", { type: "submit", className: "btn", textContent: t("staff.pages.add.button") });
  const addForm = el("form", { className: "staff-form staff-add" }, el("h3", { textContent: t("staff.pages.add.title") }),
    field(t("staff.pages.field.title"), addTitle), field(t("staff.pages.field.path"), addPath), el("div", { className: "staff-actions" }, addButton));
  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (await send(addButton, { action: "add", title: addTitle.value, path: addPath.value }, t("staff.pages.done.add"))) { addTitle.value = ""; addPath.value = "/"; }
  });

  function card(p) {
    const drawer = el("div", { className: "staff-drawer", hidden: true });
    /* The action that opened the drawer is remembered on it, so a post-save
       redraw can reopen the same drawer on the rebuilt card (snapshotDrawers). */
    let lastOpener = "";
    const open = (...kids) => { drawer.replaceChildren(...kids); drawer.hidden = false; drawer.dataset.opener = lastOpener; drawer.querySelector("input, select, button")?.focus(); };
    const cancel = () => el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel"), onclick: () => { drawer.hidden = true; } });
    const form = (fields, words, make, done) => {
      const go = el("button", { type: "submit", className: "btn", textContent: words });
      const f = el("form", {}, ...fields, el("div", { className: "staff-actions" }, cancel(), go));
      f.addEventListener("submit", (e) => { e.preventDefault(); send(go, make(), done); });
      return f;
    };
    const live = now.pages.filter((x) => x.state === "live" && x.id !== p.id);
    const groups = [["", t("staff.pages.menu.top")], ...now.menu.filter((x) => x.children).map((x) => [x.id, x.label])];
    const actions = [];
    const side = [];
    const button = (words, onclick) => actions.push(el("button", { type: "button", className: "btn btn--quiet", textContent: words, onclick: () => { lastOpener = words; onclick(); } }));
    const sideButton = (words, onclick) => side.push(el("button", { type: "button", className: "btn btn--quiet", textContent: words, onclick: () => { lastOpener = words; onclick(); } }));
    if (p.state !== "retired") button(t("staff.pages.preview"), () => preview.show(p));
    if (p.state !== "retired" && p.sections && me.canEdit) button(t("staff.sections.open"), () => sections.show(p));
    if (!p.fixed && me.canEdit) sideButton(t("staff.pages.copy"), () => {
      const title = textInput(p.title), where = textInput(p.path, { spellcheck: false });
      open(form([field(t("staff.pages.field.title"), title), field(t("staff.pages.field.path"), where)], t("staff.pages.copy.button"),
        () => ({ action: "copy", page: p.id, title: title.value, path: where.value }), t("staff.pages.done.copy")));
    });
    if (!p.fixed && p.state !== "retired" && me.canEdit) sideButton(t("staff.pages.details"), () => {
      const title = textInput(p.title), about = el("textarea", { value: p.description, rows: 3 });
      const mayMove = p.state === "draft" || me.canPublish;
      const where = textInput(p.path, { spellcheck: false, disabled: !mayMove });
      open(form([field(t("staff.pages.field.title"), title), field(t("staff.pages.field.description"), about), field(t("staff.pages.field.path"), where),
        !mayMove && el("p", { className: "staff-note", textContent: t("staff.pages.details.liveAddress") })].filter(Boolean), t("staff.pages.details.button"),
      () => ({ action: "details", page: p.id, title: title.value, description: about.value, ...(mayMove && where.value !== p.path ? { path: where.value } : {}) }), t("staff.pages.done.details")));
    });
    if (p.state === "draft" && me.canPublish) sideButton(t("staff.pages.publish"), () => {
      const group = choice([["-", t("staff.pages.menu.none")], ...groups], "-"), name = textInput(p.title);
      open(form([field(t("staff.pages.field.group"), group), field(t("staff.pages.field.label"), name)], t("staff.pages.publish.button"),
        () => ({ action: "publish", page: p.id, ...(group.value === "-" ? {} : { group: group.value, label: name.value }) }), t("staff.pages.done.publish")));
    });
    if (!p.fixed && (p.state === "draft" ? me.canEdit : p.state === "live" && me.canPublish)) sideButton(p.state === "draft" ? t("staff.pages.discard") : t("staff.pages.retire"), () => {
      const to = choice([["", t("staff.pages.retire.nowhere")], ...live.map((x) => [x.id, `${x.title} (${x.path})`])], "");
      open(form([el("p", { textContent: t("staff.pages.retire.confirm", { title: p.title }) }), p.state === "live" && field(t("staff.pages.field.to"), to)].filter(Boolean),
        t("staff.pages.retire.yes"), () => ({ action: "retire", page: p.id, ...(p.state === "live" && to.value ? { to: to.value } : {}) }), t("staff.pages.done.retire")));
    });
    /* A retired page goes back to where it was retired from (the list's `back`): on the site, a publisher's; as a draft, an
       editor's. Nothing else changes, unlike bringing back an earlier version. */
    if (p.state === "retired" && !p.fixed && (p.back === "draft" ? me.canEdit : me.canPublish)) sideButton(t("staff.pages.putBack"), () => {
      const ask = t(p.back === "draft" ? "staff.pages.putBack.confirmDraft" : "staff.pages.putBack.confirm", { title: p.title });
      open(form([el("p", { textContent: ask })], t("staff.pages.putBack.yes"), () => ({ action: "putBack", page: p.id }), t("staff.pages.done.putBack")));
    });
    return el("li", { className: "staff-form" },
      el("h3", {}, p.title, el("span", { className: `staff-chip ${STATE_CHIP[p.state]}`, textContent: t(`staff.pages.state.${p.state}`) })),
      el("p", { textContent: p.path }), actions.length ? el("div", { className: "staff-actions" }, ...actions) : null,
      /* The page's own actions stand on the card itself (Q-1409): they were
         inserted into the sections box's bar only when Sections was opened,
         so a card never opened that way carried none of them in the DOM. */
      side.length ? el("div", { className: "staff-actions" }, ...side) : null, drawer);
  }

  /* The menu, reordered here and saved once. Up and Down move an entry within its level; an entry taken off is listed
     under Off the Menu, and Put Back returns it to the end of its own group (the top, when that group is off too). */
  function menuPart() {
    let order = now.menu.map((x) => ({ ...x, children: x.children ? [...x.children] : undefined }));
    let offEntries = (now.offMenu || []).map((x) => ({ ...x, children: x.children ? [...x.children] : undefined }));
    const list = el("ol", { className: "staff-menu" });
    const offList = el("div");
    const save = el("button", { type: "button", className: "btn", textContent: t("staff.pages.menu.save") });
    const move = (arr, i, by) => { const j = i + by; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; drawList(`${arr[j].id}:${by}`); };
    const arrow = (x, by, sign, off, onclick) => {
      const b = el("button", { type: "button", className: "btn btn--quiet", textContent: sign, disabled: off, onclick });
      b.setAttribute("aria-label", t(by < 0 ? "staff.pages.menu.up" : "staff.pages.menu.down", { label: x.label }));
      b.dataset.key = `${x.id}:${by}`;
      return b;
    };
    const takeOff = (x, onclick) => {
      const b = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.menu.takeOff"), onclick });
      b.setAttribute("aria-label", t("staff.pages.menu.remove", { label: x.label }));
      return b;
    };
    const row = (arr, i, x, group = "") => el("li", {}, el("span", { textContent: x.label }),
      arrow(x, -1, "↑", i === 0, () => move(arr, i, -1)),
      arrow(x, 1, "↓", i === arr.length - 1, () => move(arr, i, 1)),
      takeOff(x, () => { arr.splice(i, 1); offEntries.push({ ...x, group }); drawList(null); }),
      x.children && el("ol", {}, ...x.children.map((c, k) => row(x.children, k, c, x.id))));
    const putBack = (x) => {
      offEntries = offEntries.filter((y) => y !== x);
      const { group, ...entry } = x;
      const home = group && order.find((y) => y.id === group && y.children);
      (home ? home.children : order).push(entry);
      drawList(`${x.id}:-1`);
    };
    const offRow = (x) => {
      const b = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.menu.back"), onclick: () => putBack(x) });
      b.setAttribute("aria-label", t("staff.pages.menu.backName", { label: x.label }));
      const words = x.children ? t("staff.pages.menu.offGroup", { label: x.label, entries: x.children.map((c) => c.label).join(", ") }) : x.label;
      return el("li", {}, el("span", { textContent: words }), b);
    };
    function drawList(focus) {
      list.replaceChildren(...order.map((x, i) => row(order, i, x)));
      offList.replaceChildren(...(offEntries.length ? [el("h4", { textContent: t("staff.pages.menu.off") }), el("ul", { className: "staff-menu" }, ...offEntries.map(offRow))] : []));
      if (focus === undefined) return;
      const b = focus && list.querySelector(`[data-key="${focus}"]`);
      (b && !b.disabled ? b : save).focus();
    }
    drawList();
    save.addEventListener("click", () => send(save, { action: "menu", menu: order.map((x) => ({ id: x.id, ...(x.children ? { children: x.children.map((c) => c.id) } : {}) })) }, t("staff.pages.done.menu")));
    const part = el("div", { className: "staff-form" }, el("h3", { textContent: t("staff.pages.menu.title") }), el("p", { textContent: t("staff.pages.menu.how") }), list, el("div", { className: "staff-actions" }, save), offList);
    return part;
  }

  /* Drafts first, then the pages on the site by address, then retired pages made here. */
  const RANK = { draft: 0, live: 1, retired: 2 };
  function draw() {
    const shown = now.pages.filter((p) => p.state !== "retired" || p.made)
      .sort((a, b) => RANK[a.state] - RANK[b.state] || a.path.localeCompare(b.path));
    body.replaceChildren(...[me.canEdit && addForm, el("ul", { className: "staff-forms" }, ...shown.map(card)), me.canPublish && menuPart()].filter(Boolean));
    /* The overview hears how many pages are still drafts. */
    onData?.({ drafts: now.pages.filter((p) => p.state === "draft").length });
  }
  pagesChanged = () => { if (section.isConnected) load(); };
  load();
  return section;
}

/* ---------- settings ---------- */

function settingsSection(me) {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-settings-h", textContent: t("staff.settings.title") }), body);
  section.setAttribute("aria-labelledby", "staff-settings-h");
  const panel = panelRefresh(section, body);
  let now = null;

  /* `where`: the box a refusal is shown in. */
  const show = (box, words, where) => { where.replaceChildren(box); where.hidden = false; say(words); };
  function failed(r, where) {
    if (r.status === 409) return show(noteBox(t("staff.pages.conflict")), t("staff.pages.conflict"), where);
    if (r.status === 422 || r.status === 400) { const w = t(`staff.pages.error.${PAGE_ERRORS[r.body.error] || "failed"}`); return show(noteBox(w), w, where); }
    const [box, words] = r.status === 0 ? [noteBox(t("staff.pages.error.failed")), t("staff.pages.error.failed")] : refused(r);
    return show(box, words, where);
  }
  async function load() {
    const mine = panel.begin();
    const r = await call("/api/staff/pages").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    now = r.body;
    syncSettings();
    syncMood();
    draw();
    panel.applied();
  }
  function draw() {
    body.replaceChildren(settingsPart(), moodPart());
  }

  /* The site's settings, a publisher's: its name, search description, accessibility email, Safety Exit
     destination and the Craft Nights gallery's photo count and layout, saved together as one change. The
     fields are made once, so what was typed stays through a refusal and through the list being drawn again;
     they take the saved values only when first drawn and after a save that lands. The part keeps its own version token
     and the values that token stands for (`seen`): a stale save is refused with the settings saved since (structure.mjs),
     each shown under its field when it differs from what the fields started with, and only then does the token move to
     theirs, so Save Settings again replaces them knowingly. A refusal with nothing new to show (settings already seen,
     or back to what the fields started with: another part's change) is sent again once with the new token. A list drawn
     again moves the token only when its settings are the ones already seen. The settings live with the
     pages in the server's answer, so this part in its own view reads that answer for itself, and after a save
     tells the pages part to draw again: a save here moves the version the pages part's changes name. */
  const settingsProblem = el("div", { hidden: true });
  const siteName = textInput();
  const siteDescription = el("textarea", { rows: 4 });
  const siteEmail = el("input", { type: "email", autocomplete: "off", spellcheck: false });
  const siteSafetyExit = el("input", { type: "url", autocomplete: "off", spellcheck: false });
  const siteCraftCount = el("input", { type: "number", min: 1, max: 12, step: 1, autocomplete: "off" });
  const siteCraftLayout = choice([["row", t("staff.settings.layout.row")], ["grid", t("staff.settings.layout.grid")]], "row");
  const SETTINGS = [["name", siteName], ["description", siteDescription], ["accessibilityEmail", siteEmail],
    ["safetyExitUrl", siteSafetyExit], ["craftPhotoCount", siteCraftCount], ["craftLayout", siteCraftLayout]];
  const settingsSave = el("button", { type: "submit", className: "btn", textContent: t("staff.settings.save") });
  const settingsFields = {
    name: field(t("staff.settings.field.name"), siteName, t("staff.settings.help.name")),
    description: field(t("staff.settings.field.description"), siteDescription, t("staff.settings.help.description")),
    accessibilityEmail: field(t("staff.settings.field.email"), siteEmail, t("staff.settings.help.email")),
    safetyExitUrl: field(t("staff.settings.field.safetyExit"), siteSafetyExit, t("staff.settings.help.safetyExit")),
    craftPhotoCount: field(t("staff.settings.field.craftCount"), siteCraftCount, t("staff.settings.help.craftCount")),
    craftLayout: field(t("staff.settings.field.craftLayout"), siteCraftLayout, t("staff.settings.help.craftLayout")),
  };
  const sinceLines = Object.fromEntries(SETTINGS.map(([k, input]) => {
    const line = el("p", { className: "staff-since", id: `${input.id}-since`, hidden: true });
    settingsFields[k].append(line);
    return [k, line];
  }));
  const settingsForm = el("form", { className: "staff-form staff-settings", noValidate: true },
    settingsProblem, ...Object.values(settingsFields),
    el("div", { className: "staff-actions" }, settingsSave));
  /* The gallery's two values read as the words the form holds: the count the site's default (six) when
     none is saved, the layout "row" when none is saved — the defaults structure.mjs draws with. */
  const valuesOf = (site) => ({ name: site?.name || "", description: site?.description || "", accessibilityEmail: site?.accessibilityEmail || "", safetyExitUrl: site?.safetyExitUrl || "", craftPhotoCount: site?.craftPhotoCount == null ? "6" : String(site.craftPhotoCount), craftLayout: site?.craftLayout || "row" });
  const sameValues = (a, b) => SETTINGS.every(([k]) => a[k] === b[k]);
  let started = null, seen = null;
  /* The line under a field: the value saved since, or none (null). Read with the field while it shows. */
  function showSince(k, value) {
    const [, input] = SETTINGS.find(([x]) => x === k);
    const line = sinceLines[k];
    line.hidden = value === null;
    line.textContent = value === null ? "" : t("staff.settings.since", { value: value === "" ? t("staff.settings.none") : value });
    const ids = (input.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== line.id);
    input.setAttribute("aria-describedby", [...ids, ...(value === null ? [] : [line.id])].join(" "));
  }
  const fillSettings = () => {
    started = valuesOf(now.site);
    seen = { version: now.version, values: started };
    for (const [k, input] of SETTINGS) { input.value = started[k]; showSince(k, null); }
  };
  function syncSettings() {
    if (seen && sameValues(valuesOf(now.site), seen.values)) seen = { ...seen, version: now.version };
  }
  async function saveSettings(again = true) {
    if (isBusy(settingsSave)) return;
    const settings = Object.fromEntries(SETTINGS.map(([k, input]) => [k, input.value]));
    /* The fields stand disabled while the save is out: the answer refills
       them from the server's state (fillSettings, below), and words typed
       against a request already carrying the earlier values would be
       discarded by that refill without a word. */
    for (const [, input] of SETTINGS) input.disabled = true;
    const undo = busy(settingsSave, t("staff.pages.saving"));
    /* release() below re-enables the fields alone: the busy undo and the
       flight lock both restore as the request settles (Q-3271), while the
       fields stay disabled until the answer has been handled — the refill
       on the success and conflict paths would otherwise discard words
       typed in between, and the disconnected return would leak the
       disabled state. */
    const release = () => { for (const [, input] of SETTINGS) input.disabled = false; };
    const unlock = lockFlight(settingsForm);
    const r = await call("/api/staff/pages", { method: "POST", body: { action: "settings", settings, expected: seen.version } }).catch(offline);
    undo(); unlock();
    if (!section.isConnected) { release(); return; }
    if (r.status === 409 && r.body.site && r.body.current) {
      const theirs = valuesOf(r.body.site);
      const known = sameValues(theirs, seen.values);
      seen = { version: r.body.current, values: theirs };
      for (const [k] of SETTINGS) showSince(k, theirs[k] === started[k] ? null : theirs[k]);
      const differs = SETTINGS.some(([k]) => theirs[k] !== started[k]);
      if (known || !differs) {
        if (again) { release(); return saveSettings(false); }
        show(noteBox(t("staff.pages.error.failed")), t("staff.pages.error.failed"), settingsProblem);
      } else show(noteBox(t("staff.settings.conflict")), t("staff.settings.conflict"), settingsProblem);
      await load();
      pagesChanged();
      release();
      return;
    }
    if (r.status !== 200) { failed(r, settingsProblem); release(); return; }
    settingsProblem.hidden = true;
    say(publishNote(r.body, t("staff.settings.done")));
    published();
    pagesChanged();
    await load();
    fillSettings();
    release();
  }
  settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveSettings();
    // The list is drawn again after a save or a stale tab, which moves the form: focus goes back to its button.
    if (settingsForm.isConnected && (!document.activeElement || document.activeElement === document.body)) settingsSave.focus();
  });
  function settingsPart() {
    if (!started) fillSettings();
    return settingsForm;
  }

  /* The feeling check-in's set, a publisher's, saved as one settings change like the settings above:
     each feeling's emoji, word, colour and reply lines, in the order they show. The rows are filled
     from what the server says the check-in shows now (now.moodCheckin: the build's set with any saved
     one laid over it). A feeling keeps the id it was filled with — the day's counts are kept under it,
     so renaming the word keeps them — and a feeling added here is given an id from its word when the
     set is collected. The rows are filled again whenever the part is drawn and what they hold is what
     they were filled with, so a set saved elsewhere is picked up; rows a publisher is part-way
     through changing are left alone. */
  const moodRowsBox = el("div", { className: "staff-mood-rows" });
  const moodAdd = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.mood.add") });
  const moodSave = el("button", { type: "submit", className: "btn", textContent: t("staff.mood.save") });
  const moodProblem = el("div", { hidden: true });
  const moodForm = el("form", { className: "staff-form staff-mood", noValidate: true },
    el("h3", { textContent: t("staff.mood.title") }), el("p", { textContent: t("staff.mood.help") }), moodProblem,
    moodRowsBox, el("div", { className: "staff-actions" }, moodAdd, moodSave));
  let moodFilled = null;
  let moodSeen = null;
  function moodRow(m = {}) {
    const emoji = textInput(m.emoji || "");
    const label = textInput(m.label || "");
    const color = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(m.color || "") ? m.color : "#b60000" });
    const messages = el("textarea", { rows: 3 });
    messages.value = (m.messages || []).join("\n");
    const remove = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.mood.remove") });
    const row = el("div", { className: "staff-mood-row" },
      field(t("staff.mood.field.emoji"), emoji), field(t("staff.mood.field.label"), label),
      field(t("staff.mood.field.color"), color), field(t("staff.mood.field.messages"), messages),
      el("div", { className: "staff-mood-remove" }, remove));
    row.dataset.id = m.id || "";
    row.mood = { emoji, label, color, messages, remove };
    remove.addEventListener("click", () => { row.remove(); moodSync(); });
    return row;
  }
  const moodSlug = (s) => {
    const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (!slug) return "feeling";
    /* The server's own check wants an id that starts with a letter and runs to
       at most 40 characters (MOOD_ID_RE and MOOD_LIMITS in
       src/shared/structure.mjs): a numeric label would otherwise be given an
       id its own save rejects (Q-1409). */
    return (/^[a-z]/.test(slug) ? slug : `feeling_${slug}`).slice(0, 40);
  };
  function collectMood() {
    const used = new Set();
    return [...moodRowsBox.children].map((row) => {
      const f = row.mood;
      let id = row.dataset.id || moodSlug(f.label.value);
      const base = id; let n = 2;
      /* The collision suffix is reserved before it is appended (Q-2557):
         the shared limit is 40 characters however many collisions precede. */
      while (used.has(id)) { const suffix = `_${n++}`; id = `${base.slice(0, 40 - suffix.length)}${suffix}`; }
      used.add(id);
      return { id, emoji: f.emoji.value.trim(), label: f.label.value.trim(), color: f.color.value,
        messages: f.messages.value.split("\n").map((x) => x.trim()).filter(Boolean) };
    });
  }
  function moodSync() {
    moodAdd.disabled = moodRowsBox.children.length >= 8;
    for (const row of moodRowsBox.children) row.mood.remove.disabled = moodRowsBox.children.length <= 1;
  }
  function fillMood() {
    moodRowsBox.replaceChildren(...(now.moodCheckin?.moods || []).map(moodRow));
    moodSync();
    moodFilled = JSON.stringify(collectMood());
    moodSeen = { version: now.version, values: JSON.stringify(now.moodCheckin?.moods || []) };
  }
  /* The mood set's own version token (Q-1408): the settings part's token tracks
     the settings values, not these, so the mood save is tracked against the set
     the rows were filled from. The token moves with the pages version only
     while the set on the server is still that set — the same rule syncSettings
     keeps for the settings token. */
  function syncMood() {
    if (moodSeen && JSON.stringify(now.moodCheckin?.moods || []) === moodSeen.values) moodSeen = { ...moodSeen, version: now.version };
  }
  function moodPart() {
    if (moodFilled === null || JSON.stringify(collectMood()) === moodFilled) fillMood();
    return moodForm;
  }
  moodAdd.addEventListener("click", () => {
    const row = moodRow();
    moodRowsBox.append(row);
    moodSync();
    row.mood.emoji.focus();
  });
  moodForm.addEventListener("submit", async (e) => {
    e.preventDefault();
  /* The check-in's save, on the settings endpoint with this view's version token, as the settings
     form's save works: a refusal shows in the form's own box, a stale token reloads the view, and a
     save that lands announces itself and moves the pages part's version too. */
  async function sendMood() {
    if (isBusy(moodSave)) return false;
    const undo = busy(moodSave, t("staff.pages.saving"));
    const unlock = lockFlight(moodForm);
    const r = await call("/api/staff/pages", { method: "POST", body: { action: "settings", settings: { moodCheckin: { moods: collectMood() } }, expected: moodSeen ? moodSeen.version : seen.version } }).catch(offline);
    undo(); unlock();
    if (!section.isConnected) return false;
    if (r.status !== 200) { failed(r, moodProblem); if (r.status === 409) { await load(); /* The conflict path advances moodSeen only under the syncMood rule (Q-3114): while the server's moods still match the set the draft started from, the version is another part's change and the token may move; when another publisher changed the moods themselves, the token stays where it was, so pressing Save again meets the same refusal instead of sending these rows under the new version over their changes — the changed moods are shown by the reload and reconciled first. */ if (now && moodSeen && JSON.stringify(now.moodCheckin?.moods || []) === moodSeen.values) moodSeen = { ...moodSeen, version: now.version }; } return false; }
    moodProblem.hidden = true;
    say(publishNote(r.body, t("staff.mood.done")));
    published();
    pagesChanged();
    await load();
    return true;
  }
    if (await sendMood()) fillMood();
    // The list is drawn again after a save, which moves the form: focus goes back to its button.
    if (moodForm.isConnected && (!document.activeElement || document.activeElement === document.body)) moodSave.focus();
  });

  load();
  return section;
}

/* ---------- rooms ---------- */

/* Rooms, a publisher's: each room's words and its steps' words and photos, one room open at a time and saved as one
   change. The open room's form is made once, so what was typed stays through a refusal and through the list being
   drawn again. It keeps its own version token and the values the token stands for (`seen`), as Site Settings does: a
   stale save is refused with the room as saved since, shown under each field that differs from what the form started
   with, and only then does the token move, so Save Room again replaces them knowingly. A refusal with nothing new to
   show (another change) is sent again once with the new token. Only the fields that differ from the room as last known
   saved are sent, so a room keeps the files' value for every field nobody changed. */
const ROOM_WORDS = ["name", "short", "building", "where", "address"];
const roomLabel = (k) => ({ name: t("staff.rooms.field.name"), short: t("staff.rooms.field.short"), building: t("staff.rooms.field.building"),
  where: t("staff.rooms.field.where"), address: t("staff.rooms.field.address"), note: t("staff.rooms.field.note"), steps: t("staff.rooms.field.steps") })[k];
const roomHelp = (k) => ({ name: t("staff.rooms.help.name"), short: t("staff.rooms.help.short"), address: t("staff.rooms.help.address") })[k] || null;
const ROOM_ERRORS = { "room.name": "name", "room.short": "short", "room.building": "building", "room.where": "where", "room.address": "address", "room.note": "note", "room.text": "steps" };
function roomsSection() {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-rooms-h", textContent: t("staff.rooms.title") }), el("p", { textContent: t("staff.rooms.how") }), body);
  section.setAttribute("aria-labelledby", "staff-rooms-h");
  const panel = panelRefresh(section, body);
  let list = null, open = null;

  /* The value a field shows for a room, and a value as the line under a field names it. */
  const valuesOf = (r) => ({ ...Object.fromEntries([...ROOM_WORDS, "note"].map((k) => [k, r[k] || ""])),
    steps: Object.fromEntries(r.steps.map((x) => [x.id, { text: x.text || "", photo: x.photo || null }])) });
  const photoName = (id) => (id === null ? t("staff.rooms.photo.none") : list.photos.find((p) => p.id === id)?.alt || id);
  const sinceWords = (v) => t("staff.settings.since", { value: v === "" ? t("staff.settings.none") : v });

  function roomForm(room) {
    const box = el("div", { hidden: true });
    const lines = new Map();
    /* The line under a control: what was saved since, or nothing (null). Read with the control while it shows. */
    const since = (key, control) => {
      const line = el("p", { className: "staff-since", id: `${control.id}-since`, hidden: true });
      lines.set(key, { line, control });
      return line;
    };
    const showSince = (key, words) => {
      const { line, control } = lines.get(key);
      line.hidden = words === null;
      line.textContent = words === null ? "" : sinceWords(words);
      const ids = (control.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== line.id);
      control.setAttribute("aria-describedby", [...ids, ...(words === null ? [] : [line.id])].join(" "));
    };
    const inputs = {};
    const fields = ROOM_WORDS.map((k) => {
      inputs[k] = textInput();
      const f = field(roomLabel(k), inputs[k], roomHelp(k));
      f.append(since(k, inputs[k]));
      return f;
    });
    const steps = room.steps.map((s, i) => {
      const legend = el("legend", { id: `staff-room-${room.id}-${s.id}-h`, textContent: t("staff.rooms.step", { n: i + 1 }) });
      const text = el("textarea", { rows: 4 });
      text.setAttribute("aria-labelledby", legend.id);
      text.id = `staff-room-${room.id}-${s.id}-text`;
      const photo = photoPick(list.photos, t("staff.rooms.photo.none"), "");
      photo.setAttribute("aria-label", t("staff.rooms.field.photo"));
      const look = () => photo.refresh();
      const photoField = field(t("staff.rooms.field.photo"), photo);
      photoField.append(since(`${s.id}/photo`, photo));
      /* The field's label and the keyboard both land on the button that opens the library. */
      photo.focusTarget.id = photo.id; photo.removeAttribute("id");
      inputs[`${s.id}/text`] = text;
      inputs[`${s.id}/photo`] = photo;
      return { look, el: el("fieldset", { className: "staff-step" }, legend, el("div", { className: "field" }, text, since(`${s.id}/text`, text)), photoField) };
    });
    inputs.note = el("textarea", { rows: 3 });
    const noteField = field(roomLabel("note"), inputs.note);
    noteField.append(since("note", inputs.note));
    const save = el("button", { type: "submit", className: "btn", textContent: t("staff.rooms.save") });
    const cancel = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel") });
    const form = el("form", { className: "staff-room", noValidate: true }, box, ...fields, ...steps.map((x) => x.el), noteField,
      el("div", { className: "staff-actions" }, cancel, save));

    const typed = () => ({ ...Object.fromEntries([...ROOM_WORDS, "note"].map((k) => [k, inputs[k].value])),
      steps: Object.fromEntries(room.steps.map((s) => [s.id, { text: inputs[`${s.id}/text`].value, photo: inputs[`${s.id}/photo`].value || null }])) });
    let started = null, seen = null;
    const fill = (r) => {
      started = valuesOf(r);
      seen = { version: list.version, values: started };
      for (const [k, input] of Object.entries(inputs)) {
        const [sid, part] = k.split("/");
        input.value = part ? (started.steps[sid][part] || "") : started[k];
        showSince(k, null);
      }
      steps.forEach((x) => x.look());
      box.hidden = true;
    };
    /* Only what differs from the room as last known saved: what the form opened with, or, after a stale tab, the values
       saved since, so a second Save Room puts every field the form shows over theirs. */
    const changed = () => {
      const now = typed();
      const base = seen.values;
      const out = {};
      for (const k of [...ROOM_WORDS, "note"]) if (now[k] !== base[k]) out[k] = now[k];
      for (const s of room.steps) {
        const a = now.steps[s.id], b = base.steps[s.id];
        const step = { ...(a.text !== b.text ? { text: a.text } : {}), ...(a.photo !== b.photo ? { photo: a.photo } : {}) };
        if (Object.keys(step).length) (out.steps ||= {})[s.id] = step;
      }
      return out;
    };
    const say2 = (words) => { box.replaceChildren(noteBox(words)); box.hidden = false; say(words); };
    const sameAs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    async function send(again = true) {
      if (isBusy(save)) return;
      const fieldsNow = changed();
      if (!Object.keys(fieldsNow).length) return say2(t("staff.rooms.unchanged"));
      const undo = busy(save, t("staff.pages.saving"));
      const unlock = lockFlight(form);
      const r = await call("/api/staff/pages", { method: "POST", body: { action: "room", room: room.id, fields: fieldsNow, expected: seen.version } }).catch(offline);
      undo(); unlock();
      if (!section.isConnected) return;
      if (r.status === 409 && r.body.room && r.body.current) {
        const theirs = valuesOf(r.body.room);
        const known = sameAs(theirs, seen.values);
        seen = { version: r.body.current, values: theirs };
        let differs = false;
        for (const k of [...ROOM_WORDS, "note"]) { const d = theirs[k] !== started[k]; differs ||= d; showSince(k, d ? theirs[k] : null); }
        for (const s of room.steps) for (const part of ["text", "photo"]) {
          const d = theirs.steps[s.id][part] !== started.steps[s.id][part];
          differs ||= d;
          showSince(`${s.id}/${part}`, d ? (part === "photo" ? photoName(theirs.steps[s.id].photo) : theirs.steps[s.id].text) : null);
        }
        if ((known || !differs) && again) return send(false);
        say2(known || !differs ? t("staff.pages.error.failed") : t("staff.rooms.conflict"));
        await load();
        return;
      }
      if (r.status === 422 || r.status === 400) {
        const k = ROOM_ERRORS[r.body.error];
        return say2(k ? t("staff.rooms.error.words", { field: roomLabel(k), max: list.limits[k === "steps" ? "text" : k] })
          : r.body.error === "room.photo" ? t("staff.rooms.error.photo") : t("staff.pages.error.failed"));
      }
      if (r.status !== 200) { const [, words] = r.status === 0 ? [null, t("staff.pages.error.failed")] : refused(r); return say2(words); }
      say(publishNote(r.body, t("staff.rooms.done")));
      published();
      pagesChanged();
      await load();
      const fresh = list.rooms.find((x) => x.id === room.id);
      if (fresh) fill(fresh);
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await send();
      // The list is drawn again after a save or a stale tab, which moves the form: focus goes back to its button.
      if (form.isConnected && (!document.activeElement || document.activeElement === document.body)) save.focus();
    });
    cancel.addEventListener("click", () => { const id = open.id; open = null; draw(); section.querySelector(`[data-room="${id}"]`)?.focus(); });
    fill(room);
    return { id: room.id, form, first: inputs.name, seen: () => seen, syncTo: (r) => { if (sameAs(valuesOf(r), seen.values)) seen = { ...seen, version: list.version }; } };
  }

  function draw() {
    const items = list.rooms.map((r) => {
      const change = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.rooms.open") });
      change.setAttribute("aria-label", t("staff.rooms.openName", { name: r.name }));
      change.dataset.room = r.id;
      change.setAttribute("aria-expanded", String(open?.id === r.id));
      change.addEventListener("click", () => {
        if (open?.id === r.id) return open.first.focus();
        open = roomForm(r);
        draw();
        open.first.focus();
      });
      return el("li", { className: "staff-form" }, el("h3", { textContent: r.name }), el("p", { textContent: [r.building, r.where].filter(Boolean).join(" · ") }),
        el("div", { className: "staff-actions" }, change), open?.id === r.id && open.form);
    });
    body.replaceChildren(el("ul", { className: "staff-forms" }, ...items));
  }
  async function load() {
    const seq = panel.begin();
    const r = await call("/api/staff/rooms").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(seq)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    list = r.body;
    const mine = open && list.rooms.find((x) => x.id === open.id);
    if (mine) open.syncTo(mine);
    draw();
    panel.applied();
  }
  load();
  return section;
}

/* ---------- hub events ---------- */

/* A refused event save, said in the event's own words: [the code, the field's label key, its limit]. */
const EVENT_WORD_ERRORS = { "event.description": ["staff.events.field.description", "description"],
  "event.label": ["staff.events.field.label", "label"], "event.lead": ["staff.events.field.lead", "lead"],
  "event.body": ["staff.events.field.body", "paragraph"], "event.details": ["staff.events.field.details", "detail"],
  "event.peopleTitle": ["staff.events.field.peopleTitle", "sectionTitle"], "event.directionsTitle": ["staff.events.field.directionsTitle", "directionsTitle"],
  "event.highlights": ["staff.events.field.highlightsTitle", "sectionTitle"], "event.programme": ["staff.events.field.programmeTitle", "sectionTitle"] };

/* The Hub Events part: every Student Mental Health Hub event and its own page, made and changed here.
   An event is saved whole, as one change that publishes, the way a room's words are; the form is
   built once per event, so what was typed stands through a refusal or a stale tab, and a second save
   then goes over what was saved since, knowingly. A new event's id and address are the server's to
   give (its title's words, under /initiatives/), unless an address is typed for it. */
function eventsSection() {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-events-h", textContent: t("staff.events.title") }), el("p", { textContent: t("staff.events.how") }), body);
  section.setAttribute("aria-labelledby", "staff-events-h");
  const panel = panelRefresh(section, body);
  let list = null, open = null;

  const lines = (ta) => ta.value.split("\n").map((x) => x.trim()).filter(Boolean);
  /* A library photo choice, as a room step's is: the photo shown, the library a grid of pictures.
     Returns [field, picker]; the picker reads and writes like the select it replaces. */
  const photoField = (label, value) => {
    const pick = photoPick(list.photos, t("staff.events.photo.none"), value || "");
    pick.setAttribute("aria-label", label);
    const f = field(label, pick);
    /* The field's label and the keyboard both land on the button that opens the library. */
    pick.focusTarget.id = pick.id; pick.removeAttribute("id");
    return [f, pick];
  };
  const iconSelect = (value) => {
    const s = el("select", {}, el("option", { value: "", textContent: t("staff.events.icon.none") }),
      ...list.icons.map((n) => el("option", { value: n, textContent: n })));
    s.value = value || "";
    return s;
  };
  /* A repeatable set of rows (buttons, people, points, items): each row is built by `make`, read by
     its own read(); rows are live elements, so adding or taking one away keeps what the others hold. */
  const rowSet = (make, addKey) => {
    const holder = el("div", {});
    const rows = [];
    const renumber = () => rows.forEach((r) => r.draw?.());
    const add = (value) => { const row = make(value, () => { row.el.remove(); rows.splice(rows.indexOf(row), 1); renumber(); }); rows.push(row); holder.append(row.el); renumber(); };
    const addBtn = el("button", { type: "button", className: "btn btn--quiet", textContent: t(addKey) });
    addBtn.addEventListener("click", () => add(null));
    return { el: el("div", {}, holder, el("div", { className: "staff-actions" }, addBtn)), add,
      read: () => rows.map((r) => r.read()).filter(Boolean) };
  };
  const linkRow = (headingKey) => (value, remove) => {
    const label = textInput(value?.label || "");
    const href = textInput(value?.href || "");
    const icon = iconSelect(value?.icon);
    const away = el("button", { type: "button", className: "btn btn--quiet" });
    const box = el("fieldset", { className: "staff-step" }, el("legend", {}),
      field(t("staff.events.field.linkLabel"), label), field(t("staff.events.field.linkHref"), href),
      field(t("staff.events.field.linkIcon"), icon), el("div", { className: "staff-actions" }, away));
    const legend = box.querySelector("legend");
    const n = () => [...box.parentElement.children].indexOf(box) + 1;
    away.addEventListener("click", remove);
    const draw = () => { legend.textContent = t(headingKey, { n: n() }); away.textContent = t("staff.events.removeLink", { n: n() }); };
    return { el: box, draw, read: () => {
      const l = label.value.trim(), h = href.value.trim();
      if (!l && !h) return null;
      return { label: l, href: h, ...(icon.value ? { icon: icon.value } : {}) };
    } };
  };

  function eventForm(ev) {
    const isNew = !ev;
    const box = el("div", { hidden: true });
    const say2 = (words) => { box.replaceChildren(noteBox(words)); box.hidden = false; say(words); };
    const title = textInput(ev?.title || "");
    const path = textInput(ev?.path || "");
    const label = textInput(ev?.label || "");
    const lead = textInput(ev?.lead || "");
    const description = el("textarea", { rows: 2, value: ev?.description || "" });
    const bodyTa = el("textarea", { rows: 5, value: (ev?.body || []).join("\n") });
    const detailsTa = el("textarea", { rows: 3, value: (ev?.details || []).join("\n") });
    const [hp1, hs1] = photoField(t("staff.events.photo", { n: 1 }), ev?.photos?.[0]);
    const [hp2, hs2] = photoField(t("staff.events.photo", { n: 2 }), ev?.photos?.[1]);
    const [hp3, hs3] = photoField(t("staff.events.photo", { n: 3 }), ev?.photos?.[2]);
    const primaryLabel = textInput(ev?.primary?.label || "");
    const primaryHref = textInput(ev?.primary?.href || "");
    const moreLinks = rowSet(linkRow("staff.events.link"), "staff.events.addLink");
    (ev?.links || []).forEach((l) => moreLinks.add(l));
    const peopleTitle = textInput(ev?.peopleTitle || "");
    const people = rowSet((value, remove) => {
      const [pf, ps] = photoField(t("staff.events.field.personPhoto"), value?.photo);
      const name = textInput(value?.name || "");
      const role = textInput(value?.role || "");
      const line = textInput(value?.line || "");
      const away = el("button", { type: "button", className: "btn btn--quiet" });
      const box2 = el("fieldset", { className: "staff-step" }, el("legend", {}), pf,
        field(t("staff.events.field.personName"), name), field(t("staff.events.field.personRole"), role),
        field(t("staff.events.field.personLine"), line), el("div", { className: "staff-actions" }, away));
      const legend = box2.querySelector("legend");
      const n = () => [...box2.parentElement.children].indexOf(box2) + 1;
      away.addEventListener("click", remove);
      return { el: box2, draw: () => { legend.textContent = t("staff.events.person", { n: n() }); away.textContent = t("staff.events.removePerson", { n: n() }); },
        read: () => { const nm = name.value.trim();
          if (!nm && !role.value.trim() && !line.value.trim() && !ps.value) return null;
          return { photo: ps.value || null, name: nm, role: role.value.trim(), line: line.value.trim() }; } };
    }, "staff.events.addPerson");
    (ev?.people || []).forEach((p) => people.add(p));
    const hiTitle = textInput(ev?.highlights?.title || "");
    const hiBody = el("textarea", { rows: 3, value: (ev?.highlights?.body || []).join("\n") });
    const hiItems = rowSet((value, remove) => {
      const icon = iconSelect(value?.icon);
      const text = textInput(value?.text || "");
      const away = el("button", { type: "button", className: "btn btn--quiet" });
      const box2 = el("fieldset", { className: "staff-step" }, el("legend", {}),
        field(t("staff.events.field.itemIcon"), icon), field(t("staff.events.field.itemText"), text),
        el("div", { className: "staff-actions" }, away));
      const legend = box2.querySelector("legend");
      const n = () => [...box2.parentElement.children].indexOf(box2) + 1;
      away.addEventListener("click", remove);
      return { el: box2, draw: () => { legend.textContent = t("staff.events.item", { n: n() }); away.textContent = t("staff.events.removeItem", { n: n() }); },
        read: () => { const tx = text.value.trim(); if (!tx && !icon.value) return null;
          return { ...(icon.value ? { icon: icon.value } : {}), text: tx }; } };
    }, "staff.events.addItem");
    (ev?.highlights?.items || []).forEach((it) => hiItems.add(it));
    const [hip1, his1] = photoField(t("staff.events.photo", { n: 1 }), ev?.highlights?.photos?.[0]);
    const [hip2, his2] = photoField(t("staff.events.photo", { n: 2 }), ev?.highlights?.photos?.[1]);
    const prTitle = textInput(ev?.programme?.title || "");
    const program = choice([["peer", t("staff.events.program.peer")], ["craft", t("staff.events.program.craft")], ["workshops", t("staff.events.program.workshops")]], ev?.programme?.program || "peer");
    const topics = rowSet((value, remove) => {
      const term = textInput(value?.term || "");
      const text = textInput(value?.text || "");
      const href = textInput(value?.href || "");
      const away = el("button", { type: "button", className: "btn btn--quiet" });
      const box2 = el("fieldset", { className: "staff-step" }, el("legend", {}),
        field(t("staff.events.field.topicTerm"), term), field(t("staff.events.field.topicText"), text),
        field(t("staff.events.field.topicHref"), href), el("div", { className: "staff-actions" }, away));
      const legend = box2.querySelector("legend");
      const n = () => [...box2.parentElement.children].indexOf(box2) + 1;
      away.addEventListener("click", remove);
      return { el: box2, draw: () => { legend.textContent = t("staff.events.topic", { n: n() }); away.textContent = t("staff.events.removeTopic", { n: n() }); },
        read: () => { const tm = term.value.trim();
          if (!tm && !text.value.trim() && !href.value.trim()) return null;
          return { term: tm, text: text.value.trim(), ...(href.value.trim() ? { href: href.value.trim() } : {}) }; } };
    }, "staff.events.addTopic");
    (ev?.programme?.topics || []).forEach((tp) => topics.add(tp));
    const [pp1, ps1] = photoField(t("staff.events.photo", { n: 1 }), ev?.programme?.photos?.[0]);
    const prLinks = rowSet(linkRow("staff.events.link"), "staff.events.addLink");
    (ev?.programme?.links || []).forEach((l) => prLinks.add(l));
    const galleryFields = [];
    const gallerySelects = [];
    for (let i = 0; i < 4; i++) { const [f, s] = photoField(t("staff.events.photo", { n: i + 1 }), ev?.gallery?.[i]); galleryFields.push(f); gallerySelects.push(s); }
    const place = el("select", {}, el("option", { value: "", textContent: t("staff.events.place.none") }),
      ...list.places.map((p) => el("option", { value: p.id, textContent: p.name })));
    place.value = ev?.place || "";
    const directionsTitle = textInput(ev?.directionsTitle || "");
    const shown = el("input", { type: "checkbox" });
    shown.checked = !ev?.hidden;
    const save = el("button", { type: "submit", className: "btn", textContent: t("staff.events.save") });
    const cancel = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel") });
    const form = el("form", { className: "staff-room", noValidate: true }, box,
      field(t("staff.events.field.title"), title),
      field(t("staff.events.field.path"), path, t("staff.events.help.path")),
      field(t("staff.events.field.label"), label, t("staff.events.help.label")),
      field(t("staff.events.field.lead"), lead),
      field(t("staff.events.field.description"), description),
      field(t("staff.events.field.body"), bodyTa, t("staff.events.help.body")),
      field(t("staff.events.field.details"), detailsTa, t("staff.events.help.details")),
      el("h3", { textContent: t("staff.events.field.photos") }), el("p", { className: "field-help", textContent: t("staff.events.help.photos") }), hp1, hp2, hp3,
      field(t("staff.events.field.primaryLabel"), primaryLabel),
      field(t("staff.events.field.primaryHref"), primaryHref),
      el("h3", { textContent: t("staff.events.field.links") }), moreLinks.el,
      field(t("staff.events.field.peopleTitle"), peopleTitle, t("staff.events.help.peopleTitle")),
      el("h3", { textContent: t("staff.events.field.people") }), people.el,
      field(t("staff.events.field.highlightsTitle"), hiTitle, t("staff.events.help.highlightsTitle")),
      field(t("staff.events.field.highlightsBody"), hiBody),
      el("h3", { textContent: t("staff.events.field.items") }), hiItems.el,
      el("h3", { textContent: t("staff.events.field.highlightsPhotos") }), hip1, hip2,
      field(t("staff.events.field.programmeTitle"), prTitle, t("staff.events.help.programmeTitle")),
      field(t("staff.events.field.program"), program),
      el("h3", { textContent: t("staff.events.field.topics") }), topics.el,
      el("h3", { textContent: t("staff.events.field.programmePhotos") }), pp1,
      el("h3", { textContent: t("staff.events.field.programmeLinks") }), prLinks.el,
      el("h3", { textContent: t("staff.events.field.gallery") }), el("p", { className: "field-help", textContent: t("staff.events.help.gallery") }), ...galleryFields,
      field(t("staff.events.field.place"), place),
      field(t("staff.events.field.directionsTitle"), directionsTitle),
      field(t("staff.events.field.shown"), shown),
      el("div", { className: "staff-actions" }, cancel, save));
    const read = () => ({ schema: "bss.hubevent/1", ...(ev?.id ? { id: ev.id } : {}),
      ...(path.value.trim() ? { path: path.value.trim() } : {}),
      hidden: !shown.checked, order: ev?.order ?? nextOrder(), title: title.value.trim(),
      description: description.value.trim(), label: label.value.trim(), lead: lead.value.trim(),
      body: lines(bodyTa), details: lines(detailsTa),
      photos: [hs1.value, hs2.value, hs3.value].filter(Boolean),
      /* Fields the form does not edit are carried from the record as it stands
         (Q-1408): the primary link's icon, and a third highlights or programme
         photo — the record allows three and the form offers two pickers. */
      primary: primaryLabel.value.trim() || primaryHref.value.trim() ? { label: primaryLabel.value.trim(), href: primaryHref.value.trim(), ...(ev?.primary?.icon ? { icon: ev.primary.icon } : {}) } : null,
      links: moreLinks.read(), peopleTitle: peopleTitle.value.trim(), people: people.read(),
      highlights: hiTitle.value.trim() ? { title: hiTitle.value.trim(), body: lines(hiBody), items: hiItems.read(), photos: [his1.value, his2.value, ev?.highlights?.photos?.[2]].filter(Boolean) } : null,
      programme: prTitle.value.trim() ? { program: program.value, title: prTitle.value.trim(), body: ev?.programme?.body || [], topics: topics.read(), photos: [ps1.value, ev?.programme?.photos?.[1], ev?.programme?.photos?.[2]].filter(Boolean), links: prLinks.read() } : null,
      gallery: gallerySelects.map((s) => s.value).filter(Boolean),
      place: place.value || null, directionsTitle: directionsTitle.value.trim() });
    let started = null, seenVersion = list.version, startedRecord = ev ? JSON.stringify(ev) : null;
    const sameAs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    started = read();
    /* The newer record a same-event conflict showed beside this draft: while
       it stands, pressing Save Event again is the publisher's explicit choice
       to save this draft over it, so the send adopts the fresh version first.
       Choosing the newer version instead replaces this draft with a form
       opened on it. Until either choice, the draft is kept as it stands. */
    let conflictFresh = null;
    const showConflict = (fresh) => {
      conflictFresh = fresh;
      const newer = el("div", {},
        el("p", {}, el("strong", { textContent: t("staff.events.conflictNewer") })),
        el("p", { textContent: [fresh.title, fresh.label, fresh.path].filter(Boolean).join(" · ") }),
        fresh.description ? el("p", { textContent: fresh.description }) : null);
      const useNewer = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.events.conflictUseNewer") });
      useNewer.addEventListener("click", () => { open = eventForm(fresh); draw(); open.first.focus(); });
      box.replaceChildren(noteBox(t("staff.events.conflictMine")), newer, el("div", { className: "staff-actions" }, useNewer));
      box.hidden = false;
      say(t("staff.events.conflictMine"));
    };
    async function send() {
      if (isBusy(save)) return;
      const editorAtSend = open;
      if (conflictFresh) { seenVersion = list.version; conflictFresh = null; }
      const rec = read();
      if (sameAs(rec, started)) return say2(t("staff.events.unchanged"));
      const undo = busy(save, t("staff.pages.saving"));
      const unlock = lockFlight(form);
      const r = await call("/api/staff/pages", { method: "POST", body: { action: "event", events: [rec], expected: seenVersion } }).catch(offline);
      undo(); unlock();
      if (!section.isConnected) return;
      if (r.status === 409 && r.body.current) {
        /* The fresh version is adopted only when this event is not the one
           that changed (Q-2557): adopting it over a changed record would
           send this retained draft's stale fields under the new version
           with no reconciliation. When this event is the one that changed,
           the newer record stands beside the draft and the publisher chooses:
           take the newer version, or press Save Event again to save this
           draft over it (send() adopts the fresh version on that press). */
        const fresh = Array.isArray(r.body.events) ? r.body.events.find((x) => x.id === ev?.id) : null;
        const mineChanged = !!(ev?.id && fresh && JSON.stringify(fresh) !== startedRecord);
        if (!ev?.id || (fresh && JSON.stringify(fresh) === startedRecord)) seenVersion = r.body.current;
        if (Array.isArray(r.body.events)) { list = { ...list, version: r.body.current, events: r.body.events }; }
        if (mineChanged) showConflict(fresh);
        else say2(t("staff.events.conflict"));
        draw();
        return;
      }
      if (r.status === 422 || r.status === 400) {
        const code = r.body.error || "";
        if (code === "event.title") return say2(t("staff.events.error.title", { max: list.limits.title }));
        if (code === "event.photo") return say2(t("staff.events.error.photo"));
        if (code === "event.link") return say2(t("staff.events.error.link"));
        if (code === "event.path" || code === "event.id" || code === "event.unknown") return say2(t("staff.events.error.path"));
        if (code === "event.place") return say2(t("staff.events.error.place"));
        if (code === "event.people") return say2(t("staff.events.error.people"));
        if (code === "event.icon") return say2(t("staff.events.error.icon"));
        const w = EVENT_WORD_ERRORS[code];
        if (w) return say2(t("staff.events.error.words", { field: t(w[0]), max: list.limits[w[1]] }));
        return say2(t("staff.pages.error.failed"));
      }
      if (r.status !== 200) { const [, words] = r.status === 0 ? [null, t("staff.pages.error.failed")] : refused(r); return say2(words); }
      say(publishNote(r.body, t("staff.events.done")));
      published();
      pagesChanged();
      const id = r.body.event || ev?.id;
      await load();
      /* Q-3338: reopen only if this editor is still the open one; an editor opened
         for another event during the await must not be replaced. */
      if (open !== editorAtSend) return;
      const fresh = list.events.find((x) => x.id === id);
      if (fresh) { open = eventForm(fresh); draw(); }
    }
    form.addEventListener("submit", async (e) => { e.preventDefault(); await send(); if (form.isConnected && (!document.activeElement || document.activeElement === document.body)) save.focus(); });
    cancel.addEventListener("click", () => { open = null; draw(); });
    return { id: ev?.id || null, isNew, form, first: title,
      syncTo: (fresh) => { if (fresh && startedRecord === JSON.stringify(fresh)) seenVersion = list.version; } };
  }
  const nextOrder = () => (list.events.reduce((m, e) => Math.max(m, e.order || 0), 0) + 1);

  async function move(ev, dir) {
    const i = list.events.indexOf(ev);
    const other = list.events[i + dir];
    if (!other) return;
    /* A swap of order values is a no-op when the two orders tie or are absent (the server
       breaks ties by id), so in that case every event takes a distinct rank from its new
       position and all of them are sent (Q-3355). */
    let events;
    if ((ev.order ?? null) === (other.order ?? null) || ev.order == null || other.order == null) {
      const swapped = [...list.events];
      [swapped[i], swapped[i + dir]] = [swapped[i + dir], swapped[i]];
      events = swapped.map((e, j) => ({ ...e, order: j + 1 }));
    } else {
      events = [{ ...ev, order: other.order }, { ...other, order: ev.order }];
    }
    const r = await call("/api/staff/pages", { method: "POST", body: { action: "event", events, expected: list.version } }).catch(offline);
    if (!section.isConnected) return;
    if (r.status !== 200) { const [, words] = r.status === 0 ? [null, t("staff.pages.error.failed")] : refused(r); say(words); await load(); return; }
    say(publishNote(r.body, t("staff.events.done")));
    published();
    pagesChanged();
    await load();
  }

  function draw() {
    const items = list.events.map((ev, i) => {
      const change = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.events.open") });
      change.setAttribute("aria-label", t("staff.events.openName", { name: ev.title }));
      change.dataset.event = ev.id;
      change.setAttribute("aria-expanded", String(open?.id === ev.id));
      change.addEventListener("click", () => {
        if (open?.id === ev.id) return open.first.focus();
        open = eventForm(ev);
        draw();
        open.first.focus();
      });
      const up = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.events.up"), disabled: i === 0 });
      up.addEventListener("click", () => move(ev, -1));
      const down = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.events.down"), disabled: i === list.events.length - 1 });
      down.addEventListener("click", () => move(ev, 1));
      const look = el("a", { className: "btn btn--quiet", target: "_blank", rel: "noopener", href: `/api/staff/preview/pg-${ev.id}`, textContent: t("staff.events.look") });
      return el("li", { className: "staff-form" },
        el("h3", {}, el("span", { textContent: ev.title }), ...(ev.hidden ? [" ", el("span", { className: "staff-chip is-closed", textContent: t("staff.events.hidden") })] : [])),
        el("p", { textContent: [ev.label, ev.path].filter(Boolean).join(" · ") }),
        el("div", { className: "staff-actions" }, change, up, down, look),
        open?.id === ev.id && open.form);
    });
    const fresh = el("button", { type: "button", className: "btn", textContent: t("staff.events.new") });
    fresh.addEventListener("click", () => { open = eventForm(null); draw(); open.first.focus(); });
    body.replaceChildren(el("ul", { className: "staff-forms" }, ...items),
      ...(open?.isNew ? [open.form] : []),
      el("div", { className: "staff-actions" }, fresh));
  }
  async function load() {
    const seq = panel.begin();
    const r = await call("/api/staff/events").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(seq)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    list = r.body;
    if (open && !open.isNew) { const mine = list.events.find((x) => x.id === open.id); if (mine) open.syncTo(mine); }
    draw();
    panel.applied();
  }
  load();
  return section;
}


/* ---------- ribbons ---------- */

/* A refused ribbon save, said in the set's own words: the code the server sent, and the words
   for it. */
const RIBBON_ERROR_WORDS = { "ribbon.title": "staff.ribbons.error.title", "ribbon.local": "staff.ribbons.error.local",
  "ribbon.causes": "staff.ribbons.error.causes", "ribbon.note": "staff.ribbons.error.note",
  "ribbon.tone": "staff.ribbons.error.tone", "ribbon.references": "staff.ribbons.error.field",
  "ribbon.field": "staff.ribbons.error.field" };

/* The Ribbons part: the ribbon gallery's whole set — each ribbon's name, its artwork's colour,
   the Colors of Support meaning its line carries, the causes its card lists, and the sources
   its meaning rests on — in the order the cards are drawn. The set is saved whole, as one
   change that publishes, the way the Feeling Check-In's set is saved. A ribbon's artwork is
   drawn, not a photo: its colour is the choice. The sources are edited here, not carried
   unseen: a coloured ribbon cannot be saved without at least one (the set's own rule), so a
   ribbon added on this part has to be able to gain one here. */
function ribbonsSection() {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-ribbons-h", textContent: t("staff.ribbons.title") }), el("p", { textContent: t("staff.ribbons.how") }), body);
  section.setAttribute("aria-labelledby", "staff-ribbons-h");
  const panel = panelRefresh(section, body);
  let list = null;

  const rowsBox = el("div", {});
  const problem = el("div", { hidden: true });
  const addBtn = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.add") });
  const saveBtn = el("button", { type: "submit", className: "btn", textContent: t("staff.ribbons.save") });
  const form = el("form", { className: "staff-form", noValidate: true }, problem, rowsBox,
    el("div", { className: "staff-actions" }, addBtn, saveBtn));
  const lines = (ta) => ta.value.split("\n").map((x) => x.trim()).filter(Boolean);
  const toneName = (tone) => tone.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());

  function row(r = {}) {
    const title = textInput(r.title || "");
    const tone = el("select", {}, el("option", { value: "", textContent: t("staff.ribbons.tone.plain") }),
      ...(list?.tones || []).map((n) => el("option", { value: n, textContent: toneName(n) })));
    tone.value = r.tone || "";
    const local = textInput(r.local || "");
    const causes = el("textarea", { rows: 4 });
    causes.value = (r.causes || []).join("\n");
    const note = textInput(r.note || "");
    const localF = field(t("staff.ribbons.field.local"), local);
    const causesF = field(t("staff.ribbons.field.causes"), causes, t("staff.ribbons.help.causes"));
    const noteF = field(t("staff.ribbons.field.note"), note);
    /* The sources, one pair of boxes each — the name a visitor reads and the address it
       leads to — with room to add up to the set's own limit and to take one away. A pair
       with both halves empty is not a source and is not sent. */
    const refsBox = el("div", {});
    const addRef = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.references.add") });
    const syncRefs = () => { addRef.disabled = refsBox.children.length >= (list?.limits?.references || 4); };
    const refRow = (ref = {}) => {
      const label = textInput(ref.label || "");
      const href = textInput(ref.href || "");
      const drop = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.references.remove") });
      const pair = el("div", { className: "staff-form" },
        field(t("staff.ribbons.references.label"), label), field(t("staff.ribbons.references.href"), href),
        el("div", { className: "staff-actions" }, drop));
      pair.refInputs = { label, href };
      drop.addEventListener("click", () => { pair.remove(); syncRefs(); });
      return pair;
    };
    addRef.addEventListener("click", () => { const pair = refRow(); refsBox.append(pair); syncRefs(); pair.refInputs.label.focus(); });
    for (const ref of r.references || []) refsBox.append(refRow(ref));
    const refsF = field(t("staff.ribbons.field.references"), el("div", {}, refsBox, addRef), t("staff.ribbons.help.references"));
    const readRefs = () => [...refsBox.children].map((pair) => ({ label: pair.refInputs.label.value.trim(), href: pair.refInputs.href.value.trim() }))
      .filter((ref) => ref.label || ref.href);
    const up = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.up") });
    const down = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.down") });
    const away = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.ribbons.remove") });
    const box = el("div", { className: "staff-form" },
      field(t("staff.ribbons.field.name"), title), field(t("staff.ribbons.field.tone"), tone),
      localF, causesF, noteF, refsF,
      el("div", { className: "staff-actions" }, up, down, away));
    box.ribbon = { title, tone, local, causes, note, readRefs };
    const sync = () => {
      const plain = !tone.value;
      localF.hidden = causesF.hidden = noteF.hidden = refsF.hidden = plain;
      syncRefs();
      const rows = [...rowsBox.children];
      up.disabled = rows.indexOf(box) <= 0;
      down.disabled = rows.indexOf(box) === rows.length - 1;
      away.disabled = rows.length <= 1;
    };
    box.ribbon.sync = sync;
    tone.addEventListener("change", sync);
    up.addEventListener("click", () => { box.previousElementSibling?.before(box); syncAll(); });
    down.addEventListener("click", () => { box.nextElementSibling?.after(box); syncAll(); });
    away.addEventListener("click", () => { box.remove(); syncAll(); });
    return box;
  }
  const syncAll = () => { for (const b of rowsBox.children) b.ribbon.sync(); addBtn.disabled = rowsBox.children.length >= (list?.limits?.count || 60); };
  const collect = () => [...rowsBox.children].map((b) => {
    const f = b.ribbon;
    const out = { tone: f.tone.value || null, title: f.title.value.trim(), local: f.local.value.trim(),
      causes: lines(f.causes), references: f.readRefs() };
    const note = f.note.value.trim();
    if (note) out.note = note;
    return out;
  });
  const fill = (ribbons) => { rowsBox.replaceChildren(...ribbons.map(row)); syncAll(); };
  addBtn.addEventListener("click", () => {
    const used = new Set(collect().map((r) => r.tone));
    const free = (list?.tones || []).find((n) => !used.has(n));
    const box = row(free ? { tone: free, title: toneName(free) } : {});
    rowsBox.append(box);
    syncAll();
    box.ribbon.title.focus();
  });
  /* The ribbons as this editor loaded them, and the version a conflict has
     already shown them: a second save press adopts that version knowingly. */
  let startedRibbons = null;
  let conflictVersion = null;
  const send = async (retried = false) => {
    if (isBusy(saveBtn)) return;
    const undo = busy(saveBtn, t("staff.pages.saving"));
    const unlock = lockFlight(form);
    const expected = conflictVersion || list.version;
    conflictVersion = null;
    const r = await call("/api/staff/pages", { method: "POST", body: { action: "ribbons", ribbons: collect(), expected } }).catch(offline);
    undo(); unlock();
    if (!section.isConnected) return;
    if (r.status === 409 && r.body.current) {
      const theirs = Array.isArray(r.body.ribbons) ? r.body.ribbons : null;
      /* The version is the whole structure document's, so a conflict here is
         usually an unrelated save. When the ribbons themselves are as this
         editor loaded them, the draft is resubmitted against the fresh
         version at once. When the ribbons are the thing that changed, the
         draft stays in the form and the conflict is shown: pressing Save
         again adopts the fresh version and saves this draft over theirs
         knowingly — the draft is never replaced unseen. */
      if (!retried && theirs && startedRibbons != null && JSON.stringify(theirs) === startedRibbons) {
        list = { ...list, version: r.body.current };
        return send(true);
      }
      if (theirs) conflictVersion = r.body.current;
      problem.replaceChildren(noteBox(t("staff.ribbons.conflict")));
      problem.hidden = false;
      say(t("staff.ribbons.conflict"));
      return;
    }
    if (r.status === 422 || r.status === 400) {
      const key = RIBBON_ERROR_WORDS[r.body.error || ""] || "staff.pages.error.failed";
      problem.replaceChildren(noteBox(t(key)));
      problem.hidden = false;
      say(t(key));
      return;
    }
    if (r.status !== 200) { const [box, words] = r.status === 0 ? [noteBox(t("staff.pages.error.failed")), t("staff.pages.error.failed")] : refused(r); problem.replaceChildren(box); problem.hidden = false; say(words); return; }
    problem.hidden = true;
    say(publishNote(r.body, t("staff.ribbons.done")));
    published();
    pagesChanged();
    await load();
    if (form.isConnected && (!document.activeElement || document.activeElement === document.body)) saveBtn.focus();
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); send(); });
  async function load() {
    const mine = panel.begin();
    const r = await call("/api/staff/ribbons").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    list = r.body;
    startedRibbons = JSON.stringify(list.ribbons || []);
    conflictVersion = null;
    body.replaceChildren(form);
    fill(list.ribbons);
    panel.applied();
  }
  load();
  return section;
}

/* ---------- earlier versions ---------- */

function versionsSection(me) {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-versions-h", textContent: t("staff.versions.title") }), el("p", { textContent: t("staff.versions.how") }), body);
  section.setAttribute("aria-labelledby", "staff-versions-h");
  const panel = panelRefresh(section, body);
  async function load(words) {
    const mine = panel.begin();
    const r = await call("/api/staff/versions").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    const { versions, expected } = r.body;
    if (!versions.length) { body.replaceChildren(el("p", { textContent: r.body.publishError ? t("staff.versions.failed") : t("staff.versions.none") })); panel.applied(); return; }
    const items = versions.map((v, i) => {
      const line = el("p", { textContent: t("staff.versions.item", { n: v.n, when: when(v.at), by: v.by || "—" }) });
      /* How much the version carries (WF89-88): its saved words, and whether it also carries
         a pages or structure change, so bringing it back is a judged step, not a blind one. */
      const size = el("p", { className: "staff-note", textContent: [t(v.words === 1 ? "staff.versions.words.one" : "staff.versions.words.other", { n: v.words || 0 }), v.structure ? t("staff.versions.structure") : ""].filter(Boolean).join(" · ") });
      if (i === 0) { line.append(" ", el("span", { className: "staff-chip is-open", textContent: t("staff.versions.current") })); return el("li", { className: "staff-form" }, line, size); }
      if (!me.canPublish) return el("li", { className: "staff-form" }, line, size);
      const ask = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.versions.restore", { n: v.n }) });
      const confirm = el("div", { className: "staff-drawer", hidden: true });
      ask.addEventListener("click", () => {
        const yes = el("button", { type: "button", className: "btn", textContent: t("staff.versions.yes") });
        const no = el("button", { type: "button", className: "btn btn--quiet", textContent: t("staff.pages.cancel"), onclick: () => { confirm.hidden = true; ask.focus(); } });
        yes.addEventListener("click", async () => {
          if (isBusy(yes)) return;
          const undo = busy(yes, t("staff.pages.saving"));
          const back = await call(`/api/staff/versions/${v.n}/restore`, { method: "POST", body: { expected } }).catch(offline);
          undo();
          if (!section.isConnected) return;
          /* A restored version is announced only when every step it needed
             reached the site: a publication failure in the reply stands in
             the confirm box instead of the done line (as publishNote does). */
          if (back.status === 200 && (back.body.publishError || back.body.purgeError || back.body.searchIndexError)) {
            confirm.replaceChildren(noteBox(t("staff.edit.updateFailed")));
            say(t("staff.edit.updateFailed"));
            return;
          }
          if (back.status === 200) return load(t("staff.versions.done", { n: v.n, m: back.body.published?.n ?? "—" }));
          const words2 = back.status === 409 ? t("staff.versions.conflict") : refused(back)[1];
          if (back.status === 409) return load(words2);
          confirm.replaceChildren(noteBox(words2));
          say(words2);
        });
        confirm.replaceChildren(el("p", { textContent: t("staff.versions.confirm", { n: v.n }) }), el("div", { className: "staff-actions" }, no, yes));
        confirm.hidden = false;
        yes.focus();
      });
      return el("li", { className: "staff-form" }, line, size, el("div", { className: "staff-actions" }, ask), confirm);
    });
    body.replaceChildren(el("ul", { className: "staff-forms" }, ...items));
    panel.applied();
    if (words) say(words);
  }
  published = () => { if (section.isConnected) load(); };
  load();
  return section;
}

/* ---------- who is calling ---------- */

function callersSection() {
  const body = el("div", {}, el("p", { textContent: t("staff.pages.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-callers-h", textContent: t("staff.callers.title") }), el("p", { textContent: t("staff.callers.how") }), body);
  section.setAttribute("aria-labelledby", "staff-callers-h");
  const panel = panelRefresh(section, body);
  async function load() {
    const mine = panel.begin();
    const r = await call("/api/staff/callers").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { body.replaceChildren(el("p", { textContent: t("staff.callers.failed") })); panel.applied(); return; }
    const callers = r.body.callers || [];
    if (!callers.length) { body.replaceChildren(el("p", { textContent: t("staff.callers.none") })); panel.applied(); return; }
    const items = callers.map((c) => {
      const line = el("p", { textContent: t("staff.callers.item", { caller: c.callerId, action: c.action, n: c.count || 0, when: when(c.lastAt) }) });
      line.append(" ", el("span", { className: `staff-chip ${c.known ? "is-open" : "is-closed"}`, textContent: t(c.known ? "staff.callers.known" : "staff.callers.unknown") }));
      const kids = [line];
      if (c.expectedCadenceMinutes) kids.push(el("p", { className: "staff-note", textContent: t("staff.callers.cadence", { n: c.expectedCadenceMinutes }) }));
      return el("li", { className: "staff-form" }, ...kids);
    });
    body.replaceChildren(el("ul", { className: "staff-forms" }, ...items));
    panel.applied();
  }
  load();
  return section;
}

/* ---------- who ---------- */

function whoBar(me) {
  const out = el("form", { className: "staff-who", method: "post", action: "/api/auth/signout" },
    el("p", { textContent: me.name ? t("staff.signedInAs", { name: me.name }) : t("staff.signedIn") }),
    el("button", { type: "submit", className: "btn btn--quiet", textContent: t("staff.signOut") }));
  return out;
}

/* ---------- the handover ---------- */

/* The shell (staff-signin.js) hands over once /api/staff/me has answered: who is here, where Sign
   in was to come back to, and enter(), which takes the sign-in states off the page for good. */
let shellApi = null;
export function mount(me, shell) {
  shellApi = shell;
  showTools(me);
}

/* ---------- overview ---------- */

/* The landing view, in SPILL's Today shape: what needs attention first, in the order it blocks the
   site, each line the whole way into the view that deals with it; then a card for every other view
   this account may use. The session note already carries the words state; the forms and pages parts
   report what they find as they load (answers waiting or failed, pages still drafts) through the
   two notes returned here, and the list is drawn again whenever one lands. An account with no tool
   at all gets the standing note instead, where it stood before. */
function overviewSection(me, go, offered, bare, searchNode) {
  const TITLES = { forms: "staff.forms.title", words: "staff.edit.title", pages: "staff.pages.title",
    rooms: "staff.rooms.title", events: "staff.events.title", versions: "staff.versions.title", settings: "staff.settings.title", rights: "staff.rights.title", callers: "staff.callers.title", ribbons: "staff.ribbons.title", programs: "staff.programs.title" };
  const LINES = { forms: t("staff.overview.tool.forms"), words: t("staff.overview.tool.words"), pages: t("staff.overview.tool.pages"),
    rooms: t("staff.overview.tool.rooms"), events: t("staff.overview.tool.events"), versions: t("staff.overview.tool.versions"), settings: t("staff.overview.tool.settings"), rights: t("staff.overview.tool.rights"), callers: t("staff.overview.tool.callers"), ribbons: t("staff.overview.tool.ribbons"), programs: t("staff.overview.tool.programs") };
  const found = { deliveries: null, drafts: null };
  const needs = el("div", { className: "staff-needs" });
  const draw = () => {
    if (bare) { needs.replaceChildren(el("p", { className: "staff-note", textContent: t("staff.nothing") })); return; }
    const items = [];
    if (me.publishError || me.purgeError || me.searchIndexError || me.sharedError || me.noteError) items.push(["words", t("staff.edit.updateFailed")]);
    const d = found.deliveries;
    if (d && !d.connect) items.push(["forms", t("staff.delivery.off")]);
    else if (d) {
      if (d.stuck) items.push(["forms", t(d.stuck === 1 ? "staff.overview.stuckSend.one" : "staff.overview.stuckSend.other", { n: d.stuck })]);
      if (d.failed) items.push(["forms", t(d.failed === 1 ? "staff.overview.failedSend.one" : "staff.overview.failedSend.other", { n: d.failed })]);
      if (d.pending) items.push(["forms", t(d.pending === 1 ? "staff.overview.waitingSend.one" : "staff.overview.waitingSend.other", { n: d.pending })]);
      if (d.otherStuck) items.push(["forms", t(d.otherStuck === 1 ? "staff.overview.otherStuck.one" : "staff.overview.otherStuck.other", { n: d.otherStuck })]);
      if (d.otherFailed) items.push(["forms", t(d.otherFailed === 1 ? "staff.overview.otherFailed.one" : "staff.overview.otherFailed.other", { n: d.otherFailed })]);
      if (d.heldMail && !d.senderVerified) items.push(["forms", t("staff.overview.heldMail", { n: d.heldMail })]);
    }
    if (me.waiting) items.push(["words", t(me.waiting === 1 ? "staff.edit.waiting.one" : "staff.edit.waiting.other", { n: me.waiting })]);
    if (me.rightsWaiting) items.push(["rights", t(me.rightsWaiting === 1 ? "staff.rights.waiting.one" : "staff.rights.waiting.other", { n: me.rightsWaiting })]);
    if (found.drafts) items.push(["pages", t(found.drafts === 1 ? "staff.overview.drafts.one" : "staff.overview.drafts.other", { n: found.drafts })]);
    needs.replaceChildren(...(items.length ? items.map(([view, line]) => {
      const a = el("a", { className: "staff-need", href: `#${view}` },
        el("span", { textContent: line }), el("span", { className: "staff-need-go", textContent: t(TITLES[view]) }));
      a.addEventListener("click", (e) => { e.preventDefault(); go(view); });
      return a;
    }) : [el("div", { className: "staff-clear" },
      el("p", { textContent: t("staff.overview.clear") }),
      ...(offered.some(([id]) => id === "words") ? [el("p", { className: "staff-note", textContent: updateLine(me) })] : []))]));
  };
  const cards = el("div", { className: "staff-tools" }, ...offered.map(([id, titleKey]) => {
    const a = el("a", { className: "staff-tool", href: `#${id}` },
      el("span", { className: "staff-tool-name", textContent: t(titleKey) }),
      el("span", { textContent: LINES[id] }));
    a.addEventListener("click", (e) => { e.preventDefault(); go(id); });
    return a;
  }));
  /* What visitors cannot see, one click away: the Find Your People section is switched off on
     the home page (content/pages/home.json, b-home-explore) until it is ready for release, so
     its two doors stand here instead, where anyone signed in can open them. */
  const hiddenLink = (href, words) => el("a", { className: "staff-need", href },
    el("span", { textContent: words }),
    el("span", { className: "staff-need-go", textContent: t("staff.overview.hidden.open") }));
  const hidden = el("div", { className: "staff-hidden" },
    el("h3", { textContent: t("staff.overview.hidden.title") }),
    el("div", { className: "staff-needs" },
      hiddenLink("/explore/events/", t("staff.overview.hidden.events")),
      hiddenLink("/explore/", t("staff.overview.hidden.explore"))));
  /* Frequent actions: the jobs staff come here for most, each the whole way into the view it
     names, and only where this account may use that view (the same `offered` list the tool
     cards below are drawn from, so the two can never disagree about who gets what). */
  const ACTIONS = [["pages", "staff.overview.action.pages"], ["events", "staff.overview.action.events"],
    ["forms", "staff.overview.action.forms"], ["programs", "staff.overview.action.programs"],
    ["rooms", "staff.overview.action.rooms"], ["versions", "staff.overview.action.versions"]];
  const actionLinks = ACTIONS.filter(([id]) => offered.some(([v]) => v === id)).map(([id, key]) => {
    const a = el("a", { className: "staff-action", href: `#${id}`, textContent: t(key) });
    a.addEventListener("click", (e) => { e.preventDefault(); go(id); });
    return a;
  });
  const actions = actionLinks.length ? el("div", { className: "staff-actions-block" },
    el("h3", { textContent: t("staff.overview.actions.title") }),
    el("div", { className: "staff-action-list" }, ...actionLinks)) : null;
  const part = el("section", { className: "staff-part" },
    el("h2", { id: "staff-overview-h", textContent: t("staff.nav.overview") }),
    ...(searchNode ? [searchNode] : []),
    ...(actions ? [actions] : []),
    el("h3", { className: "staff-attention-h", textContent: t("staff.overview.attention.title") }),
    needs, cards, hidden);
  part.setAttribute("aria-labelledby", "staff-overview-h");
  draw();
  return { part, noteForms: (d) => { found.deliveries = d; draw(); }, notePages: (d) => { found.drafts = d.drafts; draw(); } };
}

/* Records requests (the unadvertised page, netlify/lib/rights.mjs). Most requests are
 * handled by the site itself the moment they are filed; this view is where the ones that
 * cannot be finished automatically wait — a copy already delivered to Connect or the backup
 * workbook, a correction with no new address in it, an expired new-address link. The director
 * finishes one by sending the notice: the site's standard words, or their own written in the
 * box. Lately finished requests are listed under it, so the record of what was done stands
 * where the waiting ones did. */
function rightsSection(me) {
  const body = el("div", {}, el("p", { textContent: t("staff.rights.loading") }));
  const section = el("section", { className: "staff-part" },
    el("h2", { id: "staff-rights-h", textContent: t("staff.rights.title") }),
    el("p", { textContent: t("staff.rights.intro") }), body);
  section.setAttribute("aria-labelledby", "staff-rights-h");
  const panel = panelRefresh(section, body);
  const KIND = { access: "staff.rights.kind.access", correction: "staff.rights.kind.correction", deletion: "staff.rights.kind.deletion" };
  const REASON = { delivered: "staff.rights.reason.delivered", correction: "staff.rights.reason.correction", swapExpired: "staff.rights.reason.swapExpired", access: "staff.rights.reason.access" };
  async function load() {
    const mine = panel.begin();
    const r = await call("/api/staff/rights").catch(offline);
    if (!section.isConnected) return;
    if (!panel.land(mine)) return;
    if (r.status !== 200) { const [box] = refused(r); body.replaceChildren(box); panel.applied(); return; }
    draw(r.body);
    panel.applied();
  }
  function requestCard(req) {
    const custom = el("textarea", { rows: 4 });
    const problem = el("div", { hidden: true });
    const finish = el("button", { type: "submit", className: "btn", textContent: t("staff.rights.finish") });
    const kids = [
      el("p", {}, el("strong", { textContent: t(KIND[req.kind]) }), ` \u00b7 ${t("staff.rights.filedLabel")} ${when(req.createdAt)}`),
      el("p", {}, el("strong", { textContent: `${t("staff.rights.addressLabel")}: ` }), req.address || ""),
    ];
    if (req.reason && REASON[req.reason]) kids.push(el("p", { textContent: t(REASON[req.reason]) }));
    if (req.outcome && req.outcome.deliveredRefs && req.outcome.deliveredRefs.length) kids.push(el("p", { textContent: t("staff.rights.deliveredLine", { refs: req.outcome.deliveredRefs.join(", ") }) }));
    /* References whose delivery was attempted but never confirmed stand on
       their own line, labelled as needing a check outside the site: they are
       not read as delivered, and not dropped from the card. */
    if (req.outcome && req.outcome.unknownRefs && req.outcome.unknownRefs.length) kids.push(el("p", { textContent: t("staff.rights.unknownLine", { refs: req.outcome.unknownRefs.join(", ") }) }));
    if (req.details) kids.push(el("div", {}, el("p", {}, el("strong", { textContent: t("staff.rights.detailsLabel") })), el("p", { textContent: req.details })));
    kids.push(field(t("staff.rights.customLabel"), custom, t("staff.rights.customHelp")), problem,
      el("div", { className: "staff-actions" }, finish));
    const form = el("form", { className: "staff-form", noValidate: true }, ...kids);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (isBusy(finish)) return;
      const undo = busy(finish, t("staff.rights.finishing"));
      const r = await call("/api/staff/rights/complete", { method: "POST", body: { id: req.id, customNotice: custom.value } }).catch(offline);
      undo();
      if (!section.isConnected) return;
      if (r.status !== 200) { problem.replaceChildren(noteBox(t("staff.rights.failed"))); problem.hidden = false; return; }
      say(t("staff.rights.done"));
      await load();
    });
    return form;
  }
  function draw(data) {
    const kids = [];
    if (!data.waiting.length && !data.working.length) kids.push(el("p", { textContent: t("staff.rights.none") }));
    kids.push(...data.waiting.map(requestCard));
    for (const req of data.working) kids.push(el("p", {}, el("strong", { textContent: t(KIND[req.kind]) }), ` \u00b7 ${t("staff.rights.state.processing")} \u00b7 ${when(req.createdAt)}`));
    if (data.done.length) {
      kids.push(el("h3", { textContent: t("staff.rights.recentTitle") }));
      for (const req of data.done) kids.push(el("p", {}, el("strong", { textContent: t(KIND[req.kind]) }), ` \u00b7 ${req.ref} \u00b7 ${t("staff.rights.state.done")}`));
    }
    body.replaceChildren(...kids);
  }
  load();
  return section;
}

function showTools(me) {
  shellApi.enter();
  /* One view at a time beside the workspace sidebar: the tools open on the dashboard, every job
     lives in its own view, and the sidebar stays beside whichever view is open, so nothing is a
     scroll through the other jobs. The view named by the address's hash opens when this account
     may use it; the sidebar and the dashboard's cards write the hash as they go, so a reload,
     and a kept page checking again on pageshow, lands back where the person was working.
     Every part still loads as it is built: the sidebar only shows and hides views, so no part's
     state — typed words, an open card, a stale token — is ever rebuilt by moving between views. */
  let overview = null;
  const forms = me.canRead || me.canSwitch || me.canEdit ? formsSection(me, (d) => overview?.noteForms(d)) : me.readAgain && readAgainSection();
  const pages = me.canEdit || me.canPublish;
  const views = [];
  const add = (id, node, titleKey) => { if (node) views.push([id, node, titleKey]); };
  add("forms", forms, "staff.forms.title");
  add("programs", me.canPrograms && programsSection(me), "staff.programs.title");
  add("words", pages && editSection(me), "staff.edit.title");
  add("pages", pages && pagesSection(me, (d) => overview?.notePages(d)), "staff.pages.title");
  add("rooms", me.canPublish && roomsSection(), "staff.rooms.title");
  add("events", me.canPublish && eventsSection(), "staff.events.title");
  add("ribbons", me.canPublish && ribbonsSection(), "staff.ribbons.title");
  add("versions", pages && versionsSection(me), "staff.versions.title");
  add("settings", me.canPublish && settingsSection(me), "staff.settings.title");
  add("rights", me.canPublish && rightsSection(me), "staff.rights.title");
  add("callers", me.canPublish && callersSection(), "staff.callers.title");
  /* Find a setting: one box over every view's own words — the labels of its fields, its folds
     named by the card they sit on, and its headings — that takes the editor to the one they
     named: its view opens, a fold holding it opens, and the place is ringed and focused. The
     index is read from the page as it stands when the box is used, so a part that has not
     loaded yet is simply not in it. */
  const words = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const findInput = el("input", { type: "search", id: "staff-find" });
  const findResults = el("div", { className: "staff-find-results" });
  const findBox = el("div", { className: "staff-find" },
    el("label", { htmlFor: "staff-find", textContent: t("staff.find.label") }), findInput, findResults);
  const viewTitles = () => Object.fromEntries([["overview", t("staff.nav.overview")], ...views.map(([id, , k]) => [id, t(k)])]);
  /* The index is built once and kept until the workspace's own shape changes:
     rebuilding it walked every view's labels, folds and headings on every
     keystroke, which made typing in the box stall on a full console. A change
     to any view's contents marks it stale (the observer stands below, where
     the views are seated); the box's own results are not a change. */
  let findCache = null;
  let findDirty = true;
  function findIndex() {
    if (findCache && !findDirty) return findCache;
    const out = [];
    const seen = new Set();
    const add = (name, target, view) => {
      const n = words(name);
      if (!n || seen.has(target)) return;
      seen.add(target);
      out.push({ name: n, target, view });
    };
    for (const [id, node] of [["overview", overview.part], ...views]) {
      for (const lab of node.querySelectorAll("label[for]")) {
        const control = document.getElementById(lab.getAttribute("for"));
        if (control) add(lab.textContent, control, id);
      }
      for (const sum of node.querySelectorAll("summary")) {
        const title = sum.closest(".staff-form")?.querySelector("h3")?.textContent || "";
        add(`${words(title)} — ${words(sum.textContent)}`, sum, id);
      }
      for (const h of node.querySelectorAll("h2, h3")) add(h.textContent, h, id);
    }
    findCache = out;
    findDirty = false;
    return out;
  }
  function findJump(hit) {
    for (const n of document.querySelectorAll(".staff-found")) n.classList.remove("staff-found");
    show(hit.view, false);
    for (let n = hit.target; n; n = n.parentElement) if (n.tagName === "DETAILS") n.open = true;
    findResults.replaceChildren();
    findInput.value = "";
    hit.target.scrollIntoView({ block: "center" });
    hit.target.classList.add("staff-found");
    setTimeout(() => hit.target.classList.remove("staff-found"), 3000);
    if (!/^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY)$/.test(hit.target.tagName)) hit.target.tabIndex = -1;
    hit.target.focus?.({ preventScroll: true });
    say(hit.name);
  }
  findInput.addEventListener("input", () => {
    const q = words(findInput.value).toLowerCase();
    if (q.length < 2) { findResults.replaceChildren(); return; }
    const hits = findIndex().filter((h) => h.name.toLowerCase().includes(q)).slice(0, 8);
    const titles = viewTitles();
    findResults.replaceChildren(...(hits.length
      ? hits.map((h) => {
          const b = el("button", { type: "button", className: "btn btn--quiet" }, el("span", { textContent: h.name }), " ", el("span", { className: "staff-find-view", textContent: titles[h.view] || "" }));
          b.addEventListener("click", () => findJump(h));
          return b;
        })
      : [el("p", { textContent: t("staff.find.none") })]));
  });
  overview = overviewSection(me, (id) => show(id, true), views.map(([id, , titleKey]) => [id, titleKey]), !views.length, views.length ? findBox : null);
  const all = [["overview", overview.part], ...views.map(([id, node]) => [id, node])];
  const links = {};
  /* The workspace sidebar: the views this account may use (the `views` list above, built by the
     same permission gates as before — the sidebar only orders and groups them), standing in a
     fixed column beside the open view. Groups with no view this account may use are not drawn.
     On a narrow screen the groups sit behind a labelled menu button; the button is hidden and
     the groups always shown at sidebar widths (the stylesheet carries that half). */
  const GROUPS = [
    ["staff.nav.group.overview", ["overview"]],
    ["staff.nav.group.website", ["pages", "words", "ribbons", "versions"]],
    ["staff.nav.group.programs", ["events", "rooms", "forms", "programs"]],
    ["staff.nav.group.admin", ["settings", "rights", "callers"]],
  ];
  const titleOf = (id) => id === "overview" ? t("staff.nav.overview") : t(views.find(([v]) => v === id)[2]);
  const groupNodes = GROUPS.map(([groupKey, ids]) => {
    const present = ids.filter((id) => id === "overview" || views.some(([v]) => v === id));
    if (!present.length) return null;
    const list = el("ul", { className: "staff-side-list" }, ...present.map((id) => {
      const a = el("a", { className: "staff-side-item", href: `#${id}`, textContent: titleOf(id) });
      a.addEventListener("click", (e) => { e.preventDefault(); show(id, true); });
      links[id] = a;
      return el("li", {}, a);
    }));
    return el("div", { className: "staff-side-group" },
      el("h3", { className: "staff-side-heading", textContent: t(groupKey) }), list);
  }).filter(Boolean);
  const sideGroups = el("div", { className: "staff-side-groups", id: "staff-side-groups" }, ...groupNodes);
  const menuBtn = el("button", { type: "button", className: "btn btn--quiet staff-side-toggle",
    ariaLabel: t("staff.nav.menu"), ariaExpanded: "true", ariaControls: "staff-side-groups" },
    el("span", { textContent: t("staff.nav.menu") }));
  menuBtn.addEventListener("click", () => {
    const open = sideGroups.hidden;
    sideGroups.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
  });
  if (window.matchMedia?.("(max-width: 860px)").matches) {
    sideGroups.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  }
  const onward = shellApi.back !== "/staff/" && el("p", { className: "staff-side-return" },
    el("a", { className: "btn", href: shellApi.back, textContent: t("staff.returnTo") }));
  const nav = el("nav", { className: "staff-nav staff-sidebar", ariaLabel: t("staff.nav.label") },
    menuBtn, sideGroups, ...(onward ? [onward] : []));
  function show(id, focus = false) {
    const current = id === "overview" || views.some(([v]) => v === id) ? id : "overview";
    for (const [v, node] of all) node.hidden = v !== current;
    for (const [v, a] of Object.entries(links)) { if (v === current) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
    history.replaceState(null, "", `#${current}`);
    if (focus) { const h = all.find(([v]) => v === current)[1].querySelector("h2"); if (h) { h.tabIndex = -1; h.focus(); } }
  }
  const main = el("div", { className: "staff-main" }, ...all.map(([, node]) => node));
  /* Any change inside the views — a part loading, a list drawn again — marks
     the find index stale; the box's own results changing is not a change. */
  new MutationObserver((muts) => {
    if (muts.some((m) => !m.target.closest?.(".staff-find"))) findDirty = true;
  }).observe(main, { childList: true, subtree: true });
  const workspace = el("div", { className: "staff-workspace" }, nav, main);
  app.replaceChildren(whoBar(me), workspace);
  show(location.hash.slice(1));
  app.hidden = false;
  say(me.name ? t("staff.signedInAs", { name: me.name }) : t("staff.signedIn"));
}
