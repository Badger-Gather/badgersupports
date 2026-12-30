/* Q-3114: on a mood save conflict (409), sendMood adopted the server's
 * latest version into moodSeen while keeping the editor's rows, so pressing
 * Save again sent the old rows under the new version and overwrote another
 * publisher's mood changes without showing them. The conflict path now
 * advances moodSeen only when the server's moods still match the set the
 * draft started from (the syncMood rule); otherwise the token stays put,
 * the reloaded moods are shown, and a re-Save meets the refusal again
 * instead of overwriting. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");
const send = src.slice(src.indexOf("async function sendMood"), src.indexOf("if (await sendMood())"));

/* The guard condition exactly as written in sendMood's 409 path, evaluated
   against staged server states, so the test pins the shipped condition. */
function guardCondition() {
  const m = send.match(/if \((now && moodSeen && JSON\.stringify\(now\.moodCheckin\?\.\moods \|\| \[\]\) === moodSeen\.values)\) moodSeen = \{ \.\.\.moodSeen, version: now\.version \};/);
  assert.ok(m, "sendMood's 409 path advances moodSeen only under the match guard");
  return new Function("now", "moodSeen", `return (${m[1]});`);
}

const MOODS_A = [{ id: "calm", emoji: "x", label: "Calm", color: "#111111", messages: ["a"] }];
const MOODS_B = [{ id: "calm", emoji: "x", label: "Calm", color: "#222222", messages: ["changed by another publisher"] }];

test("Q-3114: the 409 path never adopts the server version unconditionally", () => {
  assert.ok(!/if \(now\) moodSeen = \{ version: now\.version, values:/.test(send),
    "no unconditional adoption of the reloaded version and values remains in sendMood");
  assert.match(send, /failed\(r, moodProblem\)/, "the conflict is shown in the mood form's own problem box");
});

test("Q-3114: two-publisher conflict — changed moods keep the token, so a re-Save cannot overwrite", () => {
  const advances = guardCondition();
  const draftStart = { version: 7, values: JSON.stringify(MOODS_A) };
  const serverNow = { version: 9, moodCheckin: { moods: MOODS_B } };
  assert.equal(advances(serverNow, draftStart), false,
    "another publisher changed the moods: moodSeen does not advance");
  const moodSeenAfter = advances(serverNow, draftStart) ? { ...draftStart, version: serverNow.version } : draftStart;
  assert.equal(moodSeenAfter.version, 7,
    "a re-Save still sends the version the draft started from, so the server refuses it again instead of taking the old rows over the new moods");
});

test("Q-3114: a conflict from another part's change (moods unchanged) still advances the token", () => {
  const advances = guardCondition();
  const draftStart = { version: 7, values: JSON.stringify(MOODS_A) };
  const serverNow = { version: 9, moodCheckin: { moods: MOODS_A } };
  assert.equal(advances(serverNow, draftStart), true,
    "the server's moods still match the draft's starting set: the token may move to the reloaded version");
});

test("Q-3114: syncMood keeps the same match rule the conflict path now follows", () => {
  const sync = src.slice(src.indexOf("function syncMood()"), src.indexOf("function moodPart()"));
  assert.match(sync, /JSON\.stringify\(now\.moodCheckin\?\.moods \|\| \[\]\) === moodSeen\.values/, "syncMood advances only on a moods match");
});
