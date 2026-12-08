/* The Programming Feedback form's craft_activity choices, generated at build time from the
 * craft nights in the events list the build already read (Connect's public list in a
 * production build, the fixture otherwise — ops/build.mjs loadContent).
 *
 * Nicholas's decision (7 Dec 2026, 15:10 CST): the choices pull from the list of craft
 * nights. That list is the one this site's build reads from Connect (ops/connect-feed.mjs):
 * the events a director made public, mapped to the craft program by content/connect-feed.json.
 * Newest first; the same activity offered more than once appears once, at its most recent
 * date. "Other" is not generated here: the question's allowOther adds it, last, at render.
 *
 * When the list holds no craft nights the build keeps the definition's committed options —
 * the last good list — rather than writing an empty question (the definition's own options
 * are the fallback this function returns untouched).
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/* An event's title as a choice label, in the form's own voice: the "Craft night:" series
 * prefix Connect's titles carry is the section's name already, so it comes off; the rest
 * stands as written, with its first letter capitalised. */
export function craftLabel(title) {
  const words = String(title || "").replace(/^craft night\s*:\s*/i, "").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/* A label as an option id, in the definition's own shape (ID_RE in src/shared/forms.mjs:
 * lower case, digits and underscores, at most 40 characters). */
export function craftOptionId(label) {
  const slug = String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/g, "");
  return /^[a-z]/.test(slug) ? slug : "";
}

/* The generated choices for one events list: dated craft-program events, newest first
 * (an event's last day is its endDate when it has one), one choice per activity. */
export function craftActivityOptions(events, fallback = []) {
  const dated = (events?.dated || []).filter((e) => e && e.program === "craft" && DAY.test(e.date || "") && craftLabel(e.title));
  dated.sort((a, b) => String(b.endDate || b.date).localeCompare(String(a.endDate || a.date)) || String(b.date).localeCompare(String(a.date)) || craftLabel(a.title).localeCompare(craftLabel(b.title)));
  const seen = new Set();
  const out = [];
  for (const e of dated) {
    const label = craftLabel(e.title);
    const id = craftOptionId(label);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out.length ? out : fallback;
}

/* The form definition with its craft_activity choices generated from the events list.
 * Returns the definition unchanged when it is not the Programming Feedback form, has no
 * craft_activity question, or the list holds no craft nights (the fallback). */
export function withCraftActivityOptions(def, events) {
  if (!def || def.key !== "programming-feedback") return def;
  for (const s of def.sections || []) for (const q of s.questions || []) {
    if (q.id !== "craft_activity" || !Array.isArray(q.options)) continue;
    const generated = craftActivityOptions(events, q.options);
    if (generated === q.options) return def;
    const out = structuredClone(def);
    for (const s2 of out.sections) for (const q2 of s2.questions || []) if (q2.id === "craft_activity") q2.options = generated;
    return out;
  }
  return def;
}
