/* The mood check-in: one tap adds one to today's count for that mood. Nothing records who
   tapped, and nothing here is sent to analytics. */

import crypto from "node:crypto";
import { q, many, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { chicagoDate } from "../../src/render/context.mjs";

/* `cfg`: the check-in's set to answer with — the build's, or a publisher's saved set laid over it
   (router.mjs lays it, from the published settings). Counts are kept under each feeling's id, so a
   saved set that renames a feeling keeps its counts. */
export async function moodCounts(day, cfg = serverContent().mood) {
  const rows = await many("SELECT mood, n FROM mood_daily WHERE day = $1", [day]);
  const by = Object.fromEntries(rows.map((r) => [r.mood, Number(r.n)]));
  const counts = cfg.moods.map((m) => ({ id: m.id, label: m.label, color: m.color, n: by[m.id] || 0 }));
  return { counts, total: counts.reduce((s, c) => s + c.n, 0) };
}

/* The line after a tap, split around the words of it that carry the groups' address. The
   line is a statement, so it stands as plain words; only the words the set names as its
   link (afterLink) are drawn as the link, in the line's own words. A set whose named words
   are not in its line — the line rewritten and the words not — answers with the plain line
   and no link, never with the whole line as the link. */
export function afterParts(cfg) {
  const after = cfg?.after || "";
  const i = cfg?.afterHref && cfg?.afterLink ? after.indexOf(cfg.afterLink) : -1;
  if (i < 0) return { before: after, link: null, rest: "" };
  return { before: after.slice(0, i), link: cfg.afterLink, rest: after.slice(i + cfg.afterLink.length) };
}

/* A tap token is the random value the browser mints for one tap and reuses
   when the tap's answer was lost (Q-3303). Anything not shaped like one is
   ignored, so a tap without a usable token counts exactly as before. */
const TAP_TOKEN = /^[A-Za-z0-9_-]{16,80}$/;

/* A token's claim is kept for seven days (Q-3737): long past any visit that
   could still present it, and no longer. A claim whose created_at is seven
   days old or older is expired. */
const TAP_TOKEN_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export async function recordMood(id, now = new Date(), cfg = serverContent().mood, token = null) {
  const mood = cfg.moods.find((m) => m.id === id);
  if (!mood) throw new HttpError(400, "mood.unknown");
  const day = chicagoDate(now);
  if (typeof token === "string" && TAP_TOKEN.test(token)) {
    /* The token claim and the count are one transaction: a retry carrying the
       same token finds its claim already there and adds nothing. The same
       transaction first removes expired claims, so the cleanup rides the tap
       itself — no timer, nothing runs while the site is idle — and a retry
       arriving after its claim expired is claimed afresh and counts as new.
       Only the claim rows are removed; the daily totals in mood_daily are
       never touched. */
    await tx(async (t) => {
      await t.query("DELETE FROM mood_tap_tokens WHERE created_at <= $1", [new Date(now.getTime() - TAP_TOKEN_KEEP_MS).toISOString()]);
      const claimed = await t.query("INSERT INTO mood_tap_tokens (token, day, mood, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (token) DO NOTHING", [token, day, id, now.toISOString()]);
      if (!claimed.rowCount) return;
      await t.query(`INSERT INTO mood_daily (day, mood, n) VALUES ($1, $2, 1)
           ON CONFLICT (day, mood) DO UPDATE SET n = mood_daily.n + 1`, [day, id]);
    });
  } else {
    await q(`INSERT INTO mood_daily (day, mood, n) VALUES ($1, $2, 1)
           ON CONFLICT (day, mood) DO UPDATE SET n = mood_daily.n + 1`, [day, id]);
  }
  const message = mood.messages[crypto.randomInt(mood.messages.length)];
  return { ok: true, mood: id, message, after: cfg.after, afterParts: afterParts(cfg), ...(cfg.afterHref ? { afterHref: cfg.afterHref } : {}), ...(await moodCounts(day, cfg)) };
}
