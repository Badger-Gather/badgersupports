/* Q-2557: when a save answers 409, the fresh version is adopted as the
 * draft's base only when this event is not the one that changed. The case
 * that matters most: the 409 reply's event list no longer contains the event
 * being edited — the draft must be preserved on the version it started
 * against, never silently rebased onto the new version.
 *
 * The cases below execute the shipped decision block itself: the block is
 * read out of src/client/staff.js and run verbatim, so what is observed is
 * the code that ships, not a copy of it. If the block's shape changes, the
 * extraction fails and this file fails with it. Nobody in this file is a
 * real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");

/* The block from the fresh lookup to the conflict presentation, exactly as
   shipped (the adoption line restored at 7601fd4 to the baseline form). */
function decisionBlock() {
  const start = SRC.indexOf("const fresh = Array.isArray(r.body.events)");
  const endMark = 'else say2(t("staff.events.conflict"));';
  const end = SRC.indexOf(endMark);
  assert.ok(start >= 0 && end > start, "the 409 decision block is found in staff.js");
  assert.equal(SRC.indexOf("const fresh = Array.isArray(r.body.events)", start + 1), -1, "the block appears exactly once");
  return SRC.slice(start, end + endMark.length);
}

function decide({ ev, startedRecord, events }) {
  const calls = { conflict: [], said: [] };
  const run = new Function(
    "ev", "startedRecord", "r", "seenVersion", "list", "showConflict", "say2", "t",
    `${decisionBlock()}\nreturn { seenVersion, list };`,
  );
  const out = run(
    ev, startedRecord,
    { status: 409, body: { current: "v2", events } },
    "v1", { version: "v1", events: [] },
    (fresh) => calls.conflict.push(fresh),
    (line) => calls.said.push(line),
    (k) => k,
  );
  return { ...out, calls };
}

const MINE = { id: "ev1", title: "Craft Night" };
const STARTED = JSON.stringify(MINE);

test("Q-2557: a 409 reply that no longer lists the event preserves the draft", () => {
  const { seenVersion, calls } = decide({ ev: MINE, startedRecord: STARTED, events: [{ id: "ev9", title: "Another event" }] });
  assert.equal(seenVersion, "v1", "the version the draft started against is kept — the draft is not rebased onto v2");
  assert.deepEqual(calls.conflict, [], "no side-by-side choice is offered for an event that is not there");
  assert.deepEqual(calls.said, ["staff.events.conflict"], "the plain conflict line is what the publisher sees");
});

test("Q-2557: a 409 reply listing this event unchanged adopts the fresh version", () => {
  const { seenVersion, calls } = decide({ ev: MINE, startedRecord: STARTED, events: [MINE] });
  assert.equal(seenVersion, "v2", "this event did not change, so the fresh version is a safe base");
  assert.deepEqual(calls.conflict, []);
});

test("Q-2557: a 409 reply listing this event changed stands it beside the draft for an explicit choice", () => {
  const newer = { id: "ev1", title: "Craft Night — moved to the Union" };
  const { seenVersion, calls } = decide({ ev: MINE, startedRecord: STARTED, events: [newer] });
  assert.equal(seenVersion, "v1", "the draft is not saved over the newer record silently");
  assert.deepEqual(calls.conflict, [newer], "the newer record is shown beside the draft; pressing Save again is the explicit overwrite");
});

test("Q-2557: a brand-new event (no id yet) adopts the fresh version", () => {
  const { seenVersion } = decide({ ev: { title: "New event" }, startedRecord: JSON.stringify({ title: "New event" }), events: [] });
  assert.equal(seenVersion, "v2", "nothing of the publisher's can be overwritten before the event exists");
});
