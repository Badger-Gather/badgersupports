import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });

test("accepting a submission archives its definition, so definitionFor resolves it after a republish (Q-3236)", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-3236-aaaa" })), ip());
  assert.equal(res.status, 200);
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const before = serverContent().forms["workshop-request"];
  const v2 = structuredClone(before);
  v2.version = 2;
  v2.sections[0].questions.push({ id: "pronouns", type: "short", label: "Your pronouns", required: true });
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": v2 } });
  const { definitionFor } = await import("../netlify/lib/deliver.mjs");
  const resolved = await definitionFor("workshop-request", before.version);
  assert.ok(resolved, "the accepted version still resolves after the shipped version moved");
  assert.equal(resolved.version, before.version);
  assert.deepEqual(resolved.sections, before.sections);
  assert.equal(await definitionFor("workshop-request", 2) !== null, true, "the shipped version still resolves from the shipped file");
  void ORIGIN;
});
