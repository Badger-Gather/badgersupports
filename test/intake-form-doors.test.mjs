/* Q-1475 — the intake and public form doors (PR #14 T14-M15, T14-M16, T14-5, T14-19):
 * a concurrent twin send is one submission, a settings save whose draw-state note cannot
 * be emptied says so, a form key must be an own property of the shipped form map, and
 * _version must be a database integer. End to end through the router against a fresh
 * PGlite database, plus the store seam for the draw-state failure. Nobody here is real. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle, shippedForm } from "../netlify/lib/router.mjs";
import { many, one, q } from "../netlify/lib/db.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { emptyFormSettings, saveFormSettings, readFormSettings } from "../netlify/lib/form-settings.mjs";
import { invalidateDrawState } from "../netlify/lib/draw-state.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const get = (path) => new Request(ORIGIN + path, { headers: { accept: "application/json" } });
const PDF = Buffer.from("%PDF-1.4\n% a made-up file for the tests\n%%EOF\n");
const STAFF = "staff-application";
const SHIPPED = JSON.parse(fs.readFileSync(new URL(`../content/forms/${STAFF}.json`, import.meta.url))).version;

function staffAnswers(over = {}) {
  return {
    _form: STAFF, _version: String(SHIPPED),
    eligibility: "yes", ai_use: "yes", ready: "yes",
    email: "river@example.org", name: "River Example", semesters: "s3", phone: "555-0199",
    about: "A made-up applicant.", campus_resource: "A made-up answer.",
    workflow: ["long_term"], facilitating: "unsure", skills_programs: ["plan_events", "deliver_workshops"],
    "directorate_rank.programs": "1", "directorate_rank.engagement": "2", "directorate_rank.wellness_support": "3", "directorate_rank.business_development": "4",
    experience: "Made-up experience.", interest: "Made-up interest.",
    meeting_hours: "yes", total_hours: "8", commitments: "Made-up commitments.",
    portfolio: "https://example.org/work\nhttps://example.org/more",
    ai_use_final: "yes",
    ...over,
  };
}

/* T14-19 — _version is bound as an integer; a fractional one was a 500, now a 400. */
test("a fractional or non-numeric _version is a 400, never a server error, and nothing is stored", async () => {
  await freshServer();
  for (const bad of ["1.5", "abc", "0", "-2"]) {
    const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: `k-ver-${bad}`, _version: bad })), ip());
    assert.equal(res.status, 400, bad);
    assert.equal((await res.json()).error, "form.version", bad);
  }
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 0);
  const ok = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-ver-ok", _version: "1" })), ip());
  assert.equal(ok.status, 200);
  assert.equal((await one("SELECT version_seen FROM submissions")).version_seen, 1);
});

/* T14-5 — "constructor" is on the form map's prototype, not in it: every public form
   door refuses it as unknown, before any limiter write. */
test("the constructor form key is refused by all three public form doors, with no rate-limit write", async () => {
  await freshServer();
  assert.equal(shippedForm("constructor"), null);
  assert.ok(shippedForm("workshop-request"), "a shipped form still resolves");
  const state = await handle(get("/api/forms/constructor/state"), ip());
  assert.deepEqual([state.status, (await state.json()).error], [404, "form.unknown"]);
  const submit = await handle(post("/api/forms/constructor/submit", { name: "x" }), ip());
  assert.deepEqual([submit.status, (await submit.json()).error], [404, "form.unknown"]);
  const file = await handle(new Request(`${ORIGIN}/api/forms/constructor/files?q=resume`, {
    method: "POST", headers: { "content-type": "application/pdf", origin: ORIGIN }, body: PDF,
  }), ip());
  assert.deepEqual([file.status, (await file.json()).error], [404, "form.unknown"]);
  assert.equal((await one("SELECT count(*)::int AS n FROM rate_limits")).n, 0, "no limiter counter was written for a form the site does not ship");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 0);
});

/* T14-M15 — two sends with one idempotency key are one submission, however they race:
   the loser reads the winner's row back instead of failing on the unique key. On the
   local single-connection database the transactions serialise, so this asserts the
   contract; the insert's conflict handling itself is asserted on the source below. */
test("two concurrent sends with the same key return the same ref and store one submission", async () => {
  await freshServer();
  const mk = () => handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-race-0001" })), ip());
  const [a, b] = await Promise.all([mk(), mk()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await a.json()).ref, (await b.json()).ref);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 1);
  assert.equal((await many("SELECT kind FROM outbox")).length, 3, "the onward work exists once");
});

test("two concurrent sends sharing one uploaded file are one submission, and the file is claimed once", async () => {
  await freshServer();
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ($1, 'open', 'test')", [STAFF]);
  /* The state row alone opens nothing while the definition's shipped intake window governs
     (the hiring forms' window has closed, D1-D2): a saved settings row with no dates is the
     other half of the switch, as a director's save would lay it down. */
  await q("INSERT INTO form_settings (form_key, version, settings, changed_by) VALUES ($1, 1, $2::jsonb, 'test')", [STAFF, JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "" })]);
  const up = await handle(new Request(`${ORIGIN}/api/forms/${STAFF}/files?q=resume`, {
    method: "POST",
    headers: { "content-type": "application/pdf", accept: "application/json", origin: ORIGIN, "x-file-name": "resume.pdf" },
    body: PDF,
  }), ip());
  assert.equal(up.status, 200);
  const fileId = (await up.json()).fileId;
  const mk = () => handle(post(`/api/forms/${STAFF}/submit`, staffAnswers({ _key: "k-race-file", resume: fileId })), ip());
  const [a, b] = await Promise.all([mk(), mk()]);
  assert.equal(a.status, 200, JSON.stringify(await a.clone().json().catch(() => null)));
  assert.equal(b.status, 200);
  assert.equal((await a.json()).ref, (await b.json()).ref);
  const subs = await many("SELECT id FROM submissions");
  assert.equal(subs.length, 1);
  assert.equal((await one("SELECT submission_id FROM uploads WHERE file_id = $1", [fileId])).submission_id, subs[0].id);
});

test("the submission insert cannot raise on either unique key: source pattern", async () => {
  const src = fs.readFileSync(new URL("../netlify/lib/intake.mjs", import.meta.url), "utf8");
  assert.match(src, /ON CONFLICT DO NOTHING RETURNING id, ref/, "the insert is a no-op on a ref or idem conflict");
  assert.doesNotMatch(src, /ON CONFLICT \(ref\)/, "naming only (ref) let the (form_key, idem_key) conflict raise");
});

/* T14-M16 — the settings write commits, then the draw-state note is emptied. When the
   note cannot be emptied the save still stands, but it must not read as a clean success:
   the result carries drawError, the way a failed CDN purge carries purgeError. */
test("a settings save whose draw-state invalidation fails carries drawError; a clean one does not", async () => {
  await freshServer();
  const mem = memoryStore();
  useStore({
    kind: "memory",
    get: (k) => mem.get(k),
    set: async (k, v) => { if (k === "notes/draw-state") throw new Error("store down"); return mem.set(k, v); },
  });
  assert.equal(await invalidateDrawState(), false, "the invalidation reports its own failure");
  const saved = await saveFormSettings("workshop-request", { ...emptyFormSettings(), version: 0, googleFormUrl: "https://docs.google.com/forms/d/e/fictional/viewform" }, "test-director");
  assert.equal(saved.drawError, "draw.unavailable");
  assert.equal(saved.version, 1, "the settings write itself stands");
  assert.equal((await readFormSettings("workshop-request")).googleFormUrl, "https://docs.google.com/forms/d/e/fictional/viewform", "Send reads the new settings live");

  await freshServer();
  assert.equal(await invalidateDrawState(), true);
  const clean = await saveFormSettings("workshop-request", { ...emptyFormSettings(), version: 0 }, "test-director");
  assert.equal("drawError" in clean, false);
});
