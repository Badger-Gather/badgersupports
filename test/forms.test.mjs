import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { definitionProblems, visibility, validateAnswers, readRaw, cellText, errorText, OTHER, proseProblem, proseText, withResources, answerWords, wordingSlots, withWording } from "../src/shared/forms.mjs";
import { ingestPayload } from "../netlify/lib/deliver.mjs";
import { prose, publicDefinition, renderForm } from "../src/render/form.mjs";
import { html } from "../src/render/html.mjs";
import { makeT, resolveText } from "../src/shared/text.mjs";

const load = (k) => JSON.parse(fs.readFileSync(new URL(`../content/forms/${k}.json`, import.meta.url)));
const t = makeT(resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url)))));
const RESOURCES = JSON.parse(fs.readFileSync(new URL("../content/fixtures/resources.json", import.meta.url))).resources;

test("every shipped form definition passes the form rules, with the resource list the build gives it", () => {
  for (const f of fs.readdirSync(new URL("../content/forms/", import.meta.url))) {
    assert.deepEqual(definitionProblems(withResources(load(f.replace(".json", "")), RESOURCES)), [], f);
  }
});

test("a resource question offers the resource list, is answered by a resource's id, and reaches Connect as the id and the name", () => {
  const raw = load("resource-update");
  assert.deepEqual(definitionProblems(raw).map((p) => p.code), ["resources-missing"], "a file never holds the list itself");
  const def = withResources(raw, RESOURCES);
  const q = def.sections[0].questions.find((x) => x.id === "resource");
  assert.equal(q.resources.length, RESOURCES.length);
  assert.deepEqual(q.resources.map((r) => r.name), [...RESOURCES.map((r) => r.name)].sort((a, z) => a.localeCompare(z, "en")), "by name");
  const one = RESOURCES.find((r) => r.id === "foodshare");
  const ok = validateAnswers(def, readRaw(def, { resource: "foodshare", field: "hours", words: "Open until 6." }));
  assert.equal(ok.ok, true);
  assert.equal(ok.answers.resource, "foodshare");
  assert.equal(answerWords(q, "foodshare"), one.name);
  assert.deepEqual(validateAnswers(def, readRaw(def, { resource: "not-a-resource", field: "hours", words: "x" })).errors, { resource: "option-unknown" });
  assert.deepEqual(validateAnswers(def, readRaw(def, { field: "hours", words: "x" })).errors, { resource: "required" });
  assert.equal(errorText("required", q, t), t("form.error.requiredChoice", { label: "Resource" }));
  const payload = ingestPayload({ ref: "RU-AAAA-BBBB", form_key: "resource-update", form_version: 1, received_at: "2026-10-30T12:00:00Z", anonymous: true, answers: ok.answers }, def);
  assert.equal(payload.anonymous, true);
  assert.deepEqual(payload.optionIds, { resource: "foodshare", field: "hours" });
  assert.equal(payload.answers.resource, one.name);
  assert.equal(payload.answers.field, "Hours");
  assert.equal(payload.answers.words, "Open until 6.");
});

test("resource choices survive the rendered browser definition without internal resource fields", () => {
  for (const key of ["resource-problem", "resource-update"]) {
    const def = withResources(load(key), [{ id: "test-resource", name: "Fictional Resource" }]);
    const question = def.sections.flatMap(s => s.questions).find(q => q.type === "resource");
    question.resources[0].internalNote = "not public";
    const markup = String(renderForm(def, { t }));
    const browser = JSON.parse(markup.match(/id="form-def-[^"]+">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(browser, JSON.parse(JSON.stringify(publicDefinition(def))));
    const projected = browser.sections.flatMap(s => s.questions).find(q => q.type === "resource");
    assert.deepEqual(projected.resources, [{ id: "test-resource", name: "Fictional Resource" }]);
    assert.doesNotMatch(markup, /internalNote|not public/);
    const selected = markup.match(/<select[^>]*id="f-resource"[^>]*>[\s\S]*?<option value="([^\"]+)"/)[1];
    assert.equal(selected, projected.resources[0].id);
    const answers = key === "resource-problem" ? { resource: selected, problem: "Fictional problem" } : { resource: selected, field: "other", words: "Fictional update" };
    assert.equal(validateAnswers(browser, readRaw(browser, answers)).ok, true, key);
    assert.equal(validateAnswers(browser, readRaw(browser, { ...answers, resource: "not-listed" })).errors.resource, "option-unknown", key);
  }
});

test("the three resource forms ask nothing about who sends them and are shipped open", () => {
  for (const key of ["resource-problem", "resource-update", "resource-suggestion"]) {
    const def = load(key);
    assert.equal(def.anonymous, true, key);
    assert.equal(def.state, "open", key);
    assert.equal(def.workflow.connectQueue, "resources.suggestions", key);
    assert.match(def.closedMessage, /directors@badgersupports\.org/, key);
    const types = def.sections.flatMap((s) => s.questions.map((q) => q.type));
    assert.ok(!types.some((x) => ["email", "tel", "file"].includes(x)), `${key}: no contact or upload question`);
    assert.deepEqual(definitionProblems({ ...withResources(def, RESOURCES), state: "open" }), [], `${key} open`);
  }
  const fields = load("resource-update").sections[0].questions.find((q) => q.id === "field").options.map((o) => o.id);
  assert.deepEqual(fields, ["name", "what", "best", "cat", "cost", "where", "step", "phone", "limits", "eligibility", "hours", "email", "act_url", "other"], "Connect's SUGGEST_FIELDS but long; act_url stands for actUrl");
});

test("the suggestion form's one required question asks for the resource's name, not the sender's (Q-1445)", () => {
  const def = load("resource-suggestion");
  assert.equal(def.anonymous, true);
  const required = def.sections.flatMap((x) => x.questions).filter((q) => q.required);
  assert.equal(required.length, 1, "exactly one required question");
  assert.equal(required[0].id, "name");
  assert.equal(required[0].label, "Resource Name");
  assert.equal(required[0].maxLength, 200);
});

test("a branch opens only for its answer, and a hidden branch's answers are dropped", () => {
  const def = load("programming-feedback");
  const vis = visibility(def, { category: "craft" });
  assert.ok(vis.sections.has("craft"));
  assert.ok(!vis.sections.has("workshop"));
  const r = validateAnswers(def, readRaw(def, { category: "craft", craft_activity: "bracelets_f26", craft_enjoyed: "The music.", ws_learned: "should be dropped" }));
  assert.equal(r.ok, true);
  assert.equal(r.answers.ws_learned, undefined);
  assert.equal(r.answers.craft_enjoyed, "The music.");
});

test("the general branch asks its own question (the Google Form skipped straight to submit)", () => {
  const def = load("programming-feedback");
  const r = validateAnswers(def, readRaw(def, { category: "general" }));
  assert.deepEqual(r.errors, { general_comment: "required" });
});

test("Other needs words, and an unknown option is refused", () => {
  const def = load("programming-feedback");
  const a = validateAnswers(def, readRaw(def, { category: "peer", peer_group: OTHER, peer_stood_out: "x" }));
  assert.equal(a.errors.peer_group, "other-missing");
  const b = validateAnswers(def, readRaw(def, { category: "peer", peer_group: "sunday", peer_stood_out: "x" }));
  assert.equal(b.errors.peer_group, "option-unknown");
});

test("numbers, emails and dates are checked by shape", () => {
  const def = load("workshop-request");
  const r = validateAnswers(def, readRaw(def, { attendees: "0", email: "not-an-address", option_1: "tomorrow" }));
  assert.equal(r.errors.attendees, "number-low");
  assert.equal(r.errors.email, "email-shape");
  assert.equal(r.errors.option_1, "datetime-shape");
});

test("error messages come from the text registry, with the question's label", () => {
  const q = { id: "name", type: "short", label: "Your name" };
  assert.equal(errorText("required", q, t), "Fill in “Your name”.");
  const edited = makeT(resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url))), { "form.error.required": "Please answer “{{label}}”." }));
  assert.equal(errorText("required", q, edited), "Please answer “Your name”.");
});

test("a spreadsheet cell can never start a formula", () => {
  const def = load("workshop-request");
  assert.equal(cellText(def, "group_notes", "=HYPERLINK(\"http://x\")"), "'=HYPERLINK(\"http://x\")");
  assert.equal(cellText(def, "group_notes", "+1"), "'+1");
  assert.equal(cellText(def, "topics", ["housing"]), "Navigating housing");
});

test("secondary help folds under its label: closed, never empty, never nested, still in the plain text", () => {
  const fold = { more: "Our programs", body: [{ heading: "Programs" }, { list: ["Peer support"], ordered: true }] };
  assert.equal(proseProblem(["First.", fold, "Last."]), false);
  for (const bad of [{ more: "x", body: [] }, { more: " ", body: ["a"] }, { more: "x", body: "a" }, { more: "x", body: ["a"], open: true }, { more: "x", body: [{ more: "y", body: ["a"] }] }]) {
    assert.equal(proseProblem(["First.", bad]), true, JSON.stringify(bad));
  }
  assert.deepEqual(proseText(["First.", fold]), ["First.", "Our programs", "Programs", "Peer support"]);
  const out = String(html`${prose(["First.", fold])}`);
  assert.match(out, /<details class="prose-more"><summary>Our programs<\/summary><div class="prose-more-body"><p class="prose-h">Programs<\/p><ol><li>Peer support<\/li><\/ol><\/div><\/details>/);
  assert.match(String(html`${prose([{ heading: "Programs" }])}`), /<h3>Programs<\/h3>/, "a heading outside a fold stays a heading");
  assert.doesNotMatch(out, /<details[^>]* open/);
  assert.doesNotMatch(String(html`${prose(["First."])}`), /details/);
});

test("words nested inside a prose fold are wording slots, and Connect's change reaches them", () => {
  const def = {
    key: "nested-prose", version: 1, title: "Nested",
    sections: [{ id: "about", title: "About", intro: [
      "Opening words.",
      { more: "Our programs and teams", body: [
        { heading: "Our Core Programs" },
        { ordered: true, list: ["Weekly Peer Support Groups", "Badger Break Day / Stress Awareness"] },
      ] },
    ], questions: [] }],
  };
  const slots = wordingSlots(def);
  assert.equal(slots["section:about.intro.1.body.0.heading"], "Our Core Programs");
  assert.equal(slots["section:about.intro.1.body.1.item.0"], "Weekly Peer Support Groups");
  assert.equal(slots["section:about.intro.1.body.1.item.1"], "Badger Break Day / Stress Awareness");
  const changed = withWording(def, { "section:about.intro.1.body.0.heading": "Programs at a Glance" });
  assert.equal(changed.sections[0].intro[1].body[0].heading, "Programs at a Glance");
  assert.equal(def.sections[0].intro[1].body[0].heading, "Our Core Programs");
});

test("Q-1393: on a correction page every affected control carries the error context, and so does its fieldset", () => {
  const def = { id: "q1393", title: "T", sections: [{ id: "s", title: "S", questions: [
    { id: "rankq", type: "rank", label: "Rank them", help: "Put them in order.", required: true, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
    { id: "pickq", type: "choice", label: "Pick one", help: "Choose.", required: true, allowOther: true, options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] },
  ] }] };
  const out = String(renderForm(def, { t, values: {}, errors: { rankq: "required", pickq: "other-missing" } }));
  const tags = (re) => out.match(re) || [];
  const selects = tags(/<select[^>]*name="rankq\.[^"]*"[^>]*>/g);
  assert.equal(selects.length, 2);
  for (const s of selects) { assert.match(s, /aria-invalid="true"/, s); assert.match(s, /aria-describedby="h-rankq e-rankq"/, s); }
  const radios = tags(/<input[^>]*type="radio"[^>]*name="pickq"[^>]*>/g);
  assert.equal(radios.length, 3, "two options plus Other");
  for (const r of radios) { assert.match(r, /aria-invalid="true"/, r); assert.match(r, /aria-describedby="h-pickq e-pickq"/, r); }
  const other = out.match(/<input[^>]*class="other-text"[^>]*>/)[0];
  assert.match(other, /aria-invalid="true"/, other);
  assert.match(other, /aria-describedby="h-pickq e-pickq"/, other);
  const fieldsets = tags(/<fieldset[^>]*data-q="(rankq|pickq)"[^>]*>/g);
  assert.equal(fieldsets.length, 2);
  for (const f of fieldsets) assert.match(f, /aria-describedby="h-(rankq|pickq) e-(rankq|pickq)"/, f);
  const clean = String(renderForm(def, { t }));
  assert.doesNotMatch(clean, /aria-invalid/, "no error, no invalid state anywhere");
});
test("Q-1406: __other ids are refused, inherited type names are unknown, malformed entries return problems, datetime times are checked, and validation reads visibility from the answers' own shape", () => {
  const base = { schema: "bss.form/1", key: "q1406", version: 1, title: "T", state: "open", sections: [{ id: "s1", title: "S", questions: [{ id: "a", type: "short", label: "A" }] }] };
  const codes = (def) => definitionProblems(def).map((p) => p.code);
  const otherDef = structuredClone(base);
  otherDef.sections[0].questions.push({ id: "a__other", type: "short", label: "B" });
  assert.ok(codes(otherDef).includes("question-id-other-suffix"), codes(otherDef).join(","));
  const inherited = structuredClone(base);
  inherited.sections[0].questions[0].type = "constructor";
  assert.ok(codes(inherited).includes("type-unknown"), codes(inherited).join(","));
  const malformed = { ...base, sections: [null, { id: "s2", title: "S", questions: [null, { id: "b", type: "choice", label: "B", options: [null, { id: "x", label: "X" }] }] }] };
  assert.doesNotThrow(() => definitionProblems(malformed));
  const mcodes = codes(malformed);
  assert.ok(mcodes.includes("section-shape") && mcodes.includes("question-shape") && mcodes.includes("option-shape"), mcodes.join(","));
  const dt = { ...base, sections: [{ id: "s1", title: "S", questions: [{ id: "when", type: "datetime", label: "When", required: true }] }] };
  assert.equal(validateAnswers(dt, { when: "2027-03-01T25:00" }).errors.when, "datetime-shape");
  assert.equal(validateAnswers(dt, { when: "2027-03-01T23:60" }).errors.when, "datetime-shape");
  assert.equal(validateAnswers(dt, { when: "2027-03-01T23:59" }).errors.when, undefined);
  const ranked = { ...base, sections: [{ id: "s1", title: "S", questions: [
    { id: "order", type: "rank", label: "Order", required: true, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
    { id: "why", type: "short", label: "Why", showIf: { question: "order", in: ["a"] } },
  ] }] };
  const r = validateAnswers(ranked, { order: { a: "1", b: "2" }, why: "because" });
  assert.equal(r.answers.why, "because", "a question shown by the ranking's ordered list is validated as visible");
});
