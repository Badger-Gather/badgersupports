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

test("a submission made while a program is off archives the shipped definition, and readers prefer the shipped file", async () => {
  await freshServer();
  const { setProgramState } = await import("../netlify/lib/programs.mjs");
  await setProgramState("housing", "off", "test-director");
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-arch-aaaa" })), ip());
  assert.equal(res.status, 200);
  const { serverContent } = await import("../netlify/lib/content.mjs");
  const { one, q } = await import("../netlify/lib/db.mjs");
  const shipped = serverContent().forms["workshop-request"];
  const row = await one("SELECT definition FROM form_versions WHERE form_key = 'workshop-request' AND version = $1", [shipped.version]);
  assert.ok(row, "the submission archived its version");
  const topicsOf = (def) => def.sections.flatMap((s) => s.questions).find((x) => x.id === "topics");
  assert.deepEqual(topicsOf(row.definition).options, topicsOf(shipped).options,
    "the archive holds the shipped definition: the switched-off program's choice is still in it, not stripped by the moment's switches");
  assert.deepEqual(row.definition, shipped, "the archived definition is the shipped one, whole");

  /* A row already holding something else for the current version — the state an earlier
     first submission could leave — does not govern while the shipped file carries the
     version: every reader takes the shipped file first (deliver.mjs; backup.mjs's
     columnsFor already did). */
  await q("UPDATE form_versions SET definition = $2::jsonb WHERE form_key = 'workshop-request' AND version = $1",
    [shipped.version, JSON.stringify({ version: shipped.version, poisoned: true })]);
  const { definitionFor } = await import("../netlify/lib/deliver.mjs");
  assert.deepEqual(await definitionFor("workshop-request", shipped.version), shipped,
    "definitionFor resolves the current version from the shipped file, not the archive row");
});
