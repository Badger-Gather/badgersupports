/* Q-3324: refreshSearchIndex resolved the revision and rebuilt the whole index before
   reading the stored entry; when the stored index was already newer, all that build
   work was wasted. The stored entry is now read first and the build skipped when its
   result cannot be used. The spy snapshot counts every read of the build's render
   data: a skipped rebuild must not touch it at all. */

import test from "node:test";
import assert from "node:assert/strict";
import { useContent } from "../netlify/lib/content.mjs";
import { useStore, memoryStore, searchIndexGet } from "../netlify/lib/published.mjs";
import { refreshSearchIndex, SEARCH_INDEX_SCHEMA } from "../netlify/lib/search-index.mjs";

test("Q-3324: a newer stored entry skips the build entirely", async () => {
  let reads = 0;
  const render = new Proxy({}, { get: (t, k) => { reads++; return t[k]; } });
  useContent({ render });
  const store = memoryStore();
  useStore(store);
  const newer = { schema: SEARCH_INDEX_SCHEMA, pages: [{ path: "/kept/" }], revision: 99 };
  await store.set("search-index", newer);
  const was = console.error;
  console.error = () => {};
  try {
    assert.equal(await refreshSearchIndex({ revision: 3 }), false, "the newer index stands, so the refresh reports false as before");
  } finally { console.error = was; }
  assert.equal(reads, 0, "the build's snapshot was never read — no site composition, no index build");
  assert.deepEqual(await searchIndexGet(), newer, "the stored index is untouched");
});

test("Q-3324: the early read is in the code before the build", () => {
  const src = refreshSearchIndex.toString();
  assert.ok(src.indexOf("searchIndexGetEntry") < src.indexOf("siteNow"), "the stored entry is read before the site is composed");
});
