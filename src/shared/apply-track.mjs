/* The one application address (/forms/apply/) and the two tracks it serves: each track is
   one of the existing application forms, with its own key, switch, questions, draft and
   receipt. The address names a track, never an answer: a track value the site does not
   offer, or more than one of them, names no track at all. */

export const APPLY_PATH = "/forms/apply/";
export const APPLY_TRACKS = Object.freeze({ volunteer: "volunteer-application", paid: "staff-application" });
export const APPLY_FORMS = Object.freeze(Object.values(APPLY_TRACKS));

export function applyTrackFromAddress(params) {
  const values = params.getAll("track");
  return values.length === 1 && Object.hasOwn(APPLY_TRACKS, values[0]) ? values[0] : null;
}

export function trackForForm(key) {
  return Object.keys(APPLY_TRACKS).find((track) => APPLY_TRACKS[track] === key) || null;
}

export const applyHref = (track) => `${APPLY_PATH}?track=${track}`;
