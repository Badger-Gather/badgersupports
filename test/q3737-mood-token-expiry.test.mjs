/* Q-3737: a mood tap token's claim is kept for seven days and then expires.
 * Inside the seven days a retry with the same token still counts once
 * (Q-3303); at seven days the claim is removed by the next tap, so a retry
 * arriving after that counts as new. Only claim rows are ever removed — the
 * anonymous daily totals in mood_daily are preserved. All tokens and times
 * here are synthetic; the clock is the one recordMood is handed, so the
 * boundary is exercised exactly, before, at and after. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer } from "./helpers.mjs";
import { recordMood, moodCounts } from "../netlify/lib/mood.mjs";
import { one, q } from "../netlify/lib/db.mjs";
import { chicagoDate } from "../src/render/context.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "content/widgets/mood.json"), "utf8"));
const MOOD = CFG.moods[0].id;
const DAY_MS = 24 * 60 * 60 * 1000;
/* Midday in Chicago (18:00 UTC in December), so every instant below falls on
   the Chicago day the arithmetic names. */
const T0 = new Date("2026-12-20T18:00:00.000Z");
const at = (ms) => new Date(T0.getTime() + ms);
const A = "q3737-token-aaaaaaa1";
const B = "q3737-token-bbbbbbb2";
const C = "q3737-token-ccccccc3";

const rows = async () => Number((await one("SELECT count(*)::int AS n FROM mood_tap_tokens")).n);
const tokens = async () => (await q("SELECT token FROM mood_tap_tokens ORDER BY token")).rows.map((r) => r.token);
const dayTotal = async (when) => (await moodCounts(chicagoDate(when), CFG)).total;

test("Q-3737: a retry inside seven days counts once and the claim remains", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(3 * DAY_MS), CFG, A); // the retry, three days on
  assert.equal(await dayTotal(T0), 1, "the first tap counted on its own day");
  assert.equal(await dayTotal(at(3 * DAY_MS)), 0, "the retry inside the window added nothing");
  assert.equal(await rows(), 1, "the claim row is still held");
});

test("Q-3737: a retry one second inside the seven-day boundary counts once", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(7 * DAY_MS - 1000), CFG, A);
  assert.equal(await dayTotal(at(7 * DAY_MS - 1000)), 0, "one second inside, the retry is still a duplicate");
  assert.equal(await rows(), 1, "the claim survives up to the boundary");
});

test("Q-3737: a retry exactly seven days later counts as new, and the first day's total is untouched", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(7 * DAY_MS), CFG, A); // exactly at the boundary
  assert.equal(await dayTotal(at(7 * DAY_MS)), 1, "at seven days the claim has expired, so the tap counts as new");
  assert.equal(await dayTotal(T0), 1, "the anonymous daily total of the first day is preserved");
  assert.equal(await rows(), 1, "the expired claim was replaced by the fresh one, not kept alongside it");
  const claim = await one("SELECT created_at FROM mood_tap_tokens WHERE token = $1", [A]);
  assert.equal(new Date(claim.created_at).getTime(), at(7 * DAY_MS).getTime(), "the surviving claim is the new tap's");
});

test("Q-3737: a later tap removes an expired claim it never presented", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(8 * DAY_MS), CFG, B); // a different visitor's tap, eight days on
  assert.deepEqual(await tokens(), [B], "the expired claim was swept by the later tap");
  await recordMood(MOOD, at(8 * DAY_MS), CFG, A); // the first token presented again, after expiry
  assert.equal(await dayTotal(at(8 * DAY_MS)), 2, "both taps on the later day counted: the expired claim no longer dedupes");
});

test("Q-3737: expiry is anchored to the first claim — a retry inside the window does not extend it", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(6 * DAY_MS), CFG, A); // a retry inside the window: deduped
  assert.equal(await dayTotal(at(6 * DAY_MS)), 0, "the day-six retry added nothing");
  await recordMood(MOOD, at(7 * DAY_MS + 1000), CFG, A); // one second past seven days from the FIRST claim
  assert.equal(await dayTotal(at(7 * DAY_MS + 1000)), 1, "the claim expired from its first claim, not from the retry — the tap counts as new");
});

test("Q-3737: a claim written before this change (database-stamped) also expires", async () => {
  await freshServer();
  /* A legacy row, written the old way: created_at came from the database default.
     Age it in place to eight days old, as a pre-change claim would be. */
  await q("INSERT INTO mood_tap_tokens (token, day, mood) VALUES ($1, $2, $3)", [A, chicagoDate(T0), MOOD]);
  await q("UPDATE mood_tap_tokens SET created_at = $1 WHERE token = $2", [T0.toISOString(), A]);
  await recordMood(MOOD, at(8 * DAY_MS), CFG, B); // any later tap runs the cleanup
  assert.deepEqual(await tokens(), [B], "the legacy claim was swept like any other");
});

test("Q-3737: repeat cleanup is idempotent and daily totals are never removed", async () => {
  await freshServer();
  await recordMood(MOOD, T0, CFG, A);
  await recordMood(MOOD, at(1 * DAY_MS), CFG, B);
  await recordMood(MOOD, at(7 * DAY_MS), CFG, A); // A expired at the boundary: counts new, re-claims
  await recordMood(MOOD, at(7 * DAY_MS), CFG, A); // the same retry again: deduped against the fresh claim
  await recordMood(MOOD, at(9 * DAY_MS), CFG, C); // sweeps B (claimed day 1, cutoff day 2); A (day 7) stays
  assert.deepEqual(await tokens(), [A, C], "only live claims remain after repeated cleanups");
  assert.equal(await dayTotal(T0), 1, "day one's total kept its tap");
  assert.equal(await dayTotal(at(1 * DAY_MS)), 1, "day two's total kept its tap");
  assert.equal(await dayTotal(at(7 * DAY_MS)), 1, "the boundary day counted the re-presented tap once");
  assert.equal(await dayTotal(at(9 * DAY_MS)), 1, "the last tap counted once");
  const sum = await one("SELECT coalesce(sum(n), 0)::int AS n FROM mood_daily");
  assert.equal(Number(sum.n), 4, "the daily totals hold exactly the four accepted taps — cleanup removed none");
});
