/* The "For AI Agents" guide's schedule rows, from the same published event
   projection the rest of the site reads (src/render/events.mjs).
 *
 * Publication rules (brief §2): a listing reaches the guide only when the
 * projection itself carries it as public. A record is kept out when it is
 * unpublished, cancelled, withdrawn or a draft, and when it carries an
 * audience or visibility other than public. Training reaches the guide only
 * when the record explicitly says its audience is public: a training title
 * alone never qualifies, and leader or internal training is excluded from
 * every category. Free or drop-in status is never derived from missing
 * fields: a row shows only the audience, cost and registration words the
 * record itself carries. */

import { rowsBetween, breakState } from "./events.mjs";

const KEPT_OUT = ["cancelled", "canceled", "withdrawn", "draft"];

/* Whether one projection record may be summarised on the guide at all. */
export function guideEligible(e) {
  if (!e || e.published === false) return false;
  if (KEPT_OUT.includes(e.status)) return false;
  if (e.audience && e.audience !== "public") return false;
  if (e.visibility && e.visibility !== "public") return false;
  return true;
}

const isTraining = (e) => e.training === true;

/* Occurrences from `today`, chronological, cancelled rows out, one row per
   occurrence, duplicates (the same occurrence listed twice) removed. */
function occurrences(src, today, days = 120) {
  const seen = new Set();
  const out = [];
  for (const r of rowsBetween(src, today, days, { includeSkipped: true })) {
    if (r.cancelled) continue;
    const key = `${r.event}@${r.date}@${r.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/* The guide's three schedule categories, each its next three occurrences.
   `peer` also reports the break state, so a confirmed break is named instead
   of listing dates the groups are not meeting. */
export function guideSchedule(src, today) {
  const dated = (src?.dated || []).filter(guideEligible);
  const recurring = (src?.recurring || []).filter(guideEligible);
  const clean = { ...src, dated, recurring };
  /* The rows the timetable builds carry no audience or training fields, so
     the training split is settled on the records themselves, by event id. */
  const entries = [...dated, ...recurring];
  const trainingIds = new Set(entries.filter(isTraining).map((e) => e.id));
  const publicTrainingIds = new Set(entries.filter((e) => isTraining(e) && e.audience === "public").map((e) => e.id));
  const rows = occurrences(clean, today);
  const peerRows = rows.filter((r) => r.program === "peer" && !trainingIds.has(r.event));
  const brk = breakState(clean, today, "peer");
  return {
    peer: { rows: brk ? [] : peerRows.slice(0, 3), break: brk },
    events: { rows: rows.filter((r) => r.program !== "peer" && !trainingIds.has(r.event)).slice(0, 3), break: null },
    training: { rows: rows.filter((r) => publicTrainingIds.has(r.event)).slice(0, 3), break: null },
  };
}
