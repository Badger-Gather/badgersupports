import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readRaw } from "../src/shared/forms.mjs";
import { hiringContext } from "../src/shared/identifiers.mjs";
import { renderForm, publicDefinition } from "../src/render/form.mjs";
import { makeT, resolveText } from "../src/shared/text.mjs";
import { freshServer, post, ORIGIN, workshopAnswers } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q, one, many } from "../netlify/lib/db.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { serverContent, useContent } from "../netlify/lib/content.mjs";
import { ingestPayload } from "../netlify/lib/deliver.mjs";

const LETTER = "recommendation-letter";
const CYCLE_A = "hc-0123456789ab";
const CYCLE_B = "hc-abcdef012345";
const load = key => JSON.parse(fs.readFileSync(new URL(`../content/forms/${key}.json`, import.meta.url)));
const t = makeT(resolveText(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url)))));

test("cycle context distinguishes absent, explicit and malformed links without becoming an answer", () => {
  assert.deepEqual(hiringContext(LETTER, {}), {});
  assert.deepEqual(hiringContext(LETTER, { _cycle: CYCLE_A }), { hiringCycleId: CYCLE_A });
  for (const value of ["", "not-a-cycle", "HC-0123456789AB", " hc-0123456789ab", null, 3, {}, [CYCLE_A, CYCLE_B]]) {
    assert.deepEqual(hiringContext(LETTER, { _cycle: value }), { hiringCycleId: "" });
  }
  const body = new FormData(); body.append("_cycle", CYCLE_A);
  assert.deepEqual(hiringContext(LETTER, body), { hiringCycleId: CYCLE_A });
  body.append("_cycle", CYCLE_A);
  assert.deepEqual(hiringContext(LETTER, body), { hiringCycleId: "" });
  for (const key of fs.readdirSync(new URL("../content/forms/", import.meta.url)).map(f => f.replace(".json", ""))) {
    if (key !== LETTER) assert.deepEqual(hiringContext(key, { _cycle: CYCLE_A }), {}, key);
  }
  assert.equal(Object.hasOwn(readRaw(load(LETTER), { _cycle: CYCLE_A }), "_cycle"), false);
});

test("corrected letter markup keeps only normalized context, outside the question definition", () => {
  const def = load(LETTER);
  const render = context => String(renderForm(def, { t, submissionContext: context }));
  assert.doesNotMatch(render({}), /name="_cycle"/);
  assert.match(render({ hiringCycleId: CYCLE_A }), /name="_cycle" value="hc-0123456789ab"/);
  assert.match(render({ hiringCycleId: "untrusted words" }), /name="_cycle" value=""/);
  assert.doesNotMatch(render({ hiringCycleId: "untrusted words" }), /untrusted words/);
  assert.doesNotMatch(JSON.stringify(publicDefinition(def)), /hiringCycleId|_cycle/);
  assert.doesNotMatch(String(renderForm(load("workshop-request"), { t, submissionContext: { hiringCycleId: CYCLE_A } })), /name="_cycle"/);
});

test("context on file still travels with a letter's delivery; new letters are refused, context and all", async () => {
  await freshServer(); useConnect(false);
  /* The form is retired: intake refuses a new letter outright, so no new context can be
     accepted. What must keep working is the context already stored on letters received
     before the retirement — it is part of their record and of their delivery payload.
     The intake-side properties this test once proved (context captured separately at
     Send, immutable on replay, carried into stale-form corrections) are preserved as
     unit behaviour in the two tests above: hiringContext's parsing and the correction
     markup's normalized _cycle field. */
  const refused = await handle(post(`/api/forms/${LETTER}/submit`, { _form: LETTER, _version: "1", _key: "fictional-cycle-context-a", name: "Fictional Referrer", email: "fictional@example.org", applicant: "Fictional Applicant", _cycle: CYCLE_A }), { ip: "192.0.2.64" });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).stateReason, "retired");
  assert.equal((await many("SELECT id FROM submissions WHERE form_key=$1", [LETTER])).length, 0);

  const seed = (ref, idem, context) => q("INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous, context) VALUES ($1, $2, 1, $3, $4::jsonb, false, $5::jsonb)",
    [ref, LETTER, idem, JSON.stringify({ name: "Fictional Referrer", email: "fictional@example.org", applicant: "Fictional Applicant" }), JSON.stringify(context)]);
  await seed("RL-FIXTURE-A", "fictional-cycle-context-a", { hiringCycleId: CYCLE_A });
  const saved = await one("SELECT * FROM submissions WHERE ref=$1", ["RL-FIXTURE-A"]);
  assert.deepEqual(saved.context, { hiringCycleId: CYCLE_A });
  assert.equal(Object.hasOwn(saved.answers, "_cycle"), false);
  assert.deepEqual(ingestPayload(saved, serverContent().forms[LETTER]).context, { hiringCycleId: CYCLE_A });
  await seed("RL-FIXTURE-B", "fictional-cycle-context-b", { hiringCycleId: "" });
  const invalid = await one("SELECT * FROM submissions WHERE ref=$1", ["RL-FIXTURE-B"]);
  assert.deepEqual(ingestPayload(invalid, serverContent().forms[LETTER]).context, { hiringCycleId: "" });
  const bare = { ...saved, context: {} };
  assert.equal(Object.hasOwn(ingestPayload(bare, serverContent().forms[LETTER]), "context"), false);
  const workshop = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _cycle: CYCLE_A, _key: "fictional-cycle-workshop" })), { ip: "192.0.2.66" });
  assert.equal(workshop.status, 200);
  const ordinary = await one("SELECT * FROM submissions WHERE ref=$1", [(await workshop.json()).ref]);
  assert.deepEqual(ordinary.context, {});
  assert.equal(Object.hasOwn(ingestPayload(ordinary, serverContent().forms["workshop-request"]), "context"), false);
});
