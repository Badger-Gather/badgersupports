import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
const read = (p) => JSON.parse(fs.readFileSync(new URL("../" + p, import.meta.url)));
const text = Object.fromEntries(Object.entries(read("content/text.json").text).map(([k, v]) => [k, v.text]));
const render = (dated) => {
  const events = { dated, recurring: [], places: { room: { name: "Example Room", href: "/directions/room/" } } };
  return String(BLOCKS.events.render({ id: "b-ev", type: "events", title: "Events", source: "events", program: "craft", recent: 4 }, makeContext({ site: {}, media: read("media/manifest.json"), text, today: "2026-11-04", now: Date.parse("2026-11-04T12:00:00-06:00"), builtPaths: ["/directions/room/"], data: { events, eventsState: {} } })));
};
test("Q-3342: registration events offer sign-up, and cancelled recent events are marked cancelled", () => {
  const up = render([{ id: "reg", title: "Registration Night", program: "craft", date: "2026-11-10", start: "17:00", end: "18:00", place: "room", signup: "link", signupUrl: "https://example.org/signup" }]);
  assert.match(up, /href="https:\/\/example\.org\/signup"/, up);
  assert.match(up, /Sign-Up Needed/);
  assert.doesNotMatch(up, /Drop in/);
  const past = render([{ id: "axed", title: "Axed Night", program: "craft", date: "2026-11-01", start: "17:00", end: "18:00", place: "room", status: "cancelled", media: "m-people-nostalgic" }]);
  assert.match(past, /cancelled-tag/, past);
  assert.match(past, /Cancelled/);
});
