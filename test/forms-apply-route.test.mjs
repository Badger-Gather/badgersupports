/* The consolidated application route (/forms/apply/) and the recommendation letter's
   retirement: the availability matrix the route resolves from the two existing forms'
   effective states, the legacy redirects, and a retirement no switch can undo. Nobody in
   this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { freshPglite, useAdapter, many, q } from "../netlify/lib/db.mjs";
import { useContent, serverContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { currentForm, setSwitch } from "../netlify/lib/intake.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { forgetShared } from "../netlify/lib/live-content.mjs";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { makeContext } from "../src/render/context.mjs";
import { renderBlock } from "../src/render/registry.mjs";
import { formPreviewPages } from "../src/render/blocks/form.mjs";
import { resolveText, makeT } from "../src/shared/text.mjs";
import { applyTrackFromAddress } from "../src/shared/apply-track.mjs";

const load = (k) => JSON.parse(fs.readFileSync(new URL(`../content/forms/${k}.json`, import.meta.url)));
const text = resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url))));
const t = makeT(text);
const VOL = "volunteer-application", STAFF = "staff-application", LETTER = "recommendation-letter";
const BLOCK = { id: "b-form-apply", type: "applyform", volunteerClosedIntro: "Volunteers support Badger Supports programs and events.", staffClosedIntro: "Badger Supports staff contribute to peer support, education, and community programs." };

const defWith = (key, state) => ({ ...load(key), state, intakeWindow: {} });
const renderApply = ({ vol = "open", staff = "open", track = null } = {}) => String(renderBlock(BLOCK, makeContext({
  site: {}, media: { items: [] }, builtPaths: ["/forms/apply/"], today: "2026-11-05", text, applyTrack: track,
  data: { forms: { [VOL]: defWith(VOL, vol), [STAFF]: defWith(STAFF, staff) } },
})));

test("the address names a track only when it names exactly one the site offers", () => {
  assert.equal(applyTrackFromAddress(new URLSearchParams("track=volunteer")), "volunteer");
  assert.equal(applyTrackFromAddress(new URLSearchParams("track=paid")), "paid");
  assert.equal(applyTrackFromAddress(new URLSearchParams("track=bogus")), null);
  assert.equal(applyTrackFromAddress(new URLSearchParams("track=volunteer&track=paid")), null);
  assert.equal(applyTrackFromAddress(new URLSearchParams("")), null);
});

test("both open and no track: the choice comes first, before any answers", () => {
  const out = renderApply();
  assert.match(out, /apply-choices/);
  assert.ok(out.includes('href="/forms/apply/?track=volunteer"'), "the volunteer choice");
  assert.ok(out.includes('href="/forms/apply/?track=paid"'), "the paid choice");
  assert.match(out, /Join Badger Supports/);
  assert.doesNotMatch(out, /<form[\s>]/, "no form is offered before the choice");
});

test("one open and no track: straight to that track's own form", () => {
  const volOnly = renderApply({ staff: "closed" });
  assert.match(volOnly, /data-form="volunteer-application"/);
  assert.match(volOnly, /action="\/api\/forms\/volunteer-application\/submit"/);
  assert.doesNotMatch(volOnly, /data-form="staff-application"/);
  const staffOnly = renderApply({ vol: "closed" });
  assert.match(staffOnly, /data-form="staff-application"/);
  assert.match(staffOnly, /action="\/api\/forms\/staff-application\/submit"/);
  assert.doesNotMatch(staffOnly, /apply-choices/);
});

/* A closed message as the page prints it: its email address is broken before its @
   (breakAtSign), so the wording is checked with the address's span taken out. */
const asPrinted = (htmlOut) => htmlOut.replace(/<span class="addr">([^<]*)<wbr>@([^<]*)<\/span>/g, "$1@$2");

test("neither open and no track: both forms' own closed messages, and no form", () => {
  const out = renderApply({ vol: "closed", staff: "closed" });
  assert.ok(asPrinted(out).includes(load(VOL).closedMessage), "the volunteer closed wording");
  assert.ok(asPrinted(out).includes(load(STAFF).closedMessage), "the staff closed wording");
  assert.doesNotMatch(out, /<form[\s>]/);
});

test("a named track that is closed explains itself and offers the other, never its form", () => {
  const out = renderApply({ vol: "closed", staff: "open", track: "volunteer" });
  assert.match(out, /data-form-closed="volunteer-application"/);
  assert.ok(asPrinted(out).includes(load(VOL).closedMessage), "the closed track's own message");
  assert.ok(out.includes('href="/forms/apply/?track=paid"'), "the other track is offered as a link");
  assert.ok(out.includes(t("apply.offerPaid")), "the offer is named");
  assert.doesNotMatch(out, /<form[\s>]/, "the other track's form is not rendered in its place");
  const other = renderApply({ vol: "open", staff: "closed", track: "paid" });
  assert.match(other, /data-form-closed="staff-application"/);
  assert.ok(other.includes('href="/forms/apply/?track=volunteer"'));
  assert.ok(other.includes(t("apply.offerVolunteer")));
});

test("a named open track renders its own form, posting to its own key", () => {
  const paid = renderApply({ track: "paid" });
  assert.match(paid, /data-form="staff-application"/);
  assert.match(paid, /name="_form" value="staff-application"/);
  const vol = renderApply({ track: "volunteer" });
  assert.match(vol, /data-form="volunteer-application"/);
  assert.match(vol, /name="_form" value="volunteer-application"/);
});

test("a retired form gets no preview page; a merely closed one still does", () => {
  const pages = formPreviewPages({ [VOL]: defWith(VOL, "closed"), [LETTER]: load(LETTER) }, t);
  assert.deepEqual(pages.map((p) => p.path), ["/forms/volunteer-application/preview/"]);
});

test("the retired letter form reads retired, and intake refuses it everywhere", async () => {
  await freshServer(); useConnect(null);
  const f = await currentForm(LETTER);
  assert.equal(f.state, "closed");
  assert.equal(f.stateReason, "retired");
  assert.match(f.closedMessage, /retired/);

  const state = await handle(new Request(`${ORIGIN}/api/forms/${LETTER}/state`), { ip: "192.0.2.61" });
  const stateBody = await state.json();
  assert.equal(state.status, 200);
  assert.equal(stateBody.state, "closed");
  assert.equal(stateBody.stateReason, "retired");

  const send = await handle(post(`/api/forms/${LETTER}/submit`, { _form: LETTER, _version: String(load(LETTER).version), name: "Fictional Referrer", email: "fictional@example.org", applicant: "Fictional Applicant" }), { ip: "192.0.2.61" });
  assert.equal(send.status, 409);
  const sendBody = await send.json();
  assert.equal(sendBody.error, "form.closed");
  assert.equal(sendBody.stateReason, "retired");
  assert.match(sendBody.closedMessage, /retired/);
  assert.equal((await many("SELECT count(*)::int AS n FROM submissions"))[0].n, 0, "nothing was kept");

  const upload = await handle(new Request(`${ORIGIN}/api/forms/${LETTER}/files?q=letter`, {
    method: "POST",
    headers: { "content-type": "application/pdf", accept: "application/json", origin: ORIGIN, "x-file-name": encodeURIComponent("letter.pdf") },
    body: Buffer.from("%PDF-1.4\n% a made-up file for the tests\n%%EOF\n"),
  }), { ip: "192.0.2.61" });
  assert.equal(upload.status, 409, "a new upload is refused too");
  assert.equal((await many("SELECT count(*)::int AS n FROM uploads"))[0].n, 0);
});

test("a switch cannot resurrect the retired form, by the write or by a row laid under it", async () => {
  await freshServer(); useConnect(null);
  await assert.rejects(setSwitch(LETTER, "open", "fixture"), { code: "form.retired" });
  /* Even a row written straight into the table — the switch the staff page would have
     laid — does not open it: the effective state is retired whatever the row says. */
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ($1, 'open', 'fixture') ON CONFLICT (form_key) DO UPDATE SET state = 'open'", [LETTER]);
  await q("INSERT INTO form_settings (form_key, version, settings, changed_by) VALUES ($1, 1, $2::jsonb, 'fixture') ON CONFLICT (form_key) DO UPDATE SET settings = EXCLUDED.settings", [LETTER, JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "" })]);
  const f = await currentForm(LETTER);
  assert.equal(f.state, "closed");
  assert.equal(f.stateReason, "retired");
});

/* The drawn site, end to end: redirects, the matrix at real addresses, and the
   retirement page, against a production build and a fresh database. */
const OUT = path.join(ROOT, "local/test-forms-apply");
const DAY = "2026-11-05";
const NOW = Date.parse("2026-11-05T12:00:00-06:00");
const resources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"))).resources;
const cfg = { url: "https://connect.example.org", keyId: "apply-fixture", secret: "fictional-apply-fixture-key-00000000001", fetch: async (_url, init) => { const action = JSON.parse(init.body).action; return { json: async () => action === "publicEvents" ? { ok: true, schema: 1, events: [], weekly: [] } : action === "publicResourceExport" ? { ok: true, schema: 1, resources } : action === "publicTeam" ? { ok: true, schema: "bss.team/1", people: [] } : { ok: true, schema: "bss.wall/1", notes: [] } }; } };
let SERVER;
test.before(async () => { await build({ production: true, connectConfig: cfg, out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: DAY }); SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server/server.json"))); });
async function fresh() { process.env.LOCAL_DB = "pglite"; useAdapter(await freshPglite()); useContent(SERVER); useConnect(cfg); useDist(OUT); const store = memoryStore(); useStore(store); forgetShared(); return store; }
const get = (p, now = NOW) => handlePage(new Request("http://site.test" + p), { today: DAY, now });
const noWindow = (key) => q("INSERT INTO form_settings (form_key, version, settings, changed_by) VALUES ($1, 1, $2::jsonb, 'test') ON CONFLICT (form_key) DO UPDATE SET version = 1, settings = EXCLUDED.settings", [key, JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "" })]);
const openBoth = async () => { for (const key of [VOL, STAFF]) { await noWindow(key); await setSwitch(key, "open", "test"); } };
test.after(() => useConnect(null));

test("the legacy application addresses move to the route in one 301 step", async () => {
  await fresh();
  const vol = await get("/forms/volunteer-application/");
  assert.equal(vol.status, 301);
  assert.equal(vol.headers.get("location"), "/forms/apply/?track=volunteer");
  const staff = await get("/forms/staff-application/");
  assert.equal(staff.status, 301);
  assert.equal(staff.headers.get("location"), "/forms/apply/?track=paid");
  const redirects = fs.readFileSync(path.join(OUT, "_redirects"), "utf8");
  assert.ok(redirects.includes("/forms/volunteer-application  /forms/apply/?track=volunteer  301"));
  assert.ok(redirects.includes("/forms/staff-application  /forms/apply/?track=paid  301"));
  assert.equal(fs.existsSync(path.join(OUT, "forms/volunteer-application/index.html")), false, "no page stands at the old address");
  assert.equal(fs.existsSync(path.join(OUT, "forms/apply/index.html")), true);
});

test("the drawn route follows the switches: choice, a track, and the closed-track offer", async () => {
  await fresh(); await openBoth();
  const choice = await (await get("/forms/apply/")).text();
  assert.match(choice, /apply-choices/);
  assert.doesNotMatch(choice, /<form[\s>]/);
  const vol = await (await get("/forms/apply/?track=volunteer")).text();
  assert.match(vol, /data-form="volunteer-application"/);
  const paid = await (await get("/forms/apply/?track=paid")).text();
  assert.match(paid, /data-form="staff-application"/);
  const bogus = await (await get("/forms/apply/?track=bogus")).text();
  assert.match(bogus, /apply-choices/, "an unknown track is no track");
  await setSwitch(STAFF, "closed", "test");
  const straight = await (await get("/forms/apply/")).text();
  assert.match(straight, /data-form="volunteer-application"/, "one open track goes straight through");
  const offered = await (await get("/forms/apply/?track=paid")).text();
  assert.match(offered, /data-form-closed="staff-application"/);
  assert.ok(offered.includes('href="/forms/apply/?track=volunteer"'), "the open track is offered");
  assert.doesNotMatch(offered, /<form[\s>]/, "and its form is not rendered instead");
  await setSwitch(VOL, "closed", "test");
  const shut = await (await get("/forms/apply/")).text();
  assert.ok(asPrinted(shut).includes(load(VOL).closedMessage) && asPrinted(shut).includes(load(STAFF).closedMessage), "neither open: both closed messages");
  assert.doesNotMatch(shut, /<form[\s>]/);
});

test("the recommendation address now serves the retirement notice and no form", async () => {
  await fresh();
  const res = await get("/forms/recommendation-letter/");
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /standalone recommendation form has been retired/);
  assert.match(page, /Recommendations already submitted remain on file/);
  assert.doesNotMatch(page, /<form[\s>]/, "no form, and no upload, stands on the page");
  assert.equal(serverContent().forms[LETTER].retired, true, "the definition itself carries the retirement");
});
