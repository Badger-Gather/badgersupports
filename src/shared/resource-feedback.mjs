/* The consolidated resource feedback route (/forms/resource-feedback/): one address, four
   pathways, each resolving to an existing form definition with its own key, switch,
   validation, receipt and queue. The draw (netlify/lib/pages.mjs) resolves the pathway
   server-side from ?path=, the way ?topic= resolves a form topic, and hands the answer to
   the render through the context (ctx.resourceFeedback). Nothing here sends, stores or
   validates answers: a pathway's form keeps posting to its own key, so this module only
   names the routes and their legacy addresses. The words themselves live in the text
   registry (content/text.json, resourceFeedback.*), so they stay editable like every
   other word on the site; each pathway form's Send label lives on its definition as
   submitLabel, so the button reads the same wherever the form is drawn. */

export const RESOURCE_FEEDBACK_PATH = "/forms/resource-feedback/";

/* The four pathways, in chooser order, each naming its existing form key. The stage
   heading, intro and chooser label for a pathway are the registry words
   resourceFeedback.<path>.stage / .intro / .label. */
export const RESOURCE_FEEDBACK_PATHS = Object.freeze({
  suggest: { key: "resource-suggestion", closedIntro: "suggestClosedIntro" },
  update: { key: "resource-update", closedIntro: "updateClosedIntro" },
  problem: { key: "resource-problem", closedIntro: "problemClosedIntro" },
  card: { key: "referral-card-survey", closedIntro: "cardClosedIntro" },
});

export const RESOURCE_FEEDBACK_KEYS = Object.freeze(Object.values(RESOURCE_FEEDBACK_PATHS).map((p) => p.key));

/* The pathway an address names, or null for the chooser: exactly one ?path= value, and
   only one of the four. Anything else (missing, repeated, unknown) is the chooser. */
export function resourceFeedbackPathFromAddress(params) {
  const values = params?.getAll ? params.getAll("path") : [];
  return values.length === 1 && Object.hasOwn(RESOURCE_FEEDBACK_PATHS, values[0]) ? values[0] : null;
}

/* The resource id an address names, or null: exactly one ?resource= value. Whether the
   id names a current listing is judged against the resolved form's own resource list
   (the list withResources filled in), never here. */
export function resourceFeedbackResourceFromAddress(params) {
  const values = params?.getAll ? params.getAll("resource") : [];
  return values.length === 1 && values[0] ? values[0] : null;
}

/* The draw's resolution of one visit: the pathway (null = chooser) and the raw resource
   id the address carried (null = none). The block validates the id against the pathway
   form's resource question before anything is pre-chosen. */
export function resourceFeedbackFromAddress(params) {
  return { path: resourceFeedbackPathFromAddress(params), resource: resourceFeedbackResourceFromAddress(params) };
}

/* The legacy form addresses and the pathway each one moves to. The forms themselves stay
   defined (their preview pages, switches and queues are untouched); only a GET visit to
   the old address moves. */
export const RESOURCE_FEEDBACK_LEGACY = Object.freeze({
  "/forms/resource-suggestion": "suggest",
  "/forms/resource-update": "update",
  "/forms/resource-problem": "problem",
  "/forms/referral-card-survey": "card",
});

/* Where a legacy address goes, with ?resource= carried over when the visit named one
   (no other query survives: answers and contact details never travel in an address).
   Null when the address is not one of the four legacy form addresses. The pathname is
   matched with or without its final slash, the way the site's other redirects match. */
export function resourceFeedbackRedirect(pathname, params) {
  const asked = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const path = RESOURCE_FEEDBACK_LEGACY[asked];
  if (!path) return null;
  const resource = resourceFeedbackResourceFromAddress(params);
  return `${RESOURCE_FEEDBACK_PATH}?path=${path}${resource ? `&resource=${encodeURIComponent(resource)}` : ""}`;
}

/* Whether a resource id names a current listing on a form definition: the definition's
   resource question carries the live visible list (withResources), so the id is current
   exactly when that list holds it. A form with no resource question (suggest, card)
   never pre-chooses anything, so the id counts as not known there. */
export function resourceFeedbackResourceKnown(def, id) {
  if (!def || !id) return false;
  for (const s of def.sections || []) {
    for (const q of s.questions || []) {
      if (q.type === "resource") return (q.resources || []).some((r) => r.id === id);
    }
  }
  return false;
}
