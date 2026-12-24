/* The mood check-in: one tap adds one to today's count for that mood. Nothing records who
   tapped, and nothing here is sent to analytics. */

import crypto from "node:crypto";
import { q, many } from "./db.mjs";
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

export async function recordMood(id, now = new Date(), cfg = serverContent().mood) {
  const mood = cfg.moods.find((m) => m.id === id);
  if (!mood) throw new HttpError(400, "mood.unknown");
  const day = chicagoDate(now);
  await q(`INSERT INTO mood_daily (day, mood, n) VALUES ($1, $2, 1)
           ON CONFLICT (day, mood) DO UPDATE SET n = mood_daily.n + 1`, [day, id]);
  const message = mood.messages[crypto.randomInt(mood.messages.length)];
  return { ok: true, mood: id, message, after: cfg.after, afterParts: afterParts(cfg), ...(cfg.afterHref ? { afterHref: cfg.afterHref } : {}), ...(await moodCounts(day, cfg)) };
}
