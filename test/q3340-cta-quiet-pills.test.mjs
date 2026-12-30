import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";
const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url)));
test("Q-3340: quiet text-only CTA actions render as pills, including one named in the body", () => {
  const ctx = makeContext({ site: {}, media: { items: [] }, data: {}, text: resolveText(registry), today: "2026-10-20", builtPaths: ["/join/", "/about/"] });
  const out = String(BLOCKS.cta.render({ id: "b-cta", type: "cta", title: "Next step", body: "Please Join us today.", primary: { label: "Join us", href: "/join/" }, links: [{ label: "Learn more", href: "/about/" }], quiet: true, photos: [] }, ctx));
  assert.match(out, /<a[^>]*class="go"[^>]*>[\s\S]*?Join us/, `primary named in body is a pill: ${out}`);
  assert.match(out, /<a[^>]*class="go"[^>]*>[\s\S]*?Learn more/, `rest action is a pill: ${out}`);
});
