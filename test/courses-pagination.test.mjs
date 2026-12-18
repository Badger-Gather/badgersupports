/* Q-1456 — ops/courses.mjs pagination and past-term probe integrity.
   T13-M2: searchTerm must reject an incomplete pagination (a repeated page
   breaks the walk, or MAX_PAGES is reached) instead of returning partial
   hits that pullCourses would write into the fixture.
   T13-18: the past-term probe (firstPageOnly) must reject a malformed 200
   answer instead of reading it as a genuine zero, which would stop the
   past-term walk and silently drop recent terms. */

import test from "node:test";
import assert from "node:assert/strict";
import { searchTerm } from "../ops/courses.mjs";

const hit = (id) => ({ courseId: id, subject: { subjectCode: "872" }, catalogNumber: "101", title: id });
const pageOf = (found, hits) => ({ ok: true, status: 200, json: async () => ({ found, hits }) });

function stubFetch(handler) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return handler(calls); };
  return { calls: () => calls, restore: () => { globalThis.fetch = real; } };
}

test("Q-1456 T13-M2: a repeated page with hits still missing is rejected, not returned partial", async () => {
  const stub = stubFetch((n) => pageOf(3, n === 1 ? [hit("a"), hit("b")] : [hit("a"), hit("b")]));
  try {
    await assert.rejects(() => searchTerm("1272"), /incomplete/, "a walk that stalls on a repeated page before reaching `found` must fail the pull");
  } finally { stub.restore(); }
});

test("Q-1456 T13-M2: reaching MAX_PAGES with hits still missing is rejected, not returned partial", async () => {
  const stub = stubFetch((n) => pageOf(1000, [hit(`c${n}`)]));
  try {
    await assert.rejects(() => searchTerm("1272"), /incomplete/, "a walk cut off at MAX_PAGES before reaching `found` must fail the pull");
    assert.equal(stub.calls(), 40, "the walk stops at MAX_PAGES before rejecting");
  } finally { stub.restore(); }
});

test("Q-1456 T13-M2: a complete pagination still returns every hit", async () => {
  const stub = stubFetch((n) => (n === 1 ? pageOf(3, [hit("a"), hit("b")]) : pageOf(3, [hit("c")])));
  try {
    const hits = await searchTerm("1272");
    assert.deepEqual(hits.map((h) => h.courseId), ["a", "b", "c"]);
  } finally { stub.restore(); }
});

test("Q-1456 T13-M2: a term the service reports as empty still returns no hits", async () => {
  const stub = stubFetch(() => pageOf(0, []));
  try {
    assert.deepEqual(await searchTerm("1272"), []);
  } finally { stub.restore(); }
});

test("Q-1456 T13-18: a malformed past-term probe answer is rejected, not read as zero", async () => {
  const stub = stubFetch(() => ({ ok: true, status: 200, json: async () => ({}) }));
  try {
    await assert.rejects(() => searchTerm("1266", true), /shape/, "a 200 answer with no `found` and no hits list must fail, not stop the past-term walk as a genuine zero");
  } finally { stub.restore(); }
});

test("Q-1456 T13-18: a probe answer whose hits are not a list is rejected", async () => {
  const stub = stubFetch(() => ({ ok: true, status: 200, json: async () => ({ found: 2, hits: null }) }));
  try {
    await assert.rejects(() => searchTerm("1266", true), /shape/);
  } finally { stub.restore(); }
});

test("Q-1456 T13-18: a well-formed probe still returns its count, including a genuine zero", async () => {
  const zero = stubFetch(() => pageOf(0, []));
  try { assert.equal(await searchTerm("1266", true), 0, "a shaped answer reporting zero is a genuine zero"); } finally { zero.restore(); }
  const some = stubFetch(() => pageOf(7, [hit("a")]));
  try { assert.equal(await searchTerm("1266", true), 7); } finally { some.restore(); }
});
