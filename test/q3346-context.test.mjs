import test from "node:test";
import assert from "node:assert/strict";
import { makeContext, resolveLink } from "../src/render/context.mjs";
const ctx = () => makeContext({ site: { connectOrigin: "https://connect.badgersupports.org", liveOrigin: "https://www.badgersupports.org" }, text: {}, today: "2026-12-25", builtPaths: ["/about/"] });
test("Q-3346: upper-case schemes are recognized as written", () => {
  const c = ctx();
  assert.deepEqual(resolveLink(c, "MAILTO:a@example.org"), { href: "MAILTO:a@example.org" });
  assert.deepEqual(resolveLink(c, "TEL:+16082655600"), { href: "TEL:+16082655600" });
  assert.equal(resolveLink(c, "HTTPS://example.org/x").external, true);
  assert.equal(resolveLink(c, "HTTPS://example.org/x").href, "HTTPS://example.org/x");
  assert.equal(resolveLink(c, "HTTPS://CONNECT.BADGERSUPPORTS.ORG/x").connect, true);
  assert.equal(c.pendingLinks.size, 0);
});
test("Q-3346: internal paths still resolve as before", () => {
  const c = ctx();
  assert.deepEqual(resolveLink(c, "/about/"), { href: "/about/" });
});
