/* The consolidated resource feedback route (/forms/resource-feedback/): the route matrix,
   the legacy redirects, the ?resource= rules, the referral survey's fold, and a closed
   pathway's closed message — drawn through the real page function on a built server, the
   way test/native-pages.test.mjs draws its pages. Fictional entries only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { freshPglite, useAdapter, one } from "../netlify/lib/db.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { setSwitch } from "../netlify/lib/intake.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { forgetShared } from "../netlify/lib/live-content.mjs";
import { post } from "./helpers.mjs";
import { resourceFeedbackFromAddress, resourceFeedbackRedirect, resourceFeedbackResourceKnown, RESOURCE_FEEDBACK_PATHS } from "../src/shared/resource-feedback.mjs";
import { withResources, validateAnswers, readRaw, definitionProblems, steppedForm, allQuestions } from "../src/shared/forms.mjs";
import { renderForm, publicDefinition } from "../src/render/form.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText, makeT } from "../src/shared/text.mjs";
import { resourceCard } from "../src/render/blocks/resources.mjs";
import resourceform from "../src/render/blocks/resourceform.mjs";

const OUT = path.join(ROOT, "local/test-resource-feedback"), DAY = "2026-11-05";
const resources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"))).resources;
const cfg = { url: "https://connect.example.org", keyId: "rf-fixture", secret: "fictional-resource-feedback-key-00000001", fetch: async (_url, init) => { const action = JSON.parse(init.body).action; return { json: async () => action === "publicEvents" ? { ok: true, schema: 1, events: [], weekly: [] } : action === "publicResourceExport" ? { ok: true, schema: 1, resources } : action === "publicTeam" ? { ok: true, schema: "bss.team/1", people: [] } : { ok: true, schema: "bss.wall/1", notes: [] } }; } };
let SERVER;
test.before(async () => { await build({ production: true, connectConfig: cfg, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: DAY }); SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server/server.json"))); });
async function fresh() { process.env.LOCAL_DB = "pglite"; useAdapter(await freshPglite()); useContent(SERVER); useConnect(cfg); useDist(OUT); useStore(memoryStore()); forgetShared(); }
const get = (p) => handlePage(new Request("http://site.test" + p), { today: DAY, now: Date.parse("2026-11-05T12:00:00-06:00") });
test.after(() => useConnect(null));

const load = (k) => JSON.parse(fs.readFileSync(path.join(ROOT, `content/forms/${k}.json`), "utf8"));
const textTable = resolveText(JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8")));
const t = makeT(textTable);
const ctxFor = (rf, forms) => { const ctx = makeContext({ site: {}, data: { forms }, text: textTable, today: DAY, builtPaths: ["/forms/resource-feedback/"] }); ctx.resourceFeedback = rf; return ctx; };
const builtForms = () => Object.fromEntries(Object.entries(RESOURCE_FEEDBACK_PATHS).map(([p, e]) => [e.key, withResources(load(e.key), resources)]));

test("the address resolution: one known ?path= wins, anything else is the chooser", () => {
  const at = (s) => resourceFeedbackFromAddress(new URLSearchParams(s));
  assert.deepEqual(at(""), { path: null, resource: null });
  assert.deepEqual(at("path=problem"), { path: "problem", resource: null });
  assert.deepEqual(at("path=bogus"), { path: null, resource: null });
  assert.deepEqual(at("path=problem&path=update"), { path: null, resource: null });
  assert.deepEqual(at("path=update&resource=foodshare"), { path: "update", resource: "foodshare" });
  assert.deepEqual(at("path=update&resource=a&resource=b"), { path: "update", resource: null });
});

test("legacy addresses redirect to their pathway, carrying ?resource= and nothing else", () => {
  const at = (p, s = "") => resourceFeedbackRedirect(p, new URLSearchParams(s));
  assert.equal(at("/forms/resource-suggestion/"), "/forms/resource-feedback/?path=suggest");
  assert.equal(at("/forms/resource-update"), "/forms/resource-feedback/?path=update");
  assert.equal(at("/forms/resource-problem/", "resource=foodshare"), "/forms/resource-feedback/?path=problem&resource=foodshare");
  assert.equal(at("/forms/referral-card-survey/", "resource=foodshare&email=fan@example.org"), "/forms/resource-feedback/?path=card&resource=foodshare");
  assert.equal(at("/forms/resource-request/"), null, "the materials request stays independent");
  assert.equal(at("/forms/resource-feedback/"), null);
});

test("a resource id is known only when the pathway form's own list holds it", () => {
  const def = withResources(load("resource-update"), resources);
  assert.equal(resourceFeedbackResourceKnown(def, "foodshare"), true);
  assert.equal(resourceFeedbackResourceKnown(def, "not-a-resource"), false);
  assert.equal(resourceFeedbackResourceKnown(load("resource-suggestion"), "foodshare"), false, "suggest asks for a name, not a listing");
  assert.equal(resourceFeedbackResourceKnown(load("referral-card-survey"), "foodshare"), false, "the card survey's resource question is free text");
});

test("the chooser draws the green stage and the four pathway pills", () => {
  const out = String(resourceform.render({ id: "b-test" }, ctxFor({ path: null, resource: null }, builtForms())));
  assert.match(out, /class="stage green"/);
  assert.match(out, /Help Improve Our Resources/);
  assert.match(out, /What would you like to do\?/);
  for (const p of ["suggest", "update", "problem", "card"]) assert.ok(out.includes(`/forms/resource-feedback/?path=${p}`), p);
  assert.doesNotMatch(out, /<form[\s>]/, "the chooser takes no answers");
});

test("each pathway draws its own form, its stage words and its send label", () => {
  const want = { suggest: ["resource-suggestion", "Send suggestion", "Suggest a Resource"], update: ["resource-update", "Send update", "Suggest an Update"], problem: ["resource-problem", "Report problem", "Report a Problem"], card: ["referral-card-survey", "Share card idea", "Design a Referral Card"] };
  for (const [p, [key, send, stage]] of Object.entries(want)) {
    const out = String(resourceform.render({ id: "b-test" }, ctxFor({ path: p, resource: null }, builtForms())));
    assert.ok(out.includes(stage), p);
    assert.ok(out.includes(`data-form="${key}"`), p);
    assert.ok(out.includes(`action="/api/forms/${key}/submit"`), p);
    assert.ok(out.includes(`>${send}</button>`), p);
    assert.ok(out.includes("Change request type"), p);
    assert.ok(out.includes('data-resource-path-link=""') || out.includes("data-resource-path-link"), p);
  }
});

test("a valid ?resource= is pre-chosen; an unknown or hidden one is cleared with a notice and never rendered", () => {
  const forms = builtForms();
  const good = String(resourceform.render({ id: "b-test" }, ctxFor({ path: "problem", resource: "foodshare" }, forms)));
  assert.match(good, /<option value="foodshare" selected>/);
  assert.doesNotMatch(good, /not on our current resource list/);
  for (const bad of ["not-a-resource", "hidden-resource-id"]) {
    const out = String(resourceform.render({ id: "b-test" }, ctxFor({ path: "update", resource: bad }, forms)));
    assert.match(out, /That listing is not on our current resource list\. Please choose a current listing\./, bad);
    assert.ok(!out.includes(bad), `${bad} is never rendered`);
    assert.doesNotMatch(out, /<option value="[^"]*" selected>/, "nothing is pre-chosen");
  }
  const ignored = String(resourceform.render({ id: "b-test" }, ctxFor({ path: "suggest", resource: "not-a-resource" }, forms)));
  assert.doesNotMatch(ignored, /not on our current resource list/, "suggest ignores ?resource=");
  assert.ok(!ignored.includes("not-a-resource"));
});

test("the referral survey keeps all eleven questions optional, folds seven, and keeps email separate", () => {
  const def = load("referral-card-survey");
  const ids = allQuestions(def).map(({ q }) => q.id);
  assert.deepEqual([...ids].sort(), ["audience", "category", "design_ideas", "email", "feel", "importance", "most_visible", "resource", "three_words", "trust", "where_available"].sort());
  assert.ok(allQuestions(def).every(({ q }) => !q.required), "every question stays optional");
  assert.equal(def.workflow.connectQueue, "programs.referral-card-ideas");
  assert.equal(def.submitLabel, "Share card idea");
  assert.deepEqual(definitionProblems(def), []);
  const [main, fold, contact] = def.sections;
  assert.deepEqual(main.questions.map((q) => q.id), ["resource", "importance", "most_visible"]);
  assert.equal(fold.fold, "More about the audience and design (optional)");
  assert.deepEqual(fold.questions.map((q) => q.id), ["category", "audience", "three_words", "feel", "trust", "where_available", "design_ideas"]);
  assert.deepEqual(contact.questions.map((q) => q.id), ["email"]);
  assert.equal(steppedForm(def), false, "a fold is not a step: the survey stays one scroll");
  const out = String(renderForm(def, { t }));
  assert.match(out, /<details class="section-fold"><summary>More about the audience and design \(optional\)<\/summary>/);
  assert.ok(out.indexOf('id="f-category"') > out.indexOf("<details"), "fold questions render inside the fold");
  assert.ok(out.indexOf('id="f-email"') > out.lastIndexOf("</details>"), "email renders after the fold, in its own section");
  assert.equal(publicDefinition(def).sections[1].fold, "More about the audience and design (optional)");
  const ok = validateAnswers(def, readRaw(def, { resource: "Fictional Pantry", importance: "Students ask for it", category: "financial", design_ideas: "Big type", email: "fan@example.org" }));
  assert.equal(ok.ok, true);
  assert.equal(ok.answers.design_ideas, "Big type", "a folded answer validates like any other");
});

test("the four pathway send labels live on the definitions", () => {
  assert.equal(load("resource-suggestion").submitLabel, "Send suggestion");
  assert.equal(load("resource-update").submitLabel, "Send update");
  assert.equal(load("resource-problem").submitLabel, "Report problem");
  assert.equal(load("referral-card-survey").submitLabel, "Share card idea");
});

test("a listing's report links name the consolidated route and the listing", () => {
  const ctx = makeContext({ site: {}, data: {}, text: textTable, today: DAY, builtPaths: ["/forms/resource-feedback/"] });
  const out = String(resourceCard({ id: "foodshare", name: "Fictional Pantry", categories: [], source: {} }, ctx, new Map()));
  assert.ok(out.includes("/forms/resource-feedback/?path=problem&amp;resource=foodshare"), out.slice(0, 400));
  assert.ok(out.includes("/forms/resource-feedback/?path=update&amp;resource=foodshare"));
});

test("the drawn route matrix: chooser, each pathway, and the legacy redirects", async () => {
  await fresh();
  const chooser = await (await get("/forms/resource-feedback/")).text();
  assert.match(chooser, /Help Improve Our Resources/);
  assert.match(chooser, /\/forms\/resource-feedback\/\?path=card/);
  assert.doesNotMatch(chooser, /data-form=/);
  const bogus = await (await get("/forms/resource-feedback/?path=bogus")).text();
  assert.match(bogus, /What would you like to do\?/, "an invalid path draws the chooser");
  const want = { suggest: ["resource-suggestion", "Send suggestion"], update: ["resource-update", "Send update"], problem: ["resource-problem", "Report problem"], card: ["referral-card-survey", "Share card idea"] };
  for (const [p, [key, send]] of Object.entries(want)) {
    const body = await (await get(`/forms/resource-feedback/?path=${p}`)).text();
    assert.ok(body.includes(`data-form="${key}"`), p);
    assert.ok(body.includes(send), p);
    assert.ok(body.includes("Change request type"), p);
  }
  const pre = await (await get("/forms/resource-feedback/?path=problem&resource=foodshare")).text();
  assert.match(pre, /<option value="foodshare" selected>/, "a valid id is pre-chosen on the drawn page");
  const bad = await (await get("/forms/resource-feedback/?path=problem&resource=not-a-resource")).text();
  assert.match(bad, /That listing is not on our current resource list/);
  assert.ok(!bad.includes("not-a-resource"), "the bad id is never rendered");
  for (const [from, to] of [["/forms/resource-suggestion/", "/forms/resource-feedback/?path=suggest"], ["/forms/resource-update/", "/forms/resource-feedback/?path=update"], ["/forms/resource-problem/?resource=foodshare", "/forms/resource-feedback/?path=problem&resource=foodshare"], ["/forms/referral-card-survey/", "/forms/resource-feedback/?path=card"]]) {
    const res = await get(from);
    assert.equal(res.status, 301, from);
    assert.equal(res.headers.get("location"), to, from);
  }
});

test("a pathway whose form is switched off draws its closed message, and the survey still submits all eleven answers when open", async () => {
  await fresh();
  await setSwitch("resource-problem", "closed", "fictional");
  const closed = await (await get("/forms/resource-feedback/?path=problem")).text();
  assert.match(closed.replace(/<[^>]+>/g, ""), /Email problems with a resource to directors@badgersupports\.org\./, "the form's own closed message stands in place of the form");
  assert.doesNotMatch(closed, /data-form="resource-problem"/, "no form is drawn while its switch is off");
  assert.match(closed, /Report a Problem/, "the pathway stage still stands");
  const res = await handle(post("/api/forms/referral-card-survey/submit", { _form: "referral-card-survey", _version: "1", _key: "rf-fixture-1", resource: "Fictional Pantry", importance: "Students ask for it", most_visible: ["when_where"], category: "financial", audience: ["first_year"], three_words: "Calm, clear, near", feel: ["calm"], trust: "Peer-led", where_available: ["libraries"], design_ideas: "Big type", email: "fan@example.org" }), { ip: "198.51.100.20" });
  assert.equal(res.status, 200, await res.clone().text().catch(() => ""));
  const row = await one("SELECT answers FROM submissions WHERE form_key='referral-card-survey'");
  assert.equal(row.answers.design_ideas, "Big type");
  assert.equal(row.answers.email, "fan@example.org");
  assert.equal(Object.keys(row.answers).length, 11, "all eleven answers are stored");
});
