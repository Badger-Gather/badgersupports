/* Q-2667 (P19-69): the guarded write in writeStatusScopes compares the row's
   checked_at against a snapshot from an earlier read. The column carries
   microsecond precision (stamped by now()); the pg-family drivers return a
   JS Date at millisecond precision, so a snapshot read the ordinary way
   never matches and the narrowed scopes never persist. Every read feeding
   the guard therefore takes checked_at as text, which round-trips exactly.
   These checks pin both the source shape and the SQL behaviour. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshPglite, useAdapter, q, one } from "../netlify/lib/db.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "netlify/lib/staff.mjs"), "utf8");

test("Q-2667: every snapshot read feeding the guarded write takes checked_at as text", () => {
  const reads = src.match(/checked_at::text AS checked_at/g) || [];
  assert.equal(reads.length, 3, "sessionFrom, publishCheck and the writeStatusScopes re-read all read checked_at as text");
  assert.match(src, /checked_at IS NOT DISTINCT FROM \$4::timestamptz/, "the guard itself is unchanged and exact");
  assert.ok(!/SELECT[^\n]*\bmethod, checked_at,/.test(src), "no snapshot read takes the bare timestamptz column");
});

test("Q-2667: a text snapshot matches a microsecond checked_at; a millisecond one does not", async () => {
  useAdapter(await freshPglite());
  await q(`INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, checked_at)
           VALUES ('q2667', 'sub-1', 'Robin Example', '["site.edit"]'::jsonb, now() + interval '1 hour',
                   '2026-06-01 12:00:00.123456+00'::timestamptz)`);
  const row = await one("SELECT scopes, checked_at::text AS checked_at FROM staff_sessions WHERE id_hash = $1", ["q2667"]);
  assert.match(String(row.checked_at), /\.123456/, "the text read preserves the stored microseconds");
  const hit = await q(`UPDATE staff_sessions SET scopes = $2::jsonb, name = $3, checked_at = now()
                         WHERE id_hash = $1 AND checked_at IS NOT DISTINCT FROM $4::timestamptz`,
    ["q2667", JSON.stringify(["site.edit"]), "Robin Example", row.checked_at]);
  assert.equal(hit.rowCount, 1, "the guarded write lands with the exact text snapshot");
  // Reset to the microsecond stamp and try the millisecond-truncated value a JS Date would carry.
  await q("UPDATE staff_sessions SET checked_at = '2026-06-01 12:00:00.123456+00'::timestamptz WHERE id_hash = 'q2667'");
  const miss = await q(`UPDATE staff_sessions SET scopes = $2::jsonb, name = $3, checked_at = now()
                          WHERE id_hash = $1 AND checked_at IS NOT DISTINCT FROM $4::timestamptz`,
    ["q2667", JSON.stringify(["site.edit"]), "Robin Example", new Date("2026-06-01T12:00:00.123Z")]);
  assert.equal(miss.rowCount, 0, "a millisecond snapshot misses, which is the fault this card fixes");
});
