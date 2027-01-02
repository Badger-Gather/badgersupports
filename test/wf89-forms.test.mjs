import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { definitionProblems, validateAnswers, readRaw, draftForm, chicagoDatePlus } from "../src/shared/forms.mjs";
import { renderForm, renderDone } from "../src/render/form.mjs";
import { makeT, resolveText } from "../src/shared/text.mjs";

const load = (k) => JSON.parse(fs.readFileSync(new URL(`../content/forms/${k}.json`, import.meta.url)));
const t = makeT(resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url)))));
const client = fs.readFileSync(new URL("../src/client/form.js", import.meta.url), "utf8");
const q = (def, id) => def.sections.flatMap((s) => s.questions || []).find((x) => x.id === id);

test("WF89-7: drafts cover the long forms, not only the applications", () => {
  for (const k of ["staff-application", "volunteer-application", "workshop-request", "program-request", "programming-feedback", "referral-card-survey"]) assert.equal(draftForm(load(k)), true, k);
  assert.equal(draftForm(load("wall-note")), false);
});

test("WF89-33/34/35: the named questions are no longer required, wording untouched", () => {
  const prog = load("program-request");
  for (const id of ["organization", "access_needs", "notes"]) assert.equal(q(prog, id).required, false, id);
  assert.equal(q(prog, "organization").label, "Organization or Department Name (if applicable)");
  assert.equal(q(load("referral-card-survey"), "email").required, false);
  assert.equal(q(load("workshop-request"), "option_2").required, false);
  assert.equal(q(load("workshop-request"), "option_1").required, true);
  for (const k of ["program-request", "referral-card-survey", "workshop-request"]) assert.deepEqual(definitionProblems(load(k)), [], k);
});

test("WF89-42: the referral-card survey holds 'select up to 3'", () => {
  const def = load("referral-card-survey");
  assert.equal(q(def, "most_visible").maxSelected, 3);
  const r = validateAnswers(def, readRaw(def, { most_visible: ["when_where", "cost", "confidentiality", "qr_code"] }));
  assert.equal(r.errors.most_visible, "too-many");
  assert.equal(validateAnswers(def, readRaw(def, { most_visible: ["when_where", "cost"] })).ok, true);
});

test("WF89-39: a link pasted without https:// is repaired; a wrong scheme still fails", () => {
  const def = load("resource-suggestion");
  const ok = validateAnswers(def, readRaw(def, { name: "Pantry", link: "www.example.org" }));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.answers.link, ["https://www.example.org"]);
  const bad = validateAnswers(def, readRaw(def, { name: "Pantry", link: "ftp://example.org" }));
  assert.equal(bad.errors.link, "link-shape");
});

test("WF89-43: the resource request email must be a wisc.edu address", () => {
  const def = load("resource-request");
  const bad = validateAnswers(def, readRaw(def, { email: "river@example.org", requesting: ["referral_flyers"] }));
  assert.equal(bad.errors.email, "email-shape");
  const ok = validateAnswers(def, readRaw(def, { email: "name@wisc.edu", requesting: ["referral_flyers"] }));
  assert.equal(ok.ok, true);
});

test("WF89-36: workshop dates inside the two-week lead time are refused, in Chicago time", () => {
  const def = load("workshop-request");
  for (const id of ["option_1", "option_2", "option_3"]) assert.equal(q(def, id).minAheadDays, 14, id);
  const past = validateAnswers(def, readRaw(def, { option_1: "2020-01-01T10:00" }));
  assert.equal(past.errors.option_1, "datetime-early");
  const far = validateAnswers(def, readRaw(def, { option_1: "2099-01-01T10:00" }));
  assert.equal(far.errors.option_1, undefined);
  const day13 = validateAnswers(def, readRaw(def, { option_1: `${chicagoDatePlus(13)}T10:00` }));
  assert.equal(day13.errors.option_1, "datetime-early", "a date 13 days out is inside the fourteen-day lead time");
  const day14 = validateAnswers(def, readRaw(def, { option_1: `${chicagoDatePlus(14)}T10:00` }));
  assert.equal(day14.errors.option_1, undefined, "a date 14 days out is exactly at the fourteen-day lead time and is not refused");
  assert.match(chicagoDatePlus(0), /^\d{4}-\d{2}-\d{2}$/);
  const htmlOut = String(renderForm(def, { t }));
  const expectedMin = `${chicagoDatePlus(14)}T00:00`;
  const renderedMins = [...htmlOut.matchAll(/min="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(renderedMins.filter((m) => m.includes("T")), [expectedMin, expectedMin, expectedMin], "every datetime control carries the exact Chicago cutoff as its minimum");
});

test("WF89-38: every file control states the PDF size limit before a file is chosen", () => {
  const htmlOut = String(renderForm(load("staff-application"), { t }));
  assert.match(htmlOut, /PDF only, up to 3 MB\./);
});

test("WF89-9: the server-rendered confirmation carries the save-or-print action", () => {
  const out = String(renderDone(load("workshop-request"), "WR-AAAA-BBBB", t));
  assert.match(out, /data-print-copy/);
  assert.match(out, /Save or print a copy/);
});

test("WF89-6/24/25/40/41: the client carries the queued send, per-field recheck, state timer, rank disabling and short-box counters", () => {
  assert.match(client, /pendingSend = true/);
  assert.match(client, /form\.requestSubmit\(\)/);
  assert.match(client, /recheckField/);
  assert.match(client, /createIdlePoll/); // the state timer runs on the shared idle rhythm (idle-poll.js), Q-1297
  assert.match(client, /rankSync/);
  assert.match(client, /opt\.disabled/);
  assert.match(client, /input\[maxlength\]/);
  assert.match(client, /window\.print\(\)/);
  assert.match(client, /upload-not-pdf/);
});

test("WORK #23 tail (Q-1043): the state watch starts at the first keystroke, not as the form loads", () => {
  // The state answer wakes the database, so setting a form up must not ask for
  // it: the one first ask (initialAnswer) sits inside startStateWatch, which
  // runs at once only for a form the server swapped in (started) and otherwise
  // arms on the form's first input or change.
  assert.match(client, /const startStateWatch = \(\) =>/);
  assert.equal((client.match(/watchFirstCheck = checkState\(\)/g) || []).length, 1, "one first ask, inside the watch starter (PUB-11: held as watchFirstCheck so Send can await it)");
  assert.match(client, /initialAnswer: watchFirstCheck/, "the one first ask is the idle rhythm's initial answer");
  assert.match(client, /if \(started\) startStateWatch\(\);/);
  assert.match(client, /form\.addEventListener\("input", arm\)/);
  assert.match(client, /form\.addEventListener\("change", arm\)/);
});

test("WF89-10: the closed Wall note names a contact route", () => {
  assert.match(load("wall-note").closedMessage, /directors@badgersupports\.org/);
});

test("Q-1404: a cleared file selection cancels a queued Send, and the confirmation is built from the submitted snapshot", () => {
  const src = fs.readFileSync(new URL("../src/client/form.js", import.meta.url), "utf8");
  assert.match(src, /if \(!file\) \{ say\(""\); onSettled\(false\); return; \}/, "clearing the selection settles as not-sent, cancelling a queued Send");
  assert.match(src, /function done\(form, def, ref, submitted = null\)/, "the confirmation takes the submitted snapshot");
  assert.match(src, /const answers = submitted\?\.answers \|\| validateAnswers\(def, rawFrom\(form, def\)\)\.answers;/, "and is built from it, not from the form as it stands afterwards");
  assert.match(src, /const submitted = \{ answers: check\.answers, fileWords: \{\} \};/, "the snapshot is taken at Send, from the validated answers");
  assert.match(src, /done\(form, def, body\.ref, submitted\);/, "and handed to the confirmation");
});
test("Q-1405: step counts agree, a draft clear refreshes ranks, upload clears drop the file name, a closed form keeps Send disabled, hidden questions lose their errors, and the state check is bounded", () => {
  const src = fs.readFileSync(new URL("../src/client/form.js", import.meta.url), "utf8");
  assert.match(src, /const total = ids\.length;/, "the step label counts the standing steps");
  assert.doesNotMatch(src, /const total = sections\.length \+ 1;/, "not every section the form carries");
  const clear = src.slice(src.indexOf("clear.addEventListener"), src.indexOf("return { save, restore, drop: store.drop }"));
  assert.match(clear, /rankSync\(form\);/, "the draft clear re-runs the rank sync");
  assert.match(src, /delete box\.dataset\.fileName;/, "clearing the upload id clears the review file name");
  assert.match(src, /sending = false; if \(!closed\) submit\.disabled = false;/, "a failed send does not re-enable a closed form");
  assert.match(src, /if \(!closed\) submit\.disabled = false;\s*\n\s*sayStatus\(""\);/, "nor does an answered one");
  assert.match(src, /for \(const \{ q \} of allQuestions\(def\)\) if \(!vis\.questions\.has\(q\.id\)\) clearFieldError\(form, def, q\.id\);/, "a question this pass hides loses its error");
  const check = src.slice(src.indexOf("const checkState"), src.indexOf("// \"Wait for your file\""));
  assert.match(check, /signal: limit\.signal/, "the state check runs under the deadline");
  assert.match(check, /finally \{ limit\.clear\(\); \}/, "through the reading of the answer");
});
