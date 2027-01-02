/* Native forms, enhanced. Without this file a form still works: it posts to the intake API,
 * which answers with the corrected form or the confirmation. With it:
 *   - branches open and close as answers change (the server drops hidden answers regardless);
 *   - answers are checked with the server's own rules before sending;
 *   - each form carries one idempotency key, so pressing Send twice, or again after a network
 *     failure, can never create a second submission;
 *   - the applications and the other long forms keep a draft of their text answers on this
 *     device alone, so a reload loses nothing typed; a successful send clears it, and Clear
 *     saved answers in the foot bar removes it and empties the form;
 *   - a form closed while the tab was open says so before anyone types more, and again if they
 *     press Send — the server refuses either way;
 *   - a form whose questions changed while the tab was open says so, and at Send the server's
 *     reply, the form as it now stands with the answers that still fit, takes this one's place;
 *   - a file question sends its PDF on its own as soon as it is chosen, and the form sends only
 *     the id the server gave it (netlify/lib/files.mjs). A Send pressed while an upload is in
 *     progress is remembered and continues on its own when the upload settles successfully.
 * A preview (data-preview, prototype builds only) checks answers the same way and sends nothing.
 * Analytics: this file announces "form_start" and "form_submit_success" as DOM events with the
 * form key only. It never reads answers into them.
 */

import { visibility, validateAnswers, readRaw, errorText, allQuestions, answerWords, OTHER, QUESTION_TYPES } from "./forms.mjs";
import { t } from "./text.js";
import { deadline } from "./fetch-timeout.js";
import { createIdlePoll } from "./idle-poll.js";

const announce = (name, detail) => document.dispatchEvent(new CustomEvent("bss:analytics", { detail: { name, ...detail } }));
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

function rawFrom(form, def) {
  return readRaw(def, new FormData(form));
}

function jsonBody(form) {
  const fd = new FormData(form);
  const out = {};
  for (const k of new Set(fd.keys())) {
    const all = fd.getAll(k);
    out[k] = all.length > 1 ? all : all[0];
  }
  return out;
}

function applyVisibility(form, def) {
  const vis = visibility(def, validateAnswers(def, rawFrom(form, def)).answers);
  /* An error belongs to a question the visitor can see: one that this pass hides
     loses the error drawn for it, summary entry included (Q-1405). */
  for (const { q } of allQuestions(def)) if (!vis.questions.has(q.id)) clearFieldError(form, def, q.id);
  for (const sec of form.querySelectorAll("[data-section]")) {
    const show = vis.sections.has(sec.dataset.section);
    sec.hidden = !show;
  }
  for (const f of form.querySelectorAll(".field[data-show-if]")) f.hidden = !vis.questions.has(f.dataset.q);
  for (const p of form.querySelectorAll("[data-only-if]")) p.hidden = true;
  form._stepper?.refresh();
  for (const box of form.querySelectorAll(".choices")) {
    const otherRadio = box.querySelector("[data-other]");
    const otherText = box.querySelector(".other-text");
    if (otherRadio && otherText) otherText.hidden = !otherRadio.checked;
  }
}

/* A question's own help stays named by its control whether or not an error is showing. */
const helpOf = (control) => control.closest(".field")?.querySelector(":scope > .field-help");

function describe(control, errorId) {
  const ids = [helpOf(control)?.id, errorId].filter(Boolean).join(" ");
  if (ids) control.setAttribute("aria-describedby", ids);
  else control.removeAttribute("aria-describedby");
}

/* An answer shows the room left once a tenth of it remains, so words the box cuts off at its
   limit (a long paste, say) are not lost unseen. This covers long answers, short answers and
   the links box alike. A screen reader hears it when it first shows and
   again at none left, not at every key, as in SPILL's home.js. Without this file the box still
   stops at its limit and the server refuses anything longer. */
function counters(form) {
  for (const box of form.querySelectorAll("textarea[maxlength], input[maxlength]:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='file'])")) {
    const left = Object.assign(document.createElement("p"), { className: "field-left", hidden: true });
    const say = Object.assign(document.createElement("p"), { className: "sr-only" });
    say.setAttribute("role", "status");
    box.after(left, say);
    let was = "room";
    const update = () => {
      const n = Math.max(0, box.maxLength - box.value.length);
      const now = n === 0 ? "none" : n <= box.maxLength / 10 ? "near" : "room";
      left.hidden = now === "room";
      left.textContent = t("form.left", { n: n.toLocaleString() });
      if (now !== was && now !== "room") say.textContent = left.textContent;
      was = now;
    };
    box.addEventListener("input", update);
    box.addEventListener("blur", () => { say.textContent = ""; });
    update();
    say.textContent = "";
  }
}

function clearErrors(form) {
  form._shownErrors = {};
  for (const f of form.querySelectorAll(".field.has-error")) f.classList.remove("has-error");
  for (const p of form.querySelectorAll(".field-error")) p.remove();
  for (const c of form.querySelectorAll("[aria-invalid]")) { c.removeAttribute("aria-invalid"); describe(c, null); }
  const sum = form.querySelector("[data-error-summary]");
  sum.hidden = true;
  sum.removeAttribute("role");
}

/* One field's error, drawn the way showErrors draws it, without touching any other field. */
function renderFieldError(form, def, q, code) {
  const field = form.querySelector(`.field[data-q="${q.id}"]`);
  if (!field) return;
  field.querySelector(":scope > .field-error")?.remove();
  field.classList.add("has-error");
  const p = Object.assign(document.createElement("p"), { className: "field-error", id: `e-${q.id}`, textContent: errorText(code, q, t) });
  const above = field.querySelector(":scope > .field-help") || field.querySelector(":scope > legend, :scope > label[for], :scope > .q-label");
  if (above) above.after(p); else field.prepend(p);
  const control = field.querySelector(`#f-${q.id}`) || field.querySelector("input, select, textarea");
  if (control) { control.setAttribute("aria-invalid", "true"); describe(control, p.id); }
}

function removeFieldError(form, qid) {
  const field = form.querySelector(`.field[data-q="${qid}"]`);
  if (!field) return;
  field.classList.remove("has-error");
  field.querySelector(":scope > .field-error")?.remove();
  for (const c of field.querySelectorAll("[aria-invalid]")) { c.removeAttribute("aria-invalid"); describe(c, null); }
}

/* The summary box follows the errors currently shown, however they got there. */
function syncSummary(form, def) {
  const shown = form._shownErrors || {};
  const qs = allQuestions(def).filter(({ q }) => shown[q.id]).map(({ q }) => q);
  const sum = form.querySelector("[data-error-summary]");
  if (!qs.length) { sum.hidden = true; sum.removeAttribute("role"); return; }
  sum.querySelector("p").textContent = qs.length === 1 ? t("form.errors.one") : t("form.errors.many", { n: qs.length });
  sum.querySelector("[data-error-list]").replaceChildren(...qs.map((q) => {
    const li = document.createElement("li");
    const a = Object.assign(document.createElement("a"), { href: `#f-${q.id}`, textContent: errorText(shown[q.id], q, t) });
    /* In a stepped form the sections the step is not on are hidden, so the
       fragment alone lands nowhere: choosing the link first brings the
       question's own step forward, then the fragment lands on it (P18-49). */
    a.addEventListener("click", () => { form._stepper?.reveal({ [q.id]: shown[q.id] }); });
    li.append(a);
    return li;
  }));
  sum.hidden = false;
  sum.setAttribute("role", "alert");
}

function setFieldError(form, def, qid, code) {
  form._shownErrors = { ...(form._shownErrors || {}), [qid]: code };
  const q = allQuestions(def).find(({ q }) => q.id === qid)?.q;
  if (q) renderFieldError(form, def, q, code);
  syncSummary(form, def);
}

function clearFieldError(form, def, qid) {
  if (!form._shownErrors || !(qid in form._shownErrors)) return;
  const next = { ...form._shownErrors };
  delete next[qid];
  form._shownErrors = next;
  removeFieldError(form, qid);
  syncSummary(form, def);
}

function showErrors(form, def, errors) {
  clearErrors(form);
  form._shownErrors = { ...errors };
  const qs = allQuestions(def).filter(({ q }) => errors[q.id]).map(({ q }) => q);
  for (const q of qs) renderFieldError(form, def, q, errors[q.id]);
  syncSummary(form, def);
  const sum = form.querySelector("[data-error-summary]");
  form._stepper?.reveal(errors);
  sum.focus();
}

/* A long form walked a section at a time (steppedForm in src/shared/forms.mjs; the steps, the
   review and the Back and Continue buttons are rendered by src/render/form.mjs, hidden until
   this runs). Stepping only ever shows and hides: which sections are live is applyVisibility's,
   by the hidden attribute, and the step being read is a class, so nothing here changes what is
   asked, what is checked, or what is sent. Send shows only on the last step and checks the
   whole form; Continue checks only the step being read. The last step lists
   every answer the form will send, each with its way back to its question. */
const REVIEW = "__review";
function makeStepper(form, def) {
  const nav = form.querySelector("[data-step-nav]");
  const reviewBox = form.querySelector("[data-review]");
  const back = form.querySelector("[data-step-back]");
  const next = form.querySelector("[data-step-next]");
  const submit = form.querySelector("[data-submit]");
  if (!nav || !reviewBox || !back || !next || !submit) return null;
  const nowCount = nav.querySelector("[data-step-now-count]");
  const nowName = nav.querySelector("[data-step-now-name]");
  const progress = nav.querySelector("[data-step-progress]");
  if (!nowCount || !nowName || !progress) return null;
  const names = new Map([...nav.querySelectorAll("[data-step-item]")].map((li) => [li.dataset.stepItem, li.querySelector(".step-name")?.textContent || ""]));
  const sections = [...form.querySelectorAll("[data-section]")].map((el) => ({ id: el.dataset.section, el }));
  /* A step whose only required answer is one tick, or one choice, moves on when that
     answer is given, so the step shows no Continue button. */
  const lone = new Map();
  for (const s of sections) {
    const qs = allQuestions(def).filter(({ section }) => section.id === s.id).map(({ q }) => q);
    if (qs.length === 1 && (qs[0].type === "confirm" || qs[0].type === "agree")) lone.set(s.id, qs[0].id);
    else { const req = qs.filter((q) => q.required); if (req.length === 1 && req[0].type === "choice") lone.set(s.id, req[0].id); }
  }
  const loneAnswered = () => !validateAnswers(def, rawFrom(form, def)).errors[lone.get(current)];
  const eyebrow = (parent, before) => {
    const eb = Object.assign(document.createElement("span"), { className: "step-eyebrow" });
    parent.insertBefore(eb, before);
    return eb;
  };
  for (const s of sections) {
    const legend = s.el.querySelector(":scope > legend");
    s.eyebrow = legend ? eyebrow(legend, legend.firstChild) : eyebrow(s.el, s.el.querySelector(headTag(form)));
  }
  const reviewEyebrow = eyebrow(reviewBox, reviewBox.querySelector(headTag(form)));
  let current = form.querySelector(".field.has-error")?.closest("[data-section]")?.dataset.section || null;

  const steps = () => [...sections.filter((s) => !s.el.hidden).map((s) => s.id), REVIEW];
  function show(id, { focus = false } = {}) {
    current = id;
    const ids = steps();
    const at = ids.indexOf(id);
    /* The label and the bar count the same steps (Q-1405): the steps standing —
       the visible sections and the review — not every section the form carries,
       hidden ones included. */
    const total = ids.length;
    for (const s of sections) {
      s.el.classList.toggle("is-current", s.id === id);
      const i = ids.indexOf(s.id);
      if (i >= 0) s.eyebrow.textContent = t("form.step.of", { n: i + 1, m: total });
    }
    reviewBox.hidden = id !== REVIEW;
    reviewEyebrow.textContent = t("form.step.of", { n: ids.length, m: total });
    if (id === REVIEW) buildReview();
    /* A step is finished when Continue's own test finds nothing wanting in it, and the chips
       wear that: a finished step's chip fills with the tint, the step being read wears the
       full colour, and a step not yet finished is drawn as a plain marker, not a control.
       Every chip still jumps — Send, on the last step, checks the whole form. */
    const { errors } = validateAnswers(def, rawFrom(form, def));
    const open = new Set(allQuestions(def).filter(({ q }) => errors[q.id]).map(({ section }) => section.id));
    for (const li of nav.querySelectorAll("[data-step-item]")) {
      const mine = li.dataset.stepItem;
      li.hidden = !ids.includes(mine);
      const link = li.querySelector("[data-step-link]");
      const done = mine === REVIEW ? open.size === 0 : !open.has(mine);
      link.classList.toggle("is-done", done && mine !== id);
      link.classList.toggle("is-todo", !done && mine !== id);
      if (mine === id) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    }
    nowCount.textContent = t("form.step.of", { n: at + 1, m: total });
    nowName.textContent = names.get(id) || "";
    progress.style.transform = `scaleX(${((at + 1) / ids.length).toFixed(4)})`;
    back.hidden = at <= 0;
    next.hidden = id === REVIEW;
    submit.hidden = id !== REVIEW;
    submit.className = "btn";
    if (focus) {
      const h = id === REVIEW ? reviewBox.querySelector(headTag(form)) : sections.find((s) => s.id === id)?.el.querySelector(headTag(form));
      if (h) { h.tabIndex = -1; h.focus(); }
    }
  }
  function buildReview() {
    const { answers } = validateAnswers(def, rawFrom(form, def));
    const vis = visibility(def, answers);
    const list = reviewBox.querySelector("[data-review-list]");
    list.replaceChildren();
    for (const { section, q } of allQuestions(def)) {
      if (!vis.questions.has(q.id)) continue;
      const item = Object.assign(document.createElement("div"), { className: "review-item" });
      const text = Object.assign(document.createElement("div"), { className: "review-text" });
      const aEl = Object.assign(document.createElement("p"), { className: "review-a" });
      let words;
      if (q.type === "file") words = form.querySelector(`[data-upload="${q.id}"]`)?.dataset.fileName || "";
      else if (q.type === "confirm") words = answers[q.id] ? q.confirmText || t("form.review.yes") : "";
      else if (q.type === "agree") words = answers[q.id] ? q.label : "";
      else {
        const w = answerWords(q, answers[q.id]);
        words = Array.isArray(w) ? w.join(q.type === "rank" || q.type === "links" ? "\n" : ", ") : w;
        const other = answers[`${q.id}${OTHER}`];
        if (other) words = words ? `${words}: ${other}` : other;
      }
      if (!words) { aEl.textContent = t("form.review.blank"); aEl.classList.add("is-blank"); }
      else aEl.textContent = words;
      text.append(Object.assign(document.createElement("p"), { className: "review-q", textContent: q.label }), aEl);
      const change = Object.assign(document.createElement("button"), { type: "button", className: "btn btn--quiet review-change", textContent: t("form.review.change") });
      change.setAttribute("aria-label", t("form.review.changeFor", { label: q.label }));
      change.addEventListener("click", () => { show(section.id); form.querySelector(`#f-${q.id}`)?.focus(); });
      item.append(text, change);
      list.append(item);
    }
  }
  const stepper = {
    refresh() {
      const ids = steps();
      if (current !== REVIEW && !ids.includes(current)) current = ids[0];
      show(current);
    },
    reveal(errors) {
      const first = allQuestions(def).find(({ q }) => errors[q.id]);
      if (first && first.section.id !== current) show(first.section.id);
    },
  };
  nav.addEventListener("click", (e) => {
    const link = e.target.closest("[data-step-link]");
    if (link) show(link.dataset.stepLink, { focus: true });
  });
  back.addEventListener("click", () => { const ids = steps(); show(ids[Math.max(0, ids.indexOf(current) - 1)], { focus: true }); });
  const goNext = () => {
    const check = validateAnswers(def, rawFrom(form, def));
    const mine = {};
    for (const { section, q } of allQuestions(def)) if (section.id === current && check.errors[q.id]) mine[q.id] = check.errors[q.id];
    if (Object.keys(mine).length) { showErrors(form, def, mine); return; }
    clearErrors(form);
    const ids = steps();
    show(ids[Math.min(ids.length - 1, ids.indexOf(current) + 1)], { focus: true });
  };
  next.addEventListener("click", goNext);
  form.addEventListener("change", (e) => {
    if (!lone.has(current)) return;
    if (e.target.closest(`.field[data-q="${lone.get(current)}"]`)) setTimeout(goNext, 0);
  });
  form.classList.add("is-stepped");
  nav.hidden = false;
  form._stepper = stepper;
  stepper.refresh();
  return stepper;
}

/* The heading a panel this script builds takes: a form rendered inside a page, under that
   page's own h1, carries data-level="2" and its panels head at h3, as its server-rendered
   headings do (src/render/form.mjs). */
const headTag = (form) => (form.dataset.level === "2" ? "h3" : "h2");

function notice(form, title, ...lines) {
  const n = form.querySelector("[data-form-notice]");
  n.replaceChildren(Object.assign(document.createElement(headTag(form)), { textContent: title }), ...lines.filter(Boolean).map((l) => Object.assign(document.createElement("p"), { textContent: l })));
  n.hidden = false;
}

function done(form, def, ref, submitted = null) {
  /* The person's own answers, as the review step showed them, are captured before the form
     goes: the confirmation is the only copy of the reference and of what was sent, so the
     panel carries both, with an action that prints or saves them. No email is sent.
     The answers are the snapshot the Send submitted (Q-1404): the fields are
     locked while a send is in flight (Q-3264), and the snapshot keeps the
     confirmation to what was sent even so. */
  const answers = submitted?.answers || validateAnswers(def, rawFrom(form, def)).answers;
  const vis = visibility(def, answers);
  const sent = [];
  for (const { q } of allQuestions(def)) {
    if (!vis.questions.has(q.id)) continue;
    let words;
    if (q.type === "file") words = (submitted?.fileWords?.[q.id] ?? form.querySelector(`[data-upload="${q.id}"] [data-upload-status]`)?.textContent.trim()) || "";
    else if (q.type === "confirm" || q.type === "agree") words = answers[q.id] ? t("form.review.yes") : "";
    else {
      const w = answerWords(q, answers[q.id]);
      words = Array.isArray(w) ? w.join(q.type === "rank" || q.type === "links" ? "\n" : ", ") : w;
      const other = answers[`${q.id}${OTHER}`];
      if (other) words = words ? `${words}: ${other}` : other;
    }
    sent.push({ label: q.label, words });
  }
  const panel = document.createElement("div");
  panel.className = "done-panel";
  panel.dataset.formDone = "";
  const h = Object.assign(document.createElement(headTag(form)), { textContent: def.confirmation?.title || t("form.done.title"), tabIndex: -1 });
  const p = document.createElement("p");
  const [before, after = ""] = t("form.done.ref").split("{{ref}}");
  p.append(before, Object.assign(document.createElement("span"), { className: "ref", textContent: ref }), after);
  panel.append(h, p, ...(def.confirmation?.body || []).map((t) => Object.assign(document.createElement("p"), { textContent: t })));
  if (sent.length) {
    const box = document.createElement("div");
    box.className = "done-answers";
    box.append(Object.assign(document.createElement(headTag(form)), { textContent: t("form.done.yourAnswers") }));
    for (const item of sent) {
      const wrap = Object.assign(document.createElement("div"), { className: "review-item" });
      const text = Object.assign(document.createElement("div"), { className: "review-text" });
      const aEl = Object.assign(document.createElement("p"), { className: "review-a", textContent: item.words || t("form.review.blank") });
      if (!item.words) aEl.classList.add("is-blank");
      text.append(Object.assign(document.createElement("p"), { className: "review-q", textContent: item.label }), aEl);
      wrap.append(text);
      box.append(wrap);
    }
    panel.append(box);
  }
  const save = Object.assign(document.createElement("button"), { type: "button", className: "btn btn--quiet", textContent: t("form.done.saveCopy") });
  save.addEventListener("click", () => window.print());
  panel.append(save);
  form.replaceWith(panel);
  h.focus();
}

/* An id that passes the form rules, for a preview's file that never leaves the browser. */
function previewFileId() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_");
}

const isPdf = (file) => file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));

/* One file question: the chosen PDF goes up at once, on its own, and its id goes into the hidden
   input the form sends. Choosing again replaces it at once: the older upload is stopped, its reply
   is ignored, and Send stops waiting for it (ops/interact.mjs shows each case in a browser). */
function uploader(form, key, box, { preview, uploads, onClosed, onSettled, onError, onOk }) {
  const input = box.querySelector("[data-file]");
  const id = box.querySelector("[data-file-id]");
  const status = box.querySelector("[data-upload-status]");
  const bar = box.querySelector("[data-upload-bar]");
  const q = box.dataset.upload;
  const maxMb = QUESTION_TYPES.file.maxBytes / (1024 * 1024);
  let turn = 0;
  let going = null; // the upload in progress for this question, so a new choice can stop it
  const say = (text) => { status.textContent = text; };
  const hideBar = () => { if (bar) { bar.hidden = true; bar.value = 0; } };
  let ok = false;
  const fail = (text, code) => { ok = false; id.value = ""; input.value = ""; hideBar(); say(text); if (code) onError(code); };
  input.addEventListener("change", async () => {
    const mine = ++turn;
    // A new choice ends the old one at once: whatever it was, nothing of it is going up any more.
    if (going) going.abort();
    going = null;
    uploads.delete(q);
    onSettled();
    const file = input.files && input.files[0];
    onOk();
    id.value = "";
    /* The name goes with the id: the review step reads the name from the
       dataset, and a replaced or failed selection must not leave the
       previous file's name standing for a file that will not be sent. */
    delete box.dataset.fileName;
    /* A cleared selection settles as not-sent (Q-1404): a Send queued behind the
       upload this selection started is cancelled, not left armed for the next
       upload of any question to fire. */
    if (!file) { say(""); onSettled(false); return; }
    if (!isPdf(file)) { fail(t("form.upload.notPdf"), "upload-not-pdf"); onSettled(false); return; }
    if (file.size > QUESTION_TYPES.file.maxBytes) { fail(t("form.upload.tooBig", { max: maxMb }), "upload-too-big"); onSettled(false); return; }
    if (preview) { id.value = previewFileId(); box.dataset.fileName = file.name; say(t("form.preview.file", { name: file.name })); onOk(); return; }
    say(t("form.upload.uploading", { name: file.name }));
    hideBar();
    uploads.add(q);
    /* The upload goes by XMLHttpRequest, not fetch: fetch reports no upload
       progress, and PUB-L9 shows the real progress the browser measures. The
       progress events carry how much has gone only while the request is in
       flight; the bar is capped below 100 while they arrive, because all of
       the file having gone is not the server having accepted it — 100 and the
       done line come only with the server's answer, below. When the browser
       cannot measure the progress the existing text status stands alone. */
    const xhr = new XMLHttpRequest();
    const stop = going = xhr;
    /* The upload carries a deadline like the send does (fetch-timeout.js), through
       the reading of the answer as well as its arrival: a stalled upload otherwise
       stays in `uploads` for ever and every Send only sets pendingSend behind it
       (P18-3). The deadline's signal aborts this request, and a new choice still
       stops the old upload at once, through `stop`. */
    const limit = deadline(20000);
    const onLimit = () => xhr.abort();
    if (limit.signal.aborted) onLimit();
    else limit.signal.addEventListener("abort", onLimit, { once: true });
    try {
      const { statusCode, body } = await new Promise((resolve, reject) => {
        xhr.upload.addEventListener("progress", (e) => {
          if (mine !== turn) return;
          if (e.lengthComputable && e.total > 0) {
            const pct = Math.min(99, Math.floor((e.loaded / e.total) * 100));
            if (bar) { bar.hidden = false; bar.value = pct; }
            say(t("form.upload.progress", { name: file.name, percent: pct }));
          } else say(t("form.upload.uploading", { name: file.name }));
        });
        xhr.addEventListener("load", () => {
          let parsed = {};
          try { parsed = JSON.parse(xhr.responseText || "{}"); } catch { parsed = {}; }
          resolve({ statusCode: xhr.status, body: parsed && typeof parsed === "object" ? parsed : {} });
        });
        xhr.addEventListener("error", () => reject(new Error("upload failed")));
        xhr.addEventListener("abort", () => reject(new Error("upload aborted")));
        xhr.open("POST", `/api/forms/${key}/files?q=${encodeURIComponent(q)}`);
        xhr.setRequestHeader("content-type", "application/pdf");
        xhr.setRequestHeader("accept", "application/json");
        xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
        xhr.send(file);
      });
      if (mine !== turn) return;
      if (statusCode >= 200 && statusCode < 300 && body.ok && body.fileId) { ok = true; id.value = body.fileId; box.dataset.fileName = file.name; if (bar) { bar.hidden = false; bar.value = 100; } say(t("form.upload.done", { name: file.name })); onOk(); return; }
      if (body.error === "form.closed") { fail(""); onClosed(body.closedMessage || ""); return; }
      if (body.error === "file.notPdf") fail(t("form.upload.notPdf"), "upload-not-pdf");
      else if (body.error === "file.tooBig") fail(t("form.upload.tooBig", { max: maxMb }), "upload-too-big");
      else if (body.error === "rate.limited") fail(t("form.status.rateLimited"), "upload-rate");
      else fail(t("form.upload.failed"), "upload-failed");
    } catch {
      if (mine === turn) fail(t("form.upload.failed"), "upload-failed");
    } finally {
      limit.clear();
      if (mine === turn) { going = null; uploads.delete(q); onSettled(ok); }
    }
  });
}

/* The questions changed while the tab was open, and Send's reply carries the form as it now stands
   (netlify/lib/router.mjs formSubmit): the answers that still fit, any new questions, each problem
   marked, and anything typed for a question that is gone listed under the notice, not sent. It
   takes this form's place and is enhanced the same way, keeping this form's key, so the next Send
   is still the same submission. An uploaded file that still has its question stays, and says so.
   The markup is the server's render of the text table (src/render/form.mjs), so it adds no word. */
/* Seed the shown-error record from the errors the markup already shows, so
   recheckField revisits those questions and their errors can clear as answers
   are fixed. swapForm's replacement and a form's first enhancement share it. */
function seedShownErrors(next) {
  next._shownErrors = {};
  for (const f of next.querySelectorAll(".field.has-error")) { if (f.dataset.q) next._shownErrors[f.dataset.q] = f.querySelector(".field-error")?.textContent || ""; }
}

function swapForm(form, markup) {
  const doc = new DOMParser().parseFromString(markup, "text/html");
  const next = doc.querySelector(`form[data-form="${form.dataset.form}"]`);
  const island = next?.querySelector(`#form-def-${form.dataset.form}`);
  if (!island) return false;
  for (const box of next.querySelectorAll("[data-upload]")) {
    const was = form.querySelector(`[data-upload="${box.dataset.upload}"]`);
    const kept = box.querySelector("[data-file-id]").value;
    if (was && kept && was.querySelector("[data-file-id]").value === kept) { box.querySelector("[data-upload-status]").textContent = was.querySelector("[data-upload-status]").textContent; const oldBar = was.querySelector("[data-upload-bar]"); const newBar = box.querySelector("[data-upload-bar]"); if (oldBar && newBar) { newBar.hidden = oldBar.hidden; newBar.value = oldBar.value; } if (was.dataset.fileName) box.dataset.fileName = was.dataset.fileName; }
  }
  form.replaceWith(next);
  seedShownErrors(next);
  enhance(next, { started: true });
  next.querySelector("[data-error-summary]:not([hidden])")?.focus();
  return true;
}

/* ------------------------------------------------------------------ the on-device draft */

/* The long forms (draftForm in src/shared/forms.mjs) keep their text answers on this device,
   so a reload, a crash or a wrong turn costs nothing typed. The draft is written and read only
   here — nothing in it is sent anywhere — and a successful send clears it. Three kinds of answer
   are never part of it: a file (its id names an upload held for the sending in progress, not
   for a later visit; the draft's note says a file is attached again), a confirmation or an
   agreement (affirmed again on the visit that sends), and a confidential question's answer
   (named in the definition's noDraft list; it is kept out of the device entirely). A draft saved under an older version of
   the questions is dropped, not poured into questions that have changed. Storage that refuses
   — a private window, a full disk — means no draft is kept, and the form says so; the form
   works as it always has. A save or a clearing counts only when the store reads back that
   way (Q-3263). */
const NO_DRAFT = new Set(["file", "confirm", "agree"]);

/* A draft is kept for seven days from its first save. The first-save time is
   written once and carried unchanged by later saves, so editing a draft never
   extends its life; a draft older than the limit is dropped on the visit that
   finds it, never restored. A record whose first-save time cannot be read is
   treated as past the limit: its age cannot be shown to be within it. */
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const draftExpired = (savedAt) => {
  const t = Date.parse(savedAt || "");
  return !Number.isFinite(t) || Date.now() - t > DRAFT_TTL_MS;
};

function draftStore(key) {
  const name = `bss-form-draft:${key}`;
  const read = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(name) || "null");
      return saved && typeof saved === "object" && saved.answers && typeof saved.answers === "object" ? saved : null;
    } catch { return null; }
  };
  return {
    read,
    /* A write counts only when the record reads back exactly as written:
       storage that refuses (a private window, a full disk) is not a save,
       and the form must not say it is. */
    write(record) {
      try {
        const text = JSON.stringify(record);
        localStorage.setItem(name, text);
        return localStorage.getItem(name) === text;
      } catch { return false; }
    },
    /* A removal counts only when the record is gone afterwards; a store
       that keeps it leaves the answers on the device, and the form must
       not say they were cleared. */
    drop() {
      try { localStorage.removeItem(name); } catch { /* the read-back decides */ }
      return read() === null;
    },
  };
}

/* The control names a question's answers travel under: its own, a ranking's one select per
   option, and the Other box where the question has one. */
const draftNames = (q) => (q.type === "rank" ? (q.options || []).map((o) => `${q.id}.${o.id}`) : [q.id]);

/* Builds the draft's row in the form's foot bar — the note and Clear saved answers, shown only
   while a draft is held — and returns its save, restore and drop. */
function formDraft(form, def) {
  const store = draftStore(def.key);
  const status = form.querySelector("[data-form-status]");
  const row = Object.assign(document.createElement("p"), { className: "form-draft", hidden: true });
  row.dataset.formDraft = "";
  const clear = Object.assign(document.createElement("button"), { type: "button", className: "btn btn--quiet", textContent: t("form.draft.clear") });
  row.append(Object.assign(document.createElement("span"), { textContent: t("form.draft.note") }), clear);
  form.querySelector(".form-actions")?.before(row);
  let held = false;
  let savedAt = null;
  let saveWarned = false;
  /* The draft instance this tab holds: a token written with the record, so a
     lifecycle drop (a successful send, a version mismatch) removes only the
     draft this tab itself restored or wrote — never a newer draft another
     tab saved in the same shared slot meanwhile. Every save writes under a
     freshly minted token and adopts it only once the write is held: two
     tabs that restored the same draft diverge at their first saves, so one
     tab's drop can never match the record the other tab has since saved. */
  let instance = null;
  const show = () => { row.hidden = !held; };

  const controls = (name) => {
    const found = form.elements.namedItem(name);
    return found ? (found instanceof RadioNodeList ? [...found] : [found]) : [];
  };
  const put = (name, value) => {
    for (const el of controls(name)) {
      if (el.type === "radio") el.checked = el.value === value;
      else if (el.type === "checkbox") el.checked = (Array.isArray(value) ? value : [value]).includes(el.value);
      else el.value = Array.isArray(value) ? value[0] ?? "" : value ?? "";
    }
  };
  const wipe = (name) => {
    for (const el of controls(name)) {
      if (el.type === "radio" || el.type === "checkbox") el.checked = false;
      else {
        el.value = "";
        // A wiped long answer's counter reads the box again, as it does at a keystroke.
        if (el.tagName === "TEXTAREA") el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
  };
  /* The definition names the controls a draft must never hold (def.noDraft,
     computed where the definition is published); those answers are neither
     saved, restored nor wiped from the store — they are simply never in it. */
  const noDraft = new Set(def.noDraft || []);
  const eachName = (fn) => {
    for (const { q } of allQuestions(def)) {
      if (NO_DRAFT.has(q.type)) continue;
      for (const name of draftNames(q)) if (!noDraft.has(name)) fn(name);
      if (q.allowOther && !noDraft.has(`${q.id}${OTHER}`)) fn(`${q.id}${OTHER}`);
    }
  };

  const save = () => {
    const fd = new FormData(form);
    const answers = {};
    eachName((name) => {
      const all = fd.getAll(name).filter((v) => v !== "");
      if (all.length) answers[name] = all.length > 1 ? all : all[0];
    });
    if (Object.keys(answers).length) {
      /* The first-save time rides along unchanged while the draft is within
         its seven days; a stored record already past the limit starts a new
         draft with a new first-save time instead of inheriting a dead one. */
      if (!savedAt) {
        const prev = store.read();
        savedAt = prev && !draftExpired(prev.savedAt) ? prev.savedAt : new Date().toISOString();
      }
      const fresh = newKey();
      held = store.write({ version: def.version, savedAt, answers, instance: fresh });
      if (held) instance = fresh;
      if (!held && !saveWarned) {
        saveWarned = true;
        if (status) { status.textContent = t("form.draft.saveFailed"); status.classList.add("is-error"); }
      }
      if (held && saveWarned) {
        saveWarned = false;
        if (status && status.textContent === t("form.draft.saveFailed")) { status.textContent = ""; status.classList.remove("is-error"); }
      }
    } else held = !store.drop();
    show();
  };
  const restore = () => {
    const saved = store.read();
    if (!saved) return;
    /* A record carrying another tab's instance is that tab's draft: a version
       mismatch against this tab's older questions leaves it in place for its
       own tab, whose clear control can still reach it. An unowned record
       (written before instances were kept) drops as it always has. */
    if (saved.version !== def.version) { if (!saved.instance) store.drop(); return; }
    if (draftExpired(saved.savedAt)) { store.drop(); return; }
    if (!Object.keys(saved.answers).length) { store.drop(); return; }
    if (saved.instance) instance = saved.instance;
    savedAt = saved.savedAt || null;
    eachName((name) => { if (Object.hasOwn(saved.answers, name)) put(name, saved.answers[name]); });
    held = true;
    show();
  };
  /* The draft is gone when no answers remain stored under its key: the record
     removed, or — a store that refuses removal but accepts a write — replaced
     by an empty record a restore passes over. Anything else leaves the
     answers on the device, and the caller says so. */
  const remove = (ownedOnly = false) => {
    /* A lifecycle drop acts only on this tab's own instance: a record another
       tab has written since is left standing, and the caller says so. */
    if (ownedOnly) { const rec = store.read(); if (rec && rec.instance && rec.instance !== instance) return false; }
    if (store.drop()) { held = false; show(); return true; }
    if (store.write({ version: def.version, savedAt: savedAt || new Date().toISOString(), answers: {} })) { held = false; show(); return true; }
    return false;
  };
  clear.addEventListener("click", () => {
    eachName(wipe);
    const gone = remove();
    held = !gone;
    show();
    /* The wipe emptied the rank selects by hand, which fires no change: the ranks
       they had taken stay disabled in the other rows until the sync reads the
       cleared controls again (Q-1405). */
    rankSync(form);
    applyVisibility(form, def);
    if (status) {
      status.textContent = t(gone ? "form.draft.cleared" : "form.draft.clearFailed");
      status.classList.toggle("is-error", !gone);
    }
  });
  return { save, restore, drop: () => remove(true), forceDrop: () => remove(false) };
}

/* A rank already taken by one row is disabled in the question's other rows, so a duplicate
   rank cannot be created; the server check stays as the backstop. */
function rankSync(form) {
  for (const box of form.querySelectorAll(".rank")) {
    const selects = [...box.querySelectorAll("select")];
    const taken = new Map(selects.filter((x) => x.value).map((x) => [x.value, x]));
    for (const sel of selects) for (const opt of sel.options) opt.disabled = !!opt.value && taken.has(opt.value) && taken.get(opt.value) !== sel;
  }
}

function enhance(form, { started = false } = {}) {
  const key = form.dataset.form;
  const def = JSON.parse(document.getElementById(`form-def-${key}`).textContent);
  const submit = form.querySelector("[data-submit]");
  const status = form.querySelector("[data-form-status]");
  const idem = form.querySelector("[data-idem]");
  const preview = "preview" in form.dataset;
  /* Every write to the foot bar's status line goes through here: a failed send's line wears
     the error dress (forms.css .form-status.is-error, the field errors' own), every other
     line the plain one. The words never change — only which class rides along. */
  const sayStatus = (text, isError = false) => { status.textContent = text; status.classList.toggle("is-error", isError); };
  if (key === "recommendation-letter" && !form.querySelector('input[name="_cycle"]')) {
    const params = new URLSearchParams(location.search);
    if (params.has("cycle")) {
      const values = params.getAll("cycle");
      /* The cycle is carried as an opaque string: its shape is an internal format, and the
         server derives the filing context and tests the shape itself (identifiers.mjs). A
         repeated ?cycle= is carried as nothing, as before. */
      const field = document.createElement("input");
      field.type = "hidden"; field.name = "_cycle"; field.value = values.length === 1 ? values[0] : "";
      form.append(field);
    }
  }
  if (!idem.value) idem.value = newKey();
  form.noValidate = true;
  seedShownErrors(form);
  /* A resource named by the address (?resource=<id>) is chosen on the page as it first loads, when
     the list holds it and nothing is chosen yet. A page redrawn after Send keeps what was sent. */
  const addressTopic = () => {
    const params = new URLSearchParams(location.search);
    for (const sel of form.querySelectorAll("select[data-from-address]")) {
      const want = params.get(sel.name);
      if (want && !sel.value && [...sel.options].some((o) => o.value === want)) sel.value = want;
    }
    /* A topic named by the address (?topic=<value>) checks the box or radio that
       carries that value, on the page as it first loads, in any group that has
       nothing chosen yet: the request pages link to the request forms this way,
       naming the kind of request in the address. A value no control carries
       changes nothing. */
    const topicWant = params.get("topic");
    if (topicWant) {
      const answered = new Set([...form.querySelectorAll('input[type="checkbox"]:checked, input[type="radio"]:checked')].map((el) => el.name));
      for (const box of form.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
        if (box.value === topicWant && !answered.has(box.name)) { box.checked = true; answered.add(box.name); }
      }
    }
    return topicWant;
  };
  const addressParams = !started ? new URLSearchParams(location.search) : null;
  if (!started) addressTopic();
  let closed = false;
  const uploads = new Set(); // file questions with an upload in progress

  const close = (message) => {
    closed = true;
    submit.disabled = true;
    notice(form, t("form.closedNow.title"), message, t("form.closedNow.body"));
  };

  /* Whether the state watch below ever armed: Send asks once itself when it
     did not, so no send leaves on a state the page never checked. */
  let watchStarted = false;
  /* The watch's first check, while it is still in flight: arming the watch
     (a first keystroke, a return to the tab) starts that check at once, and a
     Send pressed before it settles must wait for it — a started-but-unanswered
     check is not a checked state (PUB-11). */
  let watchFirstCheck = null;
  /* The answer's fingerprint rides back to the idle rhythm (idle-poll.js): the
     state and the version are the whole of what this check can learn. */
  const checkState = async () => {
    /* The state check runs under the shared deadline, through the reading of the
       answer as well as its arrival: the idle rhythm waits on this poll, so a
       check that hangs would hold every later one behind it (Q-1405). */
    const limit = deadline();
    try {
      const res = await fetch(`/api/forms/${key}/state`, { headers: { accept: "application/json" }, cache: "no-store", signal: limit.signal });
      const s = await res.json();
      if (s.state === "closed") close(s.closedMessage || "");
      // Newer questions than this page has: say so now, and Send brings them in with the answers kept.
      else if (s.version && s.version !== def.version) notice(form, t("form.updated.title"), t("form.updated.ahead"));
      return `${s.state}|${s.version}`;
    } catch { /* offline: the server still decides at Send */ return null; }
    finally { limit.clear(); }
  };

  // "Wait for your file" goes once nothing is going up, so it never outlasts the upload it meant.
  // A Send pressed while an upload was going up is remembered: when the last upload settles
  // successfully that same send continues on its own; a failed upload leaves the form unsent.
  let pendingSend = false;
  const settled = (ok) => {
    if (!uploads.size && status.textContent === t("form.upload.wait")) sayStatus("");
    if (ok === false) pendingSend = false;
    else if (ok === true && pendingSend && !uploads.size && !closed) { pendingSend = false; form.requestSubmit(); }
  };
  for (const box of form.querySelectorAll("[data-upload]")) uploader(form, key, box, { preview, uploads, onClosed: close, onSettled: settled, onError: (code) => setFieldError(form, def, box.dataset.upload, code), onOk: () => clearFieldError(form, def, box.dataset.upload) });
  /* The on-device draft, restored before the counters, the branches and the steps read the
     answers, so all of them see what came back. A form the server swapped in starts from the
     answers it kept, so its draft is written from those instead. A preview keeps none. */
  const draft = def.draft && !preview ? formDraft(form, def) : null;
  if (draft && !started) {
    draft.restore();
    /* The draft holds a previous visit's answers; the address names this visit's
       intent. What the address names is applied again over the restored draft —
       the named topic is checked (a radio group follows it), a named resource is
       chosen — so following a named link never presents a different request than
       the one the link promised. The draft's other answers stand untouched. */
    if (addressParams) {
      const topicWant = addressParams.get("topic");
      if (topicWant) {
        for (const box of form.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
          if (box.value === topicWant) box.checked = true;
        }
      }
      for (const sel of form.querySelectorAll("select[data-from-address]")) {
        const want = addressParams.get(sel.name);
        if (want && [...sel.options].some((o) => o.value === want)) sel.value = want;
      }
    }
  }
  else if (draft) draft.save();
  counters(form);
  rankSync(form);
  form.addEventListener("change", (e) => { if (e.target.closest(".rank")) rankSync(form); });
  applyVisibility(form, def);
  if (def.stepped) makeStepper(form, def);
  // A preview is of a closed form, so it neither asks whether the form is open nor counts a start.
  if (!preview) {
    // The same check runs on the shared idle rhythm (idle-poll.js) while the tab
    // stays visible, so a form that closes, or whose questions change, reaches a
    // person actively typing instead of only at Send. An untouched tab stops
    // asking after two minutes: a form left open was asking every minute for
    // ever — 1,440 calls a day from one tab, past the CDN on a scheduled form.
    // The unchanged answer backs the minute off; typing, touching or returning
    // to the tab asks at once, and a person actively typing never idles. A form
    // the server swapped in replaces this one, and the old rhythm removes itself.
    // The watch starts at the visitor's first keystroke, not as the form loads
    // (WORK #23 tail): the state answer wakes the
    // database, so a page view alone never asks for it. A person who only reads
    // the page costs no wake; a person who starts answering is asked at once,
    // on that first input, and the rhythm then runs as it always has. A form
    // the server swapped in is mid-visit, not a fresh page view, so its watch
    // starts at once, as before.
    const startStateWatch = () => {
      if (watchStarted) return;
      watchStarted = true;
      watchFirstCheck = checkState();
      watchFirstCheck.then(() => { if (watchFirstCheck) watchFirstCheck = null; }, () => { watchFirstCheck = null; });
      createIdlePoll({
        baseMs: 60 * 1000,
        poll: checkState,
        initialAnswer: watchFirstCheck,
        touches: ["input", "change"],
        alive: () => form.isConnected,
      });
    };
    if (started) startStateWatch();
    else {
      /* The watch arms on the first answer, as it did, and now also when the
         visitor comes back to the tab: a form left open in a background tab is
         the one whose state can have changed unseen, and the return is the
         moment to learn it — not the page's load, which still asks nothing.
         A watch that never armed is stood up once at Send instead (below),
         before the answers leave; the server's own decision at Send stands
         either way. */
      const arm = () => {
        form.removeEventListener("input", arm);
        form.removeEventListener("change", arm);
        document.removeEventListener("visibilitychange", armOnReturn);
        if (form.isConnected) startStateWatch();
      };
      const armOnReturn = () => { if (document.visibilityState === "visible") arm(); };
      form.addEventListener("input", arm);
      form.addEventListener("change", arm);
      document.addEventListener("visibilitychange", armOnReturn);
    }
  }

  /* Once a field has been shown an error, that one question is checked again when it loses
     focus or changes: a fixed answer's error clears (or is replaced) at once, instead of
     staying on screen until the next Continue or Send. No new rules are applied. */
  const recheckField = (target) => {
    const field = target?.closest?.(".field[data-q]");
    if (!field || !(field.dataset.q in (form._shownErrors || {}))) return;
    const qid = field.dataset.q;
    const { errors } = validateAnswers(def, rawFrom(form, def));
    if (errors[qid] === form._shownErrors[qid]) return;
    if (errors[qid]) setFieldError(form, def, qid, errors[qid]);
    else clearFieldError(form, def, qid);
  };
  form.addEventListener("focusout", (e) => recheckField(e.target));
  form.addEventListener("change", (e) => recheckField(e.target));

  form.addEventListener("input", () => {
    if (!started && !preview) { started = true; announce("form_start", { form: key }); }
    applyVisibility(form, def);
    draft?.save();
  });
  form.addEventListener("change", () => { applyVisibility(form, def); draft?.save(); });

  let sending = false;
  /* A send whose answer never arrived may still have been filed under this
     form's idempotency key: the server answers a same-key retry with the
     original reference, without comparing answers. The snapshot of such a
     send is kept, so a retry with changed answers takes a fresh key and is
     filed as its own submission, while an unchanged retry keeps the key and
     its receipt matches what was stored (P18-50). */
  let unanswered = null;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending || closed) return;
    if (uploads.size) { pendingSend = true; sayStatus(t("form.upload.wait")); return; }
    const check = validateAnswers(def, rawFrom(form, def));
    if (!check.ok) { showErrors(form, def, check.errors); return; }
    clearErrors(form);
    if (preview) { sayStatus(t("form.preview.sent")); return; }
    /* A form whose state watch never armed — no answer typed, no return to the
       tab — asks once now, before the answers leave: a form closed since the
       page was drawn is learned here, and close() has already had its say when
       this returns. A watch that armed but whose first check is still in
       flight is awaited the same way: the send does not pass on a state no
       check has yet answered (PUB-11). The server still decides at Send, as
       it always has. */
    if (!watchStarted) { await checkState(); if (closed) return; }
    else if (watchFirstCheck) { await watchFirstCheck; if (closed) return; }
    /* The answers as they are being submitted, snapshotted before the send: the
       confirmation is built from these, not from the form as it stands when the
       answer comes back (Q-1404). */
    const submitted = { answers: check.answers, fileWords: {} };
    for (const box of form.querySelectorAll("[data-upload]")) submitted.fileWords[box.dataset.upload] = box.querySelector("[data-upload-status]")?.textContent.trim() || "";
    if (unanswered && JSON.stringify(submitted) !== JSON.stringify(unanswered)) { idem.value = newKey(); unanswered = null; }
    sending = true;
    submit.disabled = true;
    /* The fields lock while the send is in flight: an answer typed now could
       not be in the body already sent, and the draft it would be saved to is
       dropped when the send lands, so it would vanish without a word. Inert
       leaves every control in the form's data, so the checks that read the
       form while it is locked still see the answers as they stand. */
    form.inert = true;
    form.setAttribute("aria-busy", "true");
    const unlock = () => { form.inert = false; form.removeAttribute("aria-busy"); };
    sayStatus(t("form.sending"));
    let res, body;
    /* A send that hangs strands this person mid-action — Send disabled, no way forward —
       so the send carries a deadline (fetch-timeout.js): when it passes, the send fails
       the way a refused one does, into the network line below, with the answers kept and
       Send free to press again. Twenty seconds, longer than a read's: a send carries
       more, and the database it wakes can take a while to stir. */
    const limit = deadline(20000);
    try {
      res = await fetch(form.action, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(jsonBody(form)), signal: limit.signal });
      body = await res.json();
      /* A rate-limited reply leaves the send's filing uncertain, so its snapshot is kept like an unanswered send's: a retry with changed answers must take a fresh key. Other parsed replies clear the snapshot. */
      unanswered = body?.error === "rate.limited" ? submitted : null;
    } catch {
      unanswered = submitted;
      sayStatus(t("form.status.network"), true);
      sending = false; if (!closed) submit.disabled = false; unlock();
      return;
    } finally { limit.clear(); }
    sending = false;
    unlock();
    if (res.ok && body.ok) {
      const draftGone = draft ? draft.drop() : true;
      announce("form_submit_success", { form: key });
      /* The confirmation takes the form's place; its seat is noted first so
         the draft warning below lands on the panel itself. */
      const host = form.parentNode;
      const seat = host ? [...host.children].indexOf(form) : -1;
      done(form, def, body.ref, submitted);
      /* The send landed but the saved answers could not be removed from this
         device: the confirmation says so and carries the draft's own clear
         control, so the answers are never left behind without a warning and
         a way to remove them. */
      if (!draftGone && host && seat >= 0) {
        const panel = host.children[seat];
        const warn = Object.assign(document.createElement("p"), { className: "form-draft", textContent: t("form.draft.clearFailed") });
        const clearBtn = Object.assign(document.createElement("button"), { type: "button", className: "btn btn--quiet", textContent: t("form.draft.clear") });
        clearBtn.addEventListener("click", () => { if (draft.forceDrop()) warn.remove(); });
        warn.append(" ", clearBtn);
        panel?.append(warn);
      }
      return;
    }
    /* A state check may have closed the form while this send was in flight: its
       Send stays disabled, as close() left it (Q-1405). */
    if (!closed) submit.disabled = false;
    sayStatus("");
    if (body.error === "form.closed") { close(body.closedMessage || ""); return; }
    if (body.error === "answers.invalid") {
      if (body.form && swapForm(form, body.form)) return;
      if (body.version && body.version !== def.version) notice(form, t("form.updated.title"), t("form.updated.body"));
      // An upload the server no longer has is chosen again from scratch.
      for (const [id, code] of Object.entries(body.errors || {})) {
        const box = code === "file-missing" && form.querySelector(`[data-upload="${id}"]`);
        if (box) { box.querySelector("[data-file-id]").value = ""; box.querySelector("[data-file]").value = ""; box.querySelector("[data-upload-status]").textContent = ""; const staleBar = box.querySelector("[data-upload-bar]"); if (staleBar) { staleBar.hidden = true; staleBar.value = 0; } delete box.dataset.fileName; }
      }
      showErrors(form, def, body.errors || {});
      return;
    }
    if (body.error === "rate.limited") { sayStatus(t("form.status.rateLimited"), true); return; }
    sayStatus(t("form.status.serverError"), true);
  });
  /* A preview's Send renders disabled so nothing can submit natively before
     this point; with the submit handler installed it is enabled, and Enter-key
     submission goes through the same handler. */
  if (preview && submit) submit.disabled = false;
}

for (const form of document.querySelectorAll("form[data-form]")) enhance(form);
for (const b of document.querySelectorAll("[data-print-copy]")) b.addEventListener("click", () => window.print());
