/* Recorded moves in link resolution (src/render/context.mjs, resolveLink): an address the
   structure moved or retired on purpose — a retired page, a switched-off program's page —
   is not a page that has not been built yet, so it never renders as a link to the legacy
   site, and it is not counted among the pending links. A move to another address links
   there. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeContext } from "../src/render/context.mjs";

const read = (file) => JSON.parse(fs.readFileSync(new URL("../" + file, import.meta.url)));
const context = (moves) => makeContext({
  site: read("content/site.json"), media: read("media/manifest.json"), text: {},
  builtPaths: ["/initiatives/", "/join/"], data: {}, moves,
});

test("a link to a switched-off program's page renders as no link, and is not a pending link", () => {
  const ctx = context(new Map([["/initiatives/housing-hub", { to: null, page: "pg-housing-hub" }]]));
  assert.equal(ctx.link("/initiatives/housing-hub/").href, null, "the words stand without a link");
  assert.equal(ctx.pendingLinks.size, 0, "and the address is not reported as a page still to build");
});

test("a link to a moved address goes to the address it moved to", () => {
  const ctx = context(new Map([["/old-initiatives", { to: "/initiatives/", page: "pg-initiatives" }]]));
  assert.equal(ctx.link("/old-initiatives/").href, "/initiatives/");
  assert.equal(ctx.pendingLinks.size, 0);
});

test("an address with no move and no built page still falls back as it did", () => {
  const ctx = context(new Map());
  const r = ctx.link("/not-built-yet/");
  assert.ok(r.href.startsWith(ctx.site.liveOrigin), "the legacy fallback stands for a page merely unbuilt");
  assert.equal(r.pending, true);
  assert.equal(ctx.pendingLinks.size, 1);
});
