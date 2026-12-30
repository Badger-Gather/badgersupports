/* Program requesting (owner, 23 Nov 2026): the coming-soon line on a program page with nothing
   scheduled, and the per-program switch that hides the page and takes the program off the request
   forms. Built once from the shipped fixtures (whose only events are the peer groups' weekly
   ones, so the workshop, craft and dogs pages are always in their nothing-scheduled state, and
   the peer page always has a group coming), then asked through the pages function and the router
   as a browser and the staff page would. Every person here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { freshPglite, useAdapter, q } from "../netlify/lib/db.mjs";
import { useStore, memoryStore, purged, usePurger, noteGet } from "../netlify/lib/published.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { submit, setSwitch, currentForm } from "../netlify/lib/intake.mjs";
import { saveFormSettings } from "../netlify/lib/form-settings.mjs";
import { programsForStaff, setProgramState } from "../netlify/lib/programs.mjs";
import { composeSite, hidePrograms } from "../src/render/site.mjs";
import { withoutProgramOptions } from "../src/shared/programs.mjs";
import { makeContext } from "../src/render/context.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { workshopAnswers, post, ORIGIN } from "./helpers.mjs";

const OUT = path.join(ROOT, "local", "test-build-programs");
await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-12-15" });
const SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server", "server.json"), "utf8"));
const WHEN = { today: "2026-12-15", now: Date.parse("2026-12-15T17:00:00Z") };

/* Each case starts from the built content, a fresh database (so no program is switched off
   unless the case switches it), and an empty published store. */
async function given() {
  process.env.LOCAL_DB = "pglite";
  useAdapter(await freshPglite());
  useContent(SERVER);
  useDist(OUT);
  useStore(memoryStore());
  useConnect(null);
}

const get = (p) => handlePage(new Request(ORIGIN + p), WHEN);
const body = async (res) => res.text();

test("a workshop page with nothing scheduled offers the coming-soon line and a way to ask", async () => {
  await given();
  const res = await get("/initiatives/housing-hub/");
  assert.equal(res.status, 200);
  const page = await body(res);
  assert.match(page, /More Workshops Coming Soon!/);
  assert.match(page, /Request This Workshop/);
  assert.match(page, /href="\/forms\/workshop-request\/\?topic=housing"/);
  assert.doesNotMatch(page, /Nothing is scheduled yet\./);
  // The hero's photos are of a Navigating Housing workshop itself.
  assert.match(page, /Students filling the seats of a lecture hall before the Navigating Housing workshop/);
});

test("craft nights and dogs on call get their own coming-soon lines", async () => {
  await given();
  const craft = await body(await get("/join/craft-nights/"));
  assert.match(craft, /More Craft Nights Coming Soon!/);
  assert.match(craft, /Suggest a Craft Night/);
  const dogs = await body(await get("/initiatives/dogs-on-call/"));
  assert.match(dogs, /More Visits Coming Soon!/);
  assert.doesNotMatch(dogs, /Nothing is scheduled yet\./);
});

test("a program with something scheduled keeps showing the schedule", async () => {
  await given();
  const peer = await body(await get("/join/peer-support-groups/"));
  assert.doesNotMatch(peer, /More Groups Coming Soon!/);
  assert.doesNotMatch(peer, /No upcoming peer support group is listed/);
});

test("the peer page's empty state, drawn with no groups at all, offers the coming-soon line and a way to ask", async () => {
  await given();
  const composed = composeSite(SERVER.render);
  const ctx = makeContext({
    site: composed.site, media: SERVER.media, builtPaths: composed.builtPaths, routes: SERVER.routes,
    data: { ...composed.data, events: { recurring: [], events: [] }, eventsState: null },
    text: composed.text, today: "2026-12-15", now: WHEN.now, assets: SERVER.assets,
  });
  const page = JSON.parse(fs.readFileSync(path.join(ROOT, "content/pages/peer-support-groups.json"), "utf8"));
  const block = page.blocks.find((b) => b.type === "program" && b.upcoming);
  const out = String(renderBlock(block, ctx));
  assert.match(out, /More Groups Coming Soon!/);
  assert.match(out, /Request a Peer Support Group/);
  assert.match(out, /href="\/forms\/program-request\/\?topic=peer_support_group"/);
});

test("every program takes requests until a director switches it off", async () => {
  await given();
  const programs = await programsForStaff();
  assert.deepEqual(programs.map((p) => p.key), ["housing", "workshops", "peer", "craft", "training", "dogs"]);
  assert.ok(programs.every((p) => p.requesting));
});

test("a program switched off loses its pages, its search entries and its form choices; the others keep theirs", async () => {
  await given();
  await setProgramState("housing", "off", "test-director");

  assert.equal((await get("/initiatives/housing-hub/")).status, 404);
  assert.equal((await get("/join/request-a-workshop/behind-the-workshop/navigating-housing/")).status, 404);
  assert.equal((await get("/join/craft-nights/")).status, 200);

  const index = await (await get("/search-index.json")).json();
  const paths = index.pages.map((e) => e.path);
  assert.ok(!paths.includes("/initiatives/housing-hub/"), "the housing page leaves the search index");
  assert.ok(paths.includes("/join/craft-nights/"), "other pages stay in the search index");

  const form = await body(await get("/forms/workshop-request/"));
  assert.ok(!form.includes('value="housing"'), "the housing choice leaves the workshop form");
  assert.ok(form.includes('value="support_network"'), "the other workshop choices stay");
  assert.equal((await get("/forms/workshop-request/?topic=housing")).status, 404, "the program's own form address answers as its hidden page does");
  assert.equal((await get("/forms/workshop-request/?topic=stress_self_care")).status, 200);

  const refused = await submit("workshop-request", workshopAnswers({ topics: ["housing"] }));
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "answers.invalid");
  const accepted = await submit("workshop-request", workshopAnswers({ topics: ["stress_self_care"] }));
  assert.equal(accepted.ok, true);
});

test("switching a program back on restores its page and its form choice", async () => {
  await given();
  await setProgramState("housing", "off", "test-director");
  assert.equal((await get("/initiatives/housing-hub/")).status, 404);
  await setProgramState("housing", "on", "test-director");
  assert.equal((await get("/initiatives/housing-hub/")).status, 200);
  const accepted = await submit("workshop-request", workshopAnswers({ topics: ["housing"] }));
  assert.equal(accepted.ok, true);
});

test("hiding a program leaves the composed site it was given untouched", async () => {
  await given();
  const site = composeSite(SERVER.render);
  const hidden = hidePrograms(site, new Set(["housing"]));
  assert.ok(site.pages.some((p) => p.id === "pg-housing-hub"), "the cached site keeps the page");
  assert.ok(!hidden.pages.some((p) => p.id === "pg-housing-hub"), "the hidden copy drops it");
  assert.deepEqual(hidden.moves.get("/initiatives/housing-hub"), { to: null, page: "pg-housing-hub" });
  assert.ok(!hidden.builtPaths.includes("/initiatives/housing-hub/"));
  const hrefs = [];
  const walk = (items) => items.forEach((i) => { if (i.href) hrefs.push(i.href); if (i.children) walk(i.children); });
  walk(hidden.site.nav);
  assert.ok(!hrefs.some((h) => h.includes("housing-hub")), "the menu drops the hidden page");
});

test("taking a program's choices off a form leaves the form's other choices and the form itself alone", async () => {
  const { loadContent } = await import("../ops/build.mjs");
  const def = loadContent({}).forms["workshop-request"];
  const topics = (d) => d.sections.flatMap((s) => s.questions).find((x) => x.id === "topics").options.map((o) => o.id);
  assert.ok(topics(def).includes("housing"));
  const cut = withoutProgramOptions(def, new Set(["housing"]));
  assert.deepEqual(topics(cut), ["support_network", "stress_self_care", "self_advocacy"]);
  assert.ok(topics(def).includes("housing"), "the definition it was given is unchanged");
  assert.equal(withoutProgramOptions(def, new Set()), def, "nothing off, the same definition");
});

/* A staff session made directly in the database, as finishSignIn would leave it. */
async function staffSession(scopes) {
  const id = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(id).digest("hex");
  await q(`INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method)
           VALUES ($1, $2, $3, $4::jsonb, now() + interval '8 hours', 'password')`,
    [hash, "test-director", "Robin Example", JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}

test("the staff page lists the programs, and switching one off takes a publisher and a second yes", async () => {
  await given();
  const cookie = await staffSession(["site.publish"]);
  const list = await handle(new Request(`${ORIGIN}/api/staff/programs`, { headers: { cookie, accept: "application/json" } }), { ip: "203.0.113.1" });
  assert.equal(list.status, 200);
  const listed = await list.json();
  assert.equal(listed.canSwitch, true);
  assert.equal(listed.programs.length, 6);
  assert.ok(listed.programs.every((p) => p.requesting));

  const noConfirm = await handle(post("/api/staff/programs/housing/switch", { state: "off" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(noConfirm.status, 409, "turning off without the second yes is refused");
  const off = await handle(post("/api/staff/programs/housing/switch", { state: "off", confirm: "housing" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).programs.find((p) => p.key === "housing").requesting, false);
  assert.equal((await get("/initiatives/housing-hub/")).status, 404, "the switch the staff page made hides the page");

  const unknown = await handle(post("/api/staff/programs/nope/switch", { state: "off", confirm: "nope" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(unknown.status, 404);
});

/* DS-21 (Q-1497): switching a program is a publish-level act, so it passes the publish gate
   (staff.mjs publishCheck) like the pages and export routes do — Connect's word now, and an
   authentication within PUBLISH_FRESH_MINUTES. A publisher whose authentication is eleven
   minutes old is refused auth.fresh and nothing switches. */
async function staleStaffSession(scopes) {
  const id = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(id).digest("hex");
  await q(`INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method, auth_at)
           VALUES ($1, $2, $3, $4::jsonb, now() + interval '8 hours', 'password', now() - interval '11 minutes')`,
    [hash, "test-director", "Robin Example", JSON.stringify(scopes)]);
  return `bss_staff=${id}`;
}

test("switching a program runs the publisher session check: a stale authentication is refused and nothing switches (DS-21)", async () => {
  await given();
  const cookie = await staleStaffSession(["site.publish"]);
  const move = await handle(post("/api/staff/programs/housing/switch", { state: "off", confirm: "housing" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(move.status, 403);
  assert.equal((await move.json()).error, "auth.fresh");
  assert.ok((await programsForStaff()).every((p) => p.requesting), "nothing was switched");
});

test("someone who cannot publish can see the switches but not move them", async () => {
  await given();
  const cookie = await staffSession(["site.edit"]);
  const list = await handle(new Request(`${ORIGIN}/api/staff/programs`, { headers: { cookie, accept: "application/json" } }), { ip: "203.0.113.1" });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).canSwitch, false);
  const move = await handle(post("/api/staff/programs/housing/switch", { state: "off", confirm: "housing" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(move.status, 403);
  assert.ok((await programsForStaff()).every((p) => p.requesting), "nothing was switched");
});

/* The combined view (combine audit candidate 8, 3 Dec 2026): the programs answer carries each
   program's request forms beside its switch, so the two layers can be read in one place. */
const programsAnswer = async (cookie) => {
  const list = await handle(new Request(`${ORIGIN}/api/staff/programs`, { headers: { cookie, accept: "application/json" } }), { ip: "203.0.113.1" });
  assert.equal(list.status, 200);
  return (await list.json()).programs;
};

test("the programs answer carries the request forms' state beside each program's switch", async () => {
  await given();
  const cookie = await staffSession(["site.publish", "forms.read:*", "forms.switch:*"]);
  let programs = await programsAnswer(cookie);
  const housing = programs.find((p) => p.key === "housing");
  assert.equal(housing.requesting, true);
  assert.equal(housing.forms.length, 1);
  assert.equal(housing.forms[0].key, "workshop-request");
  assert.equal(housing.forms[0].title, "Request a Workshop");
  assert.equal(housing.forms[0].state, "open");
  /* A program no form carries its choices on has no form layer to show. */
  const craft = programs.find((p) => p.key === "craft");
  assert.equal(craft.forms, undefined);
  assert.equal(craft.formsHidden, undefined);

  /* The form closes behind the program's back: the programs answer says so, so the Programs
     view no longer shows Requesting On alone. */
  await setSwitch("workshop-request", "closed", "test-director");
  programs = await programsAnswer(cookie);
  const behind = programs.find((p) => p.key === "housing");
  assert.equal(behind.requesting, true);
  assert.equal(behind.forms[0].state, "closed");
  assert.equal(behind.forms[0].stateReason, "manual");

  /* A window set on the other request form rides along for a reader who may switch that form. */
  await setSwitch("program-request", "open", "test-director");
  await saveFormSettings("program-request", { version: 0, opensAt: "2027-01-05T09:00", closesAt: "2027-03-01T17:00", deadline: "", googleFormUrl: "" }, "test-director");
  /* The programs route reads each form through the default clock of currentForm,
     which is Date.now: pin it to WHEN (before the saved opening), the way the page
     draws in this file are pinned, so the scheduled state below holds on any run date. */
  const realNow = Date.now; Date.now = () => WHEN.now;
  try { programs = await programsAnswer(cookie); } finally { Date.now = realNow; }
  const peer = programs.find((p) => p.key === "peer");
  assert.equal(peer.forms[0].state, "closed");
  assert.equal(peer.forms[0].stateReason, "scheduled");
  assert.equal(peer.forms[0].opensAt, "2027-01-05T09:00");
  assert.equal(peer.forms[0].closesAt, "2027-03-01T17:00");
  assert.equal(peer.forms[0].googleForm, false);
});

test("the programs answer names a program's forms only for a reader the forms view would show them to", async () => {
  await given();
  /* A publisher with no forms scopes: the layer is marked hidden, never guessed at. */
  const publisherOnly = await staffSession(["site.publish"]);
  const blind = (await programsAnswer(publisherOnly)).find((p) => p.key === "housing");
  assert.equal(blind.forms, undefined);
  assert.equal(blind.formsHidden, true);

  /* A reader of the form sees its state, but not the window the switch scopes govern. */
  const reader = await staffSession(["site.publish", "forms.read:workshop-request"]);
  const seen = (await programsAnswer(reader)).find((p) => p.key === "housing");
  assert.equal(seen.forms.length, 1);
  assert.equal(seen.forms[0].state, "open");
  assert.equal(seen.forms[0].opensAt, undefined);
  assert.equal(seen.forms[0].googleForm, undefined);
});

test("switching a program off clears the search-index tag and rebuilds the index (Q-1486, T14-6)", async () => {
  await given();
  const cookie = await staffSession(["site.publish"]);
  const before = purged().length;
  const off = await handle(post("/api/staff/programs/housing/switch", { state: "off", confirm: "housing" }, { headers: { cookie } }), { ip: "203.0.113.1" });
  assert.equal(off.status, 200);
  const body = await off.json();
  assert.equal(body.purgeError, undefined);
  assert.equal(body.searchIndexError, undefined, "the index was rebuilt for the switch");
  assert.ok(purged().slice(before).includes("search-index"), "the cached search index is cleared when a program goes off");
});

test("P19-27/28/29: Refresh invalidates the held catalogues before rebuilding the index, reports a failed invalidation, and clears the Resources data tag", async () => {
  const src = fs.readFileSync(new URL("../netlify/lib/router.mjs", import.meta.url), "utf8");
  const route = src.slice(src.indexOf("async function refreshRoute"), src.indexOf("const editsPages"));
  assert.ok(route.indexOf("forgetSharedEverywhere") > -1 && route.indexOf("forgetSharedEverywhere") < route.indexOf("refreshSearchIndex"), "the catalogues are forgotten before the index rebuild reads them");
  assert.match(route, /\["page", "events", "resources-data"\]/, "the Resources data tag is cleared with the page tags");
  await given();
  const cookie = await staffSession(["site.edit"]);
  const was = console.error; console.error = () => {};
  try {
    const before = purged().length;
    const ok = await (await handle(post("/api/staff/refresh", {}, { headers: { cookie } }), { ip: "203.0.113.1" })).json();
    assert.equal(ok.sharedError, undefined);
    assert.ok(purged().slice(before).includes("resources-data"), "a completed refresh clears the Resources data tag");
    await q("DELETE FROM rate_limits");
    const base = memoryStore();
    useStore({ kind: "forget-flaky", get: (k) => base.get(k), set: (k, v) => (k === "notes/public-content-forgotten" ? Promise.reject(Object.assign(new Error("note down"), { code: "note.unavailable" })) : base.set(k, v)) });
    const r = await (await handle(post("/api/staff/refresh", {}, { headers: { cookie } }), { ip: "203.0.113.1" })).json();
    assert.equal(r.sharedError, "note.unavailable", "a failed catalogue invalidation is reported in the reply");
    assert.equal(await noteGet("last-refresh"), null, "and the refresh is not recorded as completed");
  } finally { console.error = was; }
});

test("with every program behind its topics question off, the workshop form closes instead of standing open and unsubmittable", async () => {
  await given();
  await setProgramState("housing", "off", "test-director");
  const oneOff = await currentForm("workshop-request");
  assert.equal(oneOff.state, "open", "one program off leaves the other program's choices, and the form open");
  await setProgramState("workshops", "off", "test-director");
  const bothOff = await currentForm("workshop-request");
  assert.deepEqual([bothOff.state, bothOff.stateReason], ["closed", "unavailable"],
    "both off: the required topics question has no choice left, so the form closes as unavailable rather than refusing every send");
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-both-off" })), { ip: "203.0.113.9" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "form.closed", "a send to the closed form is refused as closed, not as an unanswerable question");
});

test("Refresh now records last-refresh only after a completed refresh, and a failed note write is reported (Q-1486, T14-7)", async () => {
  await given();
  const cookie = await staffSession(["site.edit"]);
  const was = console.error; console.error = () => {};
  try {
    usePurger(async () => { throw Object.assign(new Error("purge down"), { code: "purge.unavailable" }); });
    try {
      const r = await (await handle(post("/api/staff/refresh", {}, { headers: { cookie } }), { ip: "203.0.113.1" })).json();
      assert.equal(r.purgeError, "purge.unavailable");
      assert.equal(await noteGet("last-refresh"), null, "an incomplete refresh is not recorded as the last refresh");
    } finally { usePurger(null); }
    await q("DELETE FROM rate_limits");
    const base = memoryStore();
    useStore({ kind: "note-flaky", get: (k) => base.get(k), set: (k, v) => (k === "notes/last-refresh" ? Promise.reject(Object.assign(new Error("note down"), { code: "note.unavailable" })) : base.set(k, v)) });
    const r2 = await (await handle(post("/api/staff/refresh", {}, { headers: { cookie } }), { ip: "203.0.113.1" })).json();
    assert.equal(r2.noteError, "note.unavailable", "a failed last-refresh write is reported in the reply");
    assert.equal(await noteGet("last-refresh"), null);
  } finally { console.error = was; }
});
