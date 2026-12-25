/* Q-3303: a mood tap whose response is lost must not count twice when the
 * visitor retries. The client mints one token per tap, keeps it until an
 * answer arrives, and reuses it on the retry; the server claims the token
 * and counts only the first claim. Nobody in this file is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer } from "./helpers.mjs";
import { recordMood, moodCounts } from "../netlify/lib/mood.mjs";
import { chicagoDate } from "../src/render/context.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "content/widgets/mood.json"), "utf8"));
const TOKEN = "tap-token-0123456789abcdef";

test("Q-3303: a lost-response retry with the same token counts once", async () => {
  await freshServer();
  const now = new Date();
  await recordMood(CFG.moods[0].id, now, CFG, TOKEN);
  await recordMood(CFG.moods[0].id, now, CFG, TOKEN); // the retry after the lost answer
  const { counts, total } = await moodCounts(chicagoDate(now), CFG);
  assert.equal(counts.find((c) => c.id === CFG.moods[0].id).n, 1, "the same tap counted once");
  assert.equal(total, 1);
});

test("Q-3303: distinct tokens, and taps with no token, each count", async () => {
  await freshServer();
  const now = new Date();
  await recordMood(CFG.moods[0].id, now, CFG, TOKEN);
  await recordMood(CFG.moods[0].id, now, CFG, "tap-token-fedcba9876543210");
  await recordMood(CFG.moods[0].id, now, CFG);
  const { total } = await moodCounts(chicagoDate(now), CFG);
  assert.equal(total, 3);
});

test("Q-3303: the client keeps the tap token until an answer arrives", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/mood.js"), "utf8");
  assert.match(src, /keepPending\(token, btn\.value\)/, "the token is stored before the send");
  assert.match(src, /JSON\.stringify\(\{ mood: btn\.value, token \}\)/, "the token rides with the tap");
  assert.match(src, /if \(answered\) clearPending\(\)/, "only an arrived answer clears it, so a lost answer's retry reuses it");
});
