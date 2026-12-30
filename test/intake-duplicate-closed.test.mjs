import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q, one } from "../netlify/lib/db.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });

test("a re-send of an accepted submission is answered as the duplicate after the form closes (Q-3237)", async () => {
  await freshServer();
  const first = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-3237-aaaa" })), ip());
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request', 'closed', 'test')");
  const again = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-3237-aaaa" })), ip());
  assert.equal(again.status, 200, "the accepted duplicate is answered, not refused as closed");
  const againBody = await again.json();
  assert.equal(againBody.ref, firstBody.ref);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 1);
  const fresh = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-3237-bbbb" })), ip());
  assert.equal(fresh.status, 409, "a new submission to the closed form is still refused");
  assert.equal((await fresh.json()).error, "form.closed");
});

test("a no-JavaScript re-send (derived key) is answered as the duplicate after the form closes (Q-3237)", async () => {
  await freshServer();
  const first = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip());
  assert.equal(first.status, 200);
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request', 'closed', 'test')");
  const again = await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip());
  assert.equal(again.status, 200, "the derived-key duplicate is answered, not refused as closed");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 1);
});
