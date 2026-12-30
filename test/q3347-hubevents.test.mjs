import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { hubEventPages } from "../src/render/hubevents.mjs";
import { makeT, resolveText } from "../src/shared/text.mjs";
const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
const t = () => makeT(resolveText(registry));
const ev = { id: "ev1", title: "Open House", path: "/events/open-house/", order: 1 };
test("Q-3347: hub-event pages use the configured accessibility email", () => {
  const [page] = hubEventPages([ev], t(), { footer: { accessibilityEmail: "access@example.org" } });
  const access = page.blocks.find((b) => b.id.endsWith("-access"));
  assert.equal(access.links[0].href, "mailto:access@example.org");
});
test("Q-3347: with no configured address the current address stands", () => {
  const [page] = hubEventPages([ev], t());
  const access = page.blocks.find((b) => b.id.endsWith("-access"));
  assert.equal(access.links[0].href, "mailto:accessibility@badgersupports.org");
});
