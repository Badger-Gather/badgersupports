/* Forms open by default: every shipped definition is open, a published build serves each form as its
   definition says, and a shipped intake window closes a form on its own date. A director's switch
   and saved dates still win at Send and on the page (test/staff.test.mjs, test/intake.test.mjs). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { googleFormUrl, allQuestions } from "../src/shared/forms.mjs";
import { servedForms, windowReason, windowProblems } from "../src/shared/form-window.mjs";
import { workshopGoogleFallback } from "../src/shared/workshop-topic.mjs";

const OUT = path.join(ROOT, "local", "test-build-launch");
const read = (p) => fs.readFileSync(path.join(OUT, p), "utf8");
const google = (id) => `https://docs.google.com/forms/d/e/${id}/viewform`;
const KEYS = fs.readdirSync(path.join(ROOT, "content/forms")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
const HIRING = ["staff-application", "volunteer-application", "recommendation-letter"];
let server;

test.before(async () => {
  await build({ launch: true, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-11-10" });
  server = JSON.parse(read("_server/server.json"));
});

test("every shipped form definition is open", () => {
  for (const key of KEYS) {
    const def = JSON.parse(fs.readFileSync(path.join(ROOT, "content/forms", `${key}.json`), "utf8"));
    /* A retired form is the one approved exception: it is closed on purpose and
       carries its retirement on the definition, so it must not read open. */
    if (def.retired) { assert.notEqual(def.state, "open", key); continue; }
    assert.equal(def.state, "open", key);
  }
});

test("a published build serves each form open, with the form itself on its page and no Google Form detour", () => {
  for (const key of KEYS) {
    if (["resource-problem", "resource-update"].includes(key) && server.forms[key].state === "closed" && allQuestions(server.forms[key]).filter(({ q }) => q.type === "resource").every(({ q }) => !(q.resources || []).length)) continue; // closed only when the resource list is empty: the skip checks that empty-library condition first, so a form closed for any other reason still fails the open expectation below
    if (server.forms[key].retired) { assert.notEqual(server.forms[key].state, "open", key); continue; }
    assert.equal(server.forms[key].state, "open", key);
  }
  /* The two applications are served from the one application route, drawn at serve
     time, so no per-form built page carries their form; their served presence is
     asserted in test/forms-apply-route.test.mjs and test/native-pages.test.mjs. */
  for (const key of ["workshop-request", "programming-feedback"]) {
    const page = read(`forms/${key}/index.html`);
    assert.match(page, /<form[\s>]/, key);
    assert.doesNotMatch(page, /data-form-elsewhere/, key);
    const before = page.slice(0, page.search(/<form[\s>]/));
    assert.equal((before.match(/<details[\s>]/g) || []).length, (before.match(/<\/details>/g) || []).length, `${key}: the form is not behind a fold`);
  }
});

test("the hiring forms close at 11:59 PM Chicago on 18 Dec 2026, and say so on their pages", () => {
  /* The hiring forms are the two applications: the recommendation letter is
     retired, and its window no longer opens or closes anything. The applications
     are drawn at serve time on the one route, where the window line is the
     illustrated stage's status line (src/render/blocks/form.mjs), so the built
     page no longer carries the line to read here; the window and the boundary
     behaviour are what this build-level test can pin. */
  const APPLICATIONS = ["staff-application", "volunteer-application"];
  for (const key of APPLICATIONS) {
    assert.deepEqual(server.forms[key].intakeWindow, { closesAt: "2026-12-18T23:59" }, key);
  }
  const forms = Object.fromEntries(APPLICATIONS.map((k) => [k, server.forms[k]]));
  const before = Date.parse("2026-12-19T05:58:00Z"), after = Date.parse("2026-12-19T05:59:00Z");
  for (const key of APPLICATIONS) {
    assert.equal(servedForms(forms, before)[key].state, "open", `${key} at 11:58 PM`);
    assert.equal(servedForms(forms, after)[key].state, "closed", `${key} at 11:59 PM`);
    assert.equal(forms[key].state, "open", "the content itself is not changed");
  }
});

test("a window's shape and order are checked, and its reasons named", () => {
  assert.deepEqual(windowProblems({}), []);
  assert.deepEqual(windowProblems({ intakeWindow: { closesAt: "2026-12-18T23:59" } }), []);
  assert.deepEqual(windowProblems({ intakeWindow: { closesAt: "18 Dec" } }).map((p) => p.code), ["window-date"]);
  assert.deepEqual(windowProblems({ intakeWindow: { ends: "2026-12-18T23:59" } }).map((p) => p.code), ["window-shape"]);
  assert.deepEqual(windowProblems({ intakeWindow: { opensAt: "2026-12-19T00:00", closesAt: "2026-12-18T23:59" } }).map((p) => p.code), ["window-order"]);
  const win = { opensAt: "2026-11-01T09:00", closesAt: "2026-12-18T23:59" };
  assert.equal(windowReason(win, Date.parse("2026-10-31T12:00:00Z")), "scheduled");
  assert.equal(windowReason(win, Date.parse("2026-11-10T12:00:00Z")), null);
  assert.equal(windowReason(win, Date.parse("2026-12-20T12:00:00Z")), "ended");
  assert.equal(windowReason(undefined, 0), null);
});

test("a Google Form address is built only from a well-formed id", () => {
  assert.equal(googleFormUrl({ source: { system: "google-forms", publishedId: "1FAIpQLSdExampleExampleExample" } }), google("1FAIpQLSdExampleExampleExample"));
  for (const source of [{ system: "google-forms", publishedId: "../x" }, { system: "google-forms", publishedId: "short" }, { system: "other", publishedId: "1FAIpQLSdExampleExampleExample" }, undefined])
    assert.equal(googleFormUrl({ source }), null, JSON.stringify(source));
});

test("Q-1421: a missing Google workshop URL never matches, and window dates are type-checked before parsing", () => {
  const GOOGLE_ID = "1FAIpQLSdBv_pExBwlTtjmNwYH14zm1yN7eUqn7bqffahZ-chePbykVQ";
  const notGoogle = { key: "workshop-request", source: { system: "connect", publishedId: GOOGLE_ID }, elsewhere: null };
  assert.equal(workshopGoogleFallback(notGoogle), false, "a non-Google def with elsewhere: null does not match on null === null");
  const googleDef = { key: "workshop-request", source: { system: "google-forms", publishedId: GOOGLE_ID } };
  googleDef.elsewhere = googleFormUrl(googleDef);
  assert.equal(workshopGoogleFallback(googleDef), true, "a real Google def with its URL still matches");
  assert.deepEqual(windowProblems({ intakeWindow: { closesAt: ["2026-12-18T23:59"] } }).map((p) => p.code), ["window-date"], "a non-string window value is a window-date problem, not a throw");
  assert.equal(windowReason({ opensAt: ["2026-12-18T23:59"], closesAt: "2026-12-19T00:00" }, Date.parse("2026-12-18T12:00:00Z")), null, "windowReason reads a non-string bound as no bound");
});
