/* Q-3028 (PF-6): the form upload combined its two abort signals with an unguarded
   AbortSignal.any, which does not exist on Safari < 17.4 or older webviews — the
   fetch options threw before any request, so every upload (and every retry)
   failed outright there. combineSignals (src/client/fetch-timeout.js) uses
   AbortSignal.any where present and forwards aborts through a controller where
   it is not; both paths are exercised here. */

import test from "node:test";
import assert from "node:assert/strict";
import { combineSignals } from "../src/client/fetch-timeout.js";

test("Q-3028: with AbortSignal.any present, the combined signal aborts when a source does", () => {
  const a = new AbortController(), b = new AbortController();
  const combined = combineSignals([a.signal, b.signal]);
  assert.equal(combined.aborted, false);
  b.abort();
  assert.equal(combined.aborted, true, "the deadline source's abort reaches the fetch");
});

test("Q-3028: without AbortSignal.any, combining still works and forwards aborts", () => {
  const any = AbortSignal.any;
  delete AbortSignal.any;
  try {
    assert.equal(typeof AbortSignal.any, "undefined", "the missing-API path is the one under test");
    const a = new AbortController(), b = new AbortController();
    let combined;
    assert.doesNotThrow(() => { combined = combineSignals([a.signal, b.signal]); }, "building the fetch signal never throws on a browser without AbortSignal.any");
    assert.equal(combined.aborted, false);
    a.abort();
    assert.equal(combined.aborted, true, "the replace-choice abort is forwarded");
    const pre = new AbortController(); pre.abort();
    assert.equal(combineSignals([pre.signal, b.signal]).aborted, true, "an already-aborted source aborts the combined signal at once");
  } finally { AbortSignal.any = any; }
});
