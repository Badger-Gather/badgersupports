/* The idle-poll guarantee (11 December 2026): two untouched minutes and a tab makes
   no further network ask; a hidden tab pauses at once; an unchanged answer backs
   the interval off, a changed answer or a touch puts it back. The clock, the timers
   and the document are fakes, so two minutes pass in a line. */

import test from "node:test";
import assert from "node:assert/strict";
import { createIdlePoll, IDLE_STOP_MS } from "../src/client/idle-poll.js";

/* A fake tab: a clock the test moves, timers that fire when it passes them, and a
   document that records its listeners so a touch or a hide can be delivered. */
function tab() {
  let clock = 1_000_000;
  let seq = 0;
  const timers = new Map(); // id -> { at, fn }
  const listeners = new Map(); // name -> Set of fns
  const doc = {
    visibilityState: "visible",
    hidden: false,
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
  };
  const fire = (name) => { for (const fn of [...(listeners.get(name) || [])]) fn(); };
  return {
    doc,
    now: () => clock,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: clock + ms, fn }); return id; },
    clearTimer: (id) => timers.delete(id),
    /* Move the clock, firing each timer as its moment passes. Polls are async, so
       the microtask queue is drained after every firing. */
    async advance(ms) {
      const until = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].fn();
        await Promise.resolve(); await Promise.resolve();
      }
      clock = until;
      await Promise.resolve(); await Promise.resolve();
    },
    touch: () => fire("pointerdown"),
    hide() { doc.visibilityState = "hidden"; doc.hidden = true; fire("visibilitychange"); },
    show() { doc.visibilityState = "visible"; doc.hidden = false; fire("visibilitychange"); },
    pending: () => timers.size,
    listening: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

function poller(t, { baseMs = 30_000, answers = [], ...rest } = {}) {
  const asks = [];
  let n = 0;
  const idle = createIdlePoll({
    baseMs,
    poll: async () => { asks.push(t.now()); return answers[Math.min(n++, answers.length - 1)] ?? `a${n}`; },
    initialAnswer: answers.length ? "initial" : null,
    doc: t.doc, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer,
    ...rest,
  });
  return { idle, asks };
}

test("the bound is two untouched minutes, and then no ask at all", async () => {
  assert.equal(IDLE_STOP_MS, 2 * 60_000);
  const t = tab();
  const { idle, asks } = poller(t); // a changing answer every time: no backoff
  const t0 = t.now();
  await t.advance(10 * 60_000);
  assert.deepEqual(asks.map((a) => a - t0), [30_000, 60_000, 90_000],
    "asks at 30s, 60s, 90s — the 120s ask is the idle stop, not a poll");
  assert.equal(idle.stopped, true);
  await t.advance(24 * 60 * 60_000);
  assert.equal(asks.length, 3, "a day untouched is still three asks, then silence");
  t.touch();
  await Promise.resolve();
  assert.equal(asks.length, 4, "the first touch asks at once");
  assert.equal(idle.stopped, false);
});

test("a hidden tab pauses immediately and resumes on return", async () => {
  const t = tab();
  const { asks } = poller(t);
  const t0 = t.now();
  await t.advance(10_000);
  t.hide();
  assert.equal(t.pending(), 0, "the pending ask is cancelled the moment the tab hides");
  await t.advance(10 * 60_000);
  assert.deepEqual(asks, [], "nothing asked while hidden, however long");
  t.show();
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(asks.map((a) => a - t0), [610_000], "returning asks at once: an ask fell due while away");
});

test("a brief hide before anything is due asks nothing on return", async () => {
  const t = tab();
  const { asks } = poller(t);
  const t0 = t.now();
  await t.advance(10_000);
  t.hide();
  await t.advance(5_000);
  t.show();
  await Promise.resolve();
  assert.deepEqual(asks, [], "no ask was due, so none is made");
  await t.advance(30_000);
  assert.deepEqual(asks.map((a) => a - t0), [30_000], "the rhythm resumes from the last ask");
});

test("an unchanged answer doubles the interval; the idle stop still bounds it", async () => {
  const t = tab();
  const { asks } = poller(t, { answers: ["initial"] }); // every answer the initial one
  const t0 = t.now();
  await t.advance(10 * 60_000);
  assert.deepEqual(asks.map((a) => a - t0), [30_000, 90_000],
    "30s, then backed off to 60s; the next would fall past the two-minute stop");
});

test("a changed answer puts the interval back to the base", async () => {
  const t = tab();
  // base 10s so several turns fit inside the idle bound: same, same, changed, same…
  const { asks } = poller(t, { baseMs: 10_000, answers: ["initial", "initial", "moved", "moved", "moved"] });
  const t0 = t.now();
  await t.advance(115_000);
  assert.deepEqual(asks.map((a) => a - t0), [10_000, 30_000, 70_000, 80_000, 100_000],
    "10s, +20s, +40s, the change resets to +10s, then unchanged backs off to +20s");
});

test("a touch resets the backoff and the idle clock", async () => {
  const t = tab();
  const { asks } = poller(t, { answers: ["initial"] });
  const t0 = t.now();
  await t.advance(100_000); // asks at 30s and 90s; interval now 120s, idle stop at 120s
  t.touch();                // backoff and idle clock restart: next ask 30s after the last
  await t.advance(200_000);
  assert.deepEqual(asks.map((a) => a - t0), [30_000, 90_000, 120_000, 180_000],
    "after the touch: base 30s again, then backoff, then the stop two minutes after it");
});

test("the form rhythm: one ask inside two untouched minutes", async () => {
  const t = tab();
  const { asks } = poller(t, { baseMs: 60_000, answers: ["initial"] });
  await t.advance(60 * 60_000);
  assert.equal(asks.length, 1, "60s ask, the backed-off next falls past the stop");
});

test("the events rhythm: no periodic ask without a touch", async () => {
  const t = tab();
  const { asks } = poller(t, { baseMs: 5 * 60_000, answers: ["blocks"] });
  await t.advance(60 * 60_000);
  assert.deepEqual(asks, [], "the five-minute ask never falls due inside two untouched minutes");
  t.touch();
  await Promise.resolve();
  assert.equal(asks.length, 1, "a touch asks");
});

test("a poller whose page is gone removes its listeners and asks no more", async () => {
  const t = tab();
  let connected = true;
  const { asks } = poller(t, { alive: () => connected });
  connected = false;
  await t.advance(60_000);
  assert.deepEqual(asks, []);
  assert.equal(t.listening(), 0, "no listener is left on the document");
  t.touch();
  await Promise.resolve();
  assert.deepEqual(asks, []);
});

test("Q-1400: a forced ask queued behind a long poll expires at the idle boundary", async () => {
  const t = tab();
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  const idle = createIdlePoll({
    baseMs: 30_000,
    poll: async () => { calls++; await gate; return "a"; },
    doc: t.doc, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer,
  });
  idle.touch(true);
  assert.equal(calls, 1, "the first forced ask is in flight");
  idle.touch(true);
  await t.advance(IDLE_STOP_MS + 1_000);
  release();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  assert.equal(calls, 1, "the queued force did not run past the boundary");
  assert.equal(idle.stopped, true, "the idle stop stands");
});

test("Q-1400: a poll that lands after a touch does not recompute the interval over the touch's reset", async () => {
  const t = tab();
  let calls = 0;
  let release;
  const idle = createIdlePoll({
    baseMs: 30_000,
    poll: async () => { calls++; if (calls === 2) await new Promise((r) => { release = r; }); return "same"; },
    initialAnswer: "same",
    doc: t.doc, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer,
  });
  await t.advance(30_000);
  assert.equal(calls, 1, "the first poll ran and doubled the interval");
  await t.advance(60_000);
  assert.equal(calls, 2, "the second poll is in flight on the doubled interval");
  t.touch();
  release();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await t.advance(30_000);
  assert.equal(calls, 3, "the next ask came one base interval later, so the reset survived the late answer");
});
