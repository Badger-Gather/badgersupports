/* Q-2542 (P18-5) — page ids are reserved across both allocations: a saved
   (possibly hidden) event's page is composed as `pg-<event id>`, so a new
   page whose address slug matches must not be given that id. */

import test from "node:test";
import assert from "node:assert/strict";
import { applyChange, emptyStructure } from "../src/shared/structure.mjs";

test("Q-2542: a new page does not take a saved event's page id", () => {
  const doc = emptyStructure();
  doc.events = { help: { id: "help", path: "/initiatives/help/", title: "Help Night" } };
  const ctx = { pages: [], site: { name: "Badger Supports", description: "A page." }, authored: new Set(), redirected: () => false };
  const out = applyChange(doc, { action: "add", title: "Help", path: "/help/" }, ctx);
  assert.notEqual(out.page, "pg-help", "pg-help belongs to the event's composed page");
  assert.equal(out.page, "pg-help-2");
  assert.ok(out.doc.pages["pg-help-2"], "the new page is recorded under the reserved-aware id");
});
