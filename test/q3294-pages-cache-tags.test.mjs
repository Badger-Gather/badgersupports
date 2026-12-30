/* Q-3294: (1) the unfiltered search index must make the browser revalidate — its old
   cache-control (public, max-age=300) let a browser reuse a pre-publish index for up to
   300s, since search.js fetches the plain address with no cache-busting; the CDN may
   keep its longer hold. (2) formTags must tag pages that merely LINK to a form page:
   the render rewrites links to /forms/<key> on any page, so a switch that clears only
   the pages showing the form leaves cached linking pages pointing at the old address. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linksToFormPage } from "../netlify/lib/pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pages = fs.readFileSync(path.join(ROOT, "netlify/lib/pages.mjs"), "utf8");

test("Q-3294: the unfiltered search index requires browser revalidation", () => {
  const serve = pages.slice(pages.indexOf("if (!hiddenPaths.size) return new Response"));
  assert.match(serve.slice(0, 600), /"cache-control": "public, max-age=0, must-revalidate"/);
  assert.doesNotMatch(pages, /"cache-control": "public, max-age=300"/);
  assert.match(serve.slice(0, 600), /"netlify-cdn-cache-control": "public, durable, s-maxage=300/, "the CDN hold is unchanged");
});

test("Q-3294: a page linking to a form page is recognised, wherever the link sits", () => {
  assert.equal(linksToFormPage({ blocks: [{ type: "cards", items: [{ href: "/forms/peer-support" }] }] }, "peer-support"), true);
  assert.equal(linksToFormPage({ blocks: [{ type: "text", body: "see /forms/peer-support/ for details" }] }, "peer-support"), false, "a bare mention in prose is not a link target this helper claims — only values starting at the address count");
  assert.equal(linksToFormPage({ blocks: [{ type: "hero", cta: { href: "/forms/peer-support?topic=x" } }] }, "peer-support"), true);
  assert.equal(linksToFormPage({ blocks: [{ type: "hero", cta: { href: "/forms/peer-support-extra" } }] }, "peer-support"), false, "a different form whose key shares a prefix is not this form");
  assert.equal(linksToFormPage({ blocks: [{ type: "hero", cta: { href: "/about/" } }] }, "peer-support"), false);
  assert.equal(linksToFormPage(null, "peer-support"), false);
});

test("Q-3294: formTags tags linking pages as well as pages showing the form", () => {
  const fn = pages.slice(pages.indexOf("export async function formTags"), pages.indexOf("const headerPairs"));
  assert.match(fn, /formsOn\(p\)\.includes\(key\) \|\| linksToFormPage\(p, key\)/);
});
