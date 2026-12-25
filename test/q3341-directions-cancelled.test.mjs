import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BLOCKS } from "../src/render/registry.mjs";
import { makeContext } from "../src/render/context.mjs";
const text = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(new URL("../content/text.json", import.meta.url))).text).map(([k,v])=>[k,v.text]));
test("Q-3341: cancelled events are not presented as scheduled room events", () => {
  const room = { id: "room", published: true, name: "Example Room", address: "1 Example St", steps: [], links: [] };
  const dated = [
    { id: "axed", title: "Cancelled Example", program: "craft", date: "2026-11-05", start: "17:00", end: "18:00", place: "room", status: "cancelled" },
    { id: "next", title: "Upcoming Example", program: "craft", date: "2026-11-06", start: "17:00", end: "18:00", place: "room" },
  ];
  const events = { dated, recurring: [], places: { room: { name: "Example Room" } } };
  const out = String(BLOCKS.directions.render({ id: "b-example", type: "directions", place: "room" }, makeContext({ site: {}, text, today: "2026-11-04", now: Date.parse("2026-11-04T17:00:00-06:00"), builtPaths: ["/directions/", "/about/what-we-do/"], data: { places: { room }, events, eventsState: {} } })));
  assert.doesNotMatch(out, /Cancelled Example/);
  assert.match(out, /Upcoming Example/);
});
