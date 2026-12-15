/* The intake API, end to end through the router, against a fresh PGlite database. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle, ROUTES, TIERS } from "../netlify/lib/router.mjs";
import { many, one, q } from "../netlify/lib/db.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const get = (path) => new Request(ORIGIN + path, { headers: { accept: "application/json" } });

test("a valid request is stored once, with its onward work in the outbox", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0001-aaaa" })), ip());
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(body.ref, /^WR-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  const sub = await one("SELECT * FROM submissions WHERE ref = $1", [body.ref]);
  assert.equal(sub.answers.affiliation, "Example Hall Council");
  assert.equal(sub.anonymous, false);
  const out = await many("SELECT kind, state FROM outbox ORDER BY id");
  // The workshop request also queues its notice to Programs (workflow.notify, 11 Nov 2026), held
  // until the sender is verified, as a receipt would be.
  assert.deepEqual(out.map((o) => `${o.kind}:${o.state}`), ["connect.ingest:pending", "sheets.backup:pending", "mail.notify:held"]);
});

test("a receipt is queued only where it is switched on, and held until the sender is verified", async () => {
  await freshServer();
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const withReceipt = structuredClone(serverContent().forms["workshop-request"]);
  withReceipt.workflow = { ...withReceipt.workflow, receipt: "on" };
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": withReceipt } });
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0006-ffff" })), ip());
  assert.equal(res.status, 200);
  const held = await one("SELECT state, hold_reason FROM outbox WHERE kind = 'mail.receipt'");
  assert.deepEqual({ ...held }, { state: "held", hold_reason: "sender-unverified" });
});

test("pressing Send twice, or again after a lost reply, is one submission", async () => {
  await freshServer();
  const a = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0002-bbbb" })), ip())).json();
  const b = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0002-bbbb" })), ip())).json();
  assert.equal(a.ref, b.ref);
  // Without JavaScript there is no key: the same answers on the same day are the same submission.
  const c = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip());
  const d = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip());
  assert.equal(c.status, 200);
  assert.equal(d.status, 200);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 2);
});

test("a form closed while a tab is open refuses the send and gives the answers back", async () => {
  await freshServer();
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request', 'closed', 'test')");
  const state = await (await handle(get("/api/forms/workshop-request/state"), ip())).json();
  assert.equal(state.state, "closed");
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0003-cccc" })), ip());
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "form.closed");
  const html = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip())).text();
  assert.match(html, /This form has closed/);
  assert.match(html, /Example Hall Council/, "the no-JavaScript reply shows what they wrote");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 0);
});

test("an application with no questions cannot be switched open", async () => {
  await freshServer();
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const emptied = structuredClone(serverContent().forms["staff-application"]);
  for (const s of emptied.sections) s.questions = [];
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "staff-application": emptied } });
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('staff-application', 'open', 'test')");
  const state = await (await handle(get("/api/forms/staff-application/state"), ip())).json();
  assert.equal(state.state, "closed");
});

test("a form updated while open: the send is checked against the new questions", async () => {
  await freshServer();
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const before = serverContent().forms["workshop-request"];
  const v2 = structuredClone(before);
  v2.version = 2;
  v2.sections[0].questions.push({ id: "pronouns", type: "short", label: "Your pronouns", required: true });
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('workshop-request', $1, $2::jsonb, 'test') ON CONFLICT (form_key, version) DO NOTHING", [before.version, JSON.stringify(before)]);
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": v2 } });
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0004-dddd" })), ip());
  const body = await res.json();
  assert.equal(res.status, 422);
  assert.equal(body.version, 2);
  assert.deepEqual(Object.keys(body.errors), ["pronouns"]);
  const html = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip())).text();
  assert.match(html, /This form was updated while it was open/);
  assert.match(html, /value="Avery Example"/, "the answers already given are kept");
});

test("a higher version in the archive no longer decides the live form: the shipped file governs", async () => {
  await freshServer();
  const { serverContent } = await import("../netlify/lib/content.mjs");
  const archived = structuredClone(serverContent().forms["workshop-request"]);
  archived.version = 99;
  archived.sections = [];
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('workshop-request', 99, $1::jsonb, 'test')", [JSON.stringify(archived)]);
  const state = await (await handle(get("/api/forms/workshop-request/state"), ip())).json();
  assert.equal(state.version, 1, "the shipped file's version, not the archive's higher one");
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0010-aaaa" })), ip());
  assert.equal(res.status, 200, "the send is checked against the shipped questions");
});

/* WORK.md item 1b. A version 2 of the workshop form, arriving while a version 1 page is open.
   A new version now arrives the way it does on the live site: the site republished with the
   changed file (the useContent swap stands in for the republish). The version the open page
   holds is archived first — form_versions keeps the versions a form has had, so a send can
   still be read against the questions its page asked. */
async function publishWorkshop(change) {
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const before = serverContent().forms["workshop-request"];
  const v2 = structuredClone(before);
  v2.version = 2;
  change(v2);
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('workshop-request', $1, $2::jsonb, 'test') ON CONFLICT (form_key, version) DO NOTHING", [before.version, JSON.stringify(before)]);
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": v2 } });
  return v2;
}
const questionsOf = (def, sectionId) => def.sections.find((s) => s.id === sectionId).questions;

test("a new required question: the reply carries the form as it stands, with the answers kept and the new question marked", async () => {
  await freshServer();
  await publishWorkshop((d) => questionsOf(d, "about_you").push({ id: "pronouns", type: "short", label: "Your pronouns", required: true }));
  const body = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0101-aaaa" })), ip(11))).json();
  assert.equal(body.version, 2);
  assert.equal(typeof body.form, "string", "the page cannot mark a question it has never heard of");
  assert.match(body.form, /data-version="2"/);
  assert.match(body.form, /name="_version" value="2"/);
  assert.match(body.form, /name="_key" value="k-0101-aaaa"/, "the same submission when Send is pressed again");
  assert.match(body.form, /This form was updated while it was open/);
  assert.match(body.form, /<a href="#f-pronouns">/, "the summary links to the new question");
  assert.match(body.form, /name="pronouns"[^>]*aria-invalid="true"/);
  assert.match(body.form, /value="Avery Example"/);
  assert.match(body.form, /Example Hall lounge/);
  assert.doesNotMatch(body.form, /no longer asks/, "nothing was left behind");
  const again = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0101-aaaa", _version: "2", pronouns: "they/them" })), ip(11));
  assert.equal(again.status, 200);
  const sub = await one("SELECT form_version, version_seen, answers FROM submissions");
  assert.deepEqual([sub.form_version, sub.version_seen, sub.answers.pronouns], [2, 2, "they/them"]);
});

test("a mistake on an unchanged form: the reply is the errors alone, and the page marks them itself", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ email: "nope" })), ip(12));
  const body = await res.json();
  assert.equal(res.status, 422);
  assert.deepEqual(Object.keys(body.errors), ["email"]);
  assert.equal("form" in body, false);
});

test("a renamed question: a new label keeps the answer; a new id asks again and gives back the old answer", async () => {
  await freshServer();
  await publishWorkshop((d) => { questionsOf(d, "about_you").find((x) => x.id === "affiliation").label = "Your group or organization"; });
  const kept = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0102-aaaa" })), ip(13));
  assert.equal(kept.status, 200, "the id is the question; its words can change");
  assert.equal((await one("SELECT answers FROM submissions")).answers.affiliation, "Example Hall Council");

  await freshServer();
  await publishWorkshop((d) => { Object.assign(questionsOf(d, "about_you").find((x) => x.id === "affiliation"), { id: "organisation", label: "Your organisation" }); });
  const body = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0103-aaaa" })), ip(13))).json();
  assert.deepEqual(Object.keys(body.errors), ["organisation"]);
  assert.match(body.form, /name="organisation"[^>]*aria-invalid="true"/);
  assert.match(body.form, /questions the form no longer asks/);
  assert.match(body.form, /<dt>Organization or group affiliation<\/dt><dd>Example Hall Council<\/dd>/, "the old answer is shown to copy, not sent");
  const html = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip(13))).text();
  assert.match(html, /<dd>Example Hall Council<\/dd>/, "the same without JavaScript");
});

test("a retired question: the send is accepted under the new version, without that answer, and says what the page had", async () => {
  await freshServer();
  await publishWorkshop((d) => { const qs = questionsOf(d, "notes"); qs.splice(qs.findIndex((x) => x.id === "group_notes"), 1); });
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0104-aaaa" })), ip(14));
  assert.equal(res.status, 200);
  const sub = await one("SELECT form_version, version_seen, answers FROM submissions");
  assert.deepEqual([sub.form_version, sub.version_seen], [2, 1]);
  assert.equal("group_notes" in sub.answers, false);
  assert.equal(sub.answers.access_needs, "None known.");
});

test("a new question shown only for one answer: asked when that answer is given, not otherwise", async () => {
  await freshServer();
  await publishWorkshop((d) => questionsOf(d, "when_where").push({ id: "screen_size", type: "short", label: "How big is the screen?", required: true, showIf: { question: "projection", equals: "yes" } }));
  const asked = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0105-aaaa", projection: "yes" })), ip(15))).json();
  assert.deepEqual(Object.keys(asked.errors), ["screen_size"]);
  assert.match(asked.form, /name="screen_size"/);
  const notAsked = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0106-aaaa", projection: "no" })), ip(15));
  assert.equal(notAsked.status, 200);
});

test("answers sent under version 1 stay as they were sent once version 2 is published, and Connect still receives them read with version 1", async () => {
  await freshServer();
  await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-0107-aaaa" })), ip(16));
  const before = await one("SELECT form_version, answers FROM submissions");
  await publishWorkshop((d) => {
    const qs = questionsOf(d, "notes");
    qs.splice(qs.findIndex((x) => x.id === "group_notes"), 1);
    questionsOf(d, "about_you").find((x) => x.id === "affiliation").label = "Your group or organization";
  });
  const after = await one("SELECT form_version, answers FROM submissions");
  assert.deepEqual(after, before);
  const { definitionFor, ingestPayload } = await import("../netlify/lib/deliver.mjs");
  const sub = await one("SELECT * FROM submissions");
  const payload = ingestPayload(sub, await definitionFor("workshop-request", sub.form_version));
  assert.ok(JSON.stringify(payload.answers).includes("First workshop for the group."), "the retired question's answer still reaches Connect, read with the version it was sent under");
});

test("an anonymous form keeps no connection data, and answers from a hidden branch are dropped", async () => {
  await freshServer();
  // craft_activity's choices are generated at build time from the craft nights list
  // (ops/craft-options.mjs); in the fixture build its newest choice is painting_night.
  const res = await handle(post("/api/forms/programming-feedback/submit", {
    _form: "programming-feedback", _version: "1", _key: "k-0005-eeee",
    category: "craft", craft_activity: "painting_night", craft_enjoyed: "Calm room.", ws_learned: "not shown to them",
  }), ip());
  assert.equal(res.status, 200);
  const sub = await one("SELECT anonymous, answers FROM submissions");
  assert.equal(sub.anonymous, true);
  assert.equal(sub.answers.ws_learned, undefined);
  const cols = (await many("SELECT column_name FROM information_schema.columns WHERE table_name = 'submissions'")).map((r) => r.column_name);
  for (const c of cols) assert.doesNotMatch(c, /ip|agent|address|connection/i);
});

test("the trap field is told yes and nothing is kept", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _website: "http://spam.example" })), ip());
  assert.equal(res.status, 200);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 0);
});

test("a no-JavaScript send with mistakes comes back as the form, marked, with every answer kept", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ email: "nope", attendees: "" }), { json: false }), ip());
  const html = await res.text();
  assert.equal(res.status, 422);
  assert.match(html, /Unable to send yet/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /value="Example Hall Council"/);
  assert.match(html, /Content-Security|<link rel="stylesheet"/);
});

test("posts from another site are refused; one connection is rate-limited", async () => {
  await freshServer();
  const cross = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { origin: "https://elsewhere.example" }), ip());
  assert.equal(cross.status, 403);
  let last;
  for (let i = 0; i < 41; i++) last = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: `k-rate-${String(i).padStart(4, "0")}`, group_notes: `Made-up ${i}.` })), ip(9));
  assert.equal(last.status, 429);
  const other = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-rate-other" })), ip(10));
  assert.equal(other.status, 200, "another connection is unaffected");
});

/* ------------------------------------------------------------------ crawlers and abuse (X3), fixture */

const send = (n, { ctx = ip(9), headers = {} } = {}) => handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: `k-x3-${String(n).padStart(4, "0")}`, group_notes: `Made-up request ${n}.` }), { headers }), ctx);

test("abuse: a forged forwarding header buys no fresh limit; only the platform's own address counts", async () => {
  await freshServer();
  let last;
  // no address from the platform: every request counts as one, whatever it claims to be
  for (let i = 0; i < 41; i++) last = await send(i, { ctx: {}, headers: { "x-nf-client-connection-ip": `203.0.113.${i}`, "x-forwarded-for": `198.51.100.${i}`, "user-agent": `Made-up crawler ${i}`, from: `bot${i}@example.org` } });
  assert.equal(last.status, 429, "41 sends with 41 made-up addresses are one connection's 41");
});

test("abuse: a class behind one campus address can all send the form in an hour; a burst past that is refused", async () => {
  await freshServer();
  for (let i = 0; i < 30; i++) assert.equal((await send(i)).status, 200, `classmate ${i + 1}`);
  for (let i = 30; i < 40; i++) await send(i);
  const refused = await send(40);
  assert.equal(refused.status, 429);
  assert.equal((await send(41, { ctx: ip(10) })).status, 200, "another address is unaffected");
});

test("abuse: a refusal says when to try again and nothing more, with or without JavaScript", async () => {
  await freshServer();
  for (let i = 0; i < 40; i++) await send(i);
  const res = await send(40);
  assert.equal(res.status, 429);
  const wait = Number(res.headers.get("retry-after"));
  assert.ok(Number.isInteger(wait) && wait >= 1 && wait <= 3600, `retry-after ${res.headers.get("retry-after")}`);
  const refused = await res.json();
  assert.deepEqual(Object.keys(refused).sort(), ["error", "ok", "reference"], "the refusal and its error reference, nothing more");
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "rate.limited");
  assert.match(refused.reference, /^E501 · [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  const page = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-x3-page" }), { json: false }), ip(9));
  assert.equal(page.status, 429);
  assert.ok(Number(page.headers.get("retry-after")) >= 1);
});

test("abuse: a form's open-or-closed state is held by the CDN for a minute, and no query string asks past it", async () => {
  await freshServer();
  const res = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state`, { headers: { accept: "application/json" } }), ip());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("netlify-cdn-cache-control"), "public, s-maxage=60");
  assert.equal(res.headers.get("cache-control"), "no-store", "the browser asks each time; the CDN answers");
  const busted = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state?t=123`, { headers: { accept: "application/json" } }), ip());
  assert.deepEqual([busted.status, (await busted.json()).error], [400, "query.refused"]);
});

test("abuse: what must keep working does — a script with no Origin, the sign-in return, other forms", async () => {
  await freshServer();
  for (let i = 0; i < 41; i++) await send(i);
  // a signed service call has no browser Origin; it meets the limits and the checks like anyone, and is not refused for it
  const noOrigin = await handle(new Request(`${ORIGIN}/api/mood`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ mood: "finding_calm" }) }), ip(9));
  assert.equal(noOrigin.status, 200);
  // the sign-in return has its own budget, untouched by the form's
  const back = await handle(new Request(`${ORIGIN}/api/auth/callback?state=x&code=y`, { headers: { accept: "text/html" } }), ip(9));
  assert.notEqual(back.status, 429);
  const feedback = await handle(post("/api/forms/programming-feedback/submit", { _form: "programming-feedback", _version: "1" }), ip(9));
  assert.notEqual(feedback.status, 429, "another form's budget is its own");
});

test("every route declares a tier, and every staff route refuses while sign-in does not exist", async () => {
  await freshServer();
  for (const r of ROUTES) assert.ok(TIERS.has(r.tier), r.name);
  for (const path of ["/api/staff/", "/api/staff/anything"]) {
    const res = await handle(new Request(ORIGIN + path), ip());
    assert.equal(res.status, 401, path);
  }
});

test("a mood tap adds one to today's count and records nothing about who tapped", async () => {
  await freshServer();
  const res = await handle(post("/api/mood", { mood: "finding_calm" }), ip());
  const body = await res.json();
  assert.equal(body.total, 1);
  assert.equal(body.counts.find((c) => c.id === "finding_calm").n, 1);
  assert.ok(body.message.length > 0);
  const bad = await handle(post("/api/mood", { mood: "ecstatic" }), ip());
  assert.equal(bad.status, 400);
  const cols = (await many("SELECT column_name FROM information_schema.columns WHERE table_name = 'mood_daily'")).map((r) => r.column_name).sort();
  assert.deepEqual(cols, ["day", "mood", "n"]);
  const page = await handle(post("/api/mood", { mood: "thriving" }, { json: false }), ip());
  assert.match(await page.text(), /Thanks for Checking In/);
});

test("with no database configured the API fails closed", async () => {
  const { useAdapter } = await import("../netlify/lib/db.mjs");
  const saved = process.env.LOCAL_DB;
  delete process.env.LOCAL_DB;
  const missing = Object.assign(new Error("No database is configured."), { code: "config.missing" });
  useAdapter({ query: async () => { throw missing; }, transaction: async () => { throw missing; } });
  const res = await handle(get("/api/forms/workshop-request/state"), ip());
  assert.equal(res.status, 503);
  process.env.LOCAL_DB = saved;
});
