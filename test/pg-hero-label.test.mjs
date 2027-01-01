/* The approved groups opening (heroLayout "k") names its one filled action
   for the week only when a confirmed meeting stands in it. Every other
   state of the same visit machinery — a break, an unconfirmed time, a
   cancellation with no other meeting, an empty week, an unreadable feed —
   names the schedule instead. The states are the visit states themselves;
   no scheduling behaviour changes. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderBlock } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
import { resolveText } from "../src/shared/text.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url), "utf8"));
const block = {
  id: "b-pg-intro", type: "program", variant: "feature", program: "peer", heading: "h1",
  heroLayout: "k", title: "Drop In to a Peer Support Group",
  lead: "A free, student-led hour to talk, listen and connect.",
  body: ["No sign-ups — just walk in."],
  upcoming: { source: "events", program: "peer" },
  primary: { label: "Find a Group This Week", href: "#b-pg-days", icon: "calendar" },
};
const ctx = (data, today) => makeContext({ site: {}, media: { items: [] }, data, text: resolveText(registry), today });
const label = (data, today = "2026-10-20") => {
  const out = String(renderBlock(block, ctx(data, today)));
  const m = /class="pgk-cta"[^>]*>([^<]+) <span/.exec(out);
  assert.ok(m, "the opening renders its one filled action");
  return m[1];
};
const weekly = (extra = {}) => ({ id: "w1", title: "Peer support group", program: "peer", weekday: 6, start: "17:00", end: "18:00", from: null, until: null, skip: [], breaks: [], ...extra });
const feed = (recurring, dated = []) => ({ events: { recurring, dated, places: {} }, eventsState: {} });

test("a confirmed meeting this week keeps the week's name on the action", () => {
  assert.equal(label(feed([weekly()])), "Find a Group This Week");
});

test("a break names the schedule, not the week", () => {
  const onBreak = weekly({ breaks: [{ from: "2026-10-19", until: "2026-10-30", label: "Winter Break" }] });
  assert.equal(label(feed([onBreak])), "View Group Schedule");
});

test("an unconfirmed time names the schedule, not the week", () => {
  // 2026-03-08 01:30 is the spring-forward hour in Chicago: it never occurs,
  // so the meeting's time cannot be confirmed.
  const dated = [{ id: "u1", title: "Peer support group", program: "peer", date: "2026-03-08", start: "01:30", end: "02:30" }];
  assert.equal(label(feed([], dated), "2026-03-03"), "View Group Schedule");
});

test("a cancellation with no other meeting names the schedule, not the week", () => {
  assert.equal(label(feed([weekly({ skip: ["2026-10-24"] })])), "View Group Schedule");
});

test("an empty week names the schedule, not the week", () => {
  assert.equal(label(feed([])), "View Group Schedule");
});

test("an unreadable feed names the schedule, not the week", () => {
  const data = feed([weekly()]);
  data.eventsState = { stale: true };
  assert.equal(label(data), "View Group Schedule");
});
