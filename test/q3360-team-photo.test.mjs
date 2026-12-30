/* Q-3360: team validation accepts the Connect photo shape ({ uploadId, version })
   that the rest of team.mjs serves, and still rejects malformed photos. */
import test from "node:test";
import assert from "node:assert/strict";
import { teamProblems, TEAM_SCHEMA } from "../src/render/team.mjs";
const person = (photo) => ({ schema: TEAM_SCHEMA, people: [{ id: "p1", slug: "ada-example", name: "Ada Example", title: "Director", role: "Director", group: "directors", bio: ["hi"], photo }] });
test("an { uploadId, version } photo passes validation", () => {
  assert.deepEqual(teamProblems(person({ uploadId: "up-123", version: 3 })), []);
  assert.deepEqual(teamProblems(person({ uploadId: "up-123" })), []);
});
test("genuinely malformed photos are still reported", () => {
  assert.ok(teamProblems(person({ uploadId: 42 })).some((x) => x.includes("photo")));
  assert.ok(teamProblems(person({ nope: true })).some((x) => x.includes("photo")));
  assert.ok(teamProblems(person(42)).some((x) => x.includes("photo")));
});
test("a library photo is still checked against the library", () => {
  assert.ok(teamProblems(person("m-missing"), { media: new Set(["m-other"]) }).some((x) => x.includes("not in media")));
  assert.deepEqual(teamProblems(person("m-other"), { media: new Set(["m-other"]) }), []);
});
