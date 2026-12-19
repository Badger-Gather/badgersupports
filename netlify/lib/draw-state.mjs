/* The draw state: the form settings, form switches and program switches a page draw needs,
 * held as one note in the published store (published.mjs) beside the revision, so drawing a
 * page does not wake the database (owner, 8 Dec 2026: "If nobody is using the site, then
 * nothing should be firing"). A form carrying a scheduled intake window is answered
 * no-store (pages.mjs), so the CDN never holds it and every request drew fresh — and every
 * fresh draw read form_settings, form_state and program_state, which under the Estate
 * Monitor's five-minute homepage fetch kept the database awake around the clock.
 *
 * A draw reads the note and refreshes it from the database only when it is older than
 * DRAW_STATE_FRESH_MS (60 minutes). The note carries the raw rows — each form's settings
 * row and switch state, and the programs switched off — never a computed state, so a
 * scheduled window still opens and closes at its exact minute from the held rows. Every
 * save that writes one of those rows invalidates the note at once (saveFormSettings in
 * form-settings.mjs, setSwitch in intake.mjs, setProgramState in programs.mjs — the writes
 * the staff routes in router.mjs make), so a switch a director makes is on the next draw,
 * not within the hour. The 60 minutes is only the backstop for a write this site did not
 * make through those saves.
 *
 * The live answers stay live: currentForm without a draw state — a submission, the
 * staff views — reads the database as before. handlePage's visitor draw (pages.mjs)
 * and the /api state check a form tab polls (router.mjs) pass a draw state in; the
 * staff preview (previewResponse) draws live too. The poll passes heldOnly: while a
 * copy stands, however old, the poll answers from it and runs no statement — a save
 * empties the note, so the next poll after a change refreshes it once, and the page
 * draw's hourly backstop still bounds a write no save made. A poll must never be the
 * thing that wakes the database to learn nothing changed.
 */
import { many } from "./db.mjs";
import { noteGet, noteSet } from "./published.mjs";

export const DRAW_STATE_SCHEMA = "bss.draw-state/1";
export const DRAW_STATE_FRESH_MS = 60 * 60 * 1000;
const KEY = "draw-state";

const usable = (note) => note && note.schema === DRAW_STATE_SCHEMA && typeof note.at === "number"
  && note.settings && typeof note.settings === "object" && note.states && typeof note.states === "object"
  && Array.isArray(note.programsOff);

/* This instance's own copy of a refresh whose note could not be written. The note in the
   published store is the copy every instance shares; when writing it fails (silently,
   below, so a draw never fails for it), a warm instance would otherwise re-read the three
   tables on every draw — the cache-window-shorter-than-the-cadence shape. The held copy
   exists only for that failure: it is taken only when a write (or the read) of the note
   failed, and it stands in only while the shared note is still the copy it was taken
   under — a note that was read and has moved, emptied by a save on any instance or
   refreshed by another, drops it, so a save shows on the next draw everywhere. */
let held = null; // { state, noteAt }
export function forgetDrawState() { held = null; }

/* The draw state as it stands: the note when it is fresh, a refresh from the database when
   it is not. A failed refresh falls back to a stale note when one exists; with no note it
   throws, and the draw falls back to its live reads and their own failure answers. */
export async function drawStateNow({ now = Date.now(), heldOnly = false } = {}) {
  let note = null, noteRead = true;
  try { note = await noteGet(KEY); } catch { note = null; noteRead = false; }
  const noteAt = usable(note) ? note.at : null;
  const heldStands = () => held && usable(held.state) && (!noteRead || noteAt === held.noteAt);
  /* heldOnly (the form-state poll): a standing copy answers at any age, zero
     statements. Only an emptied or missing note — a save, or the first read ever —
     falls through to the refresh below. */
  if (heldOnly) {
    if (usable(note) && note.at > 0) return note;
    if (heldStands() && held.state.at > 0) return held.state;
  }
  /* Within the hour either way: instances' clocks differ by seconds, and a note dated a
     moment ahead of this instance is the same copy, not a stale one. An emptied note
     (at: 0) is outside the window on either side and still refreshes. */
  const withinHour = (n) => usable(n) && Math.abs(now - n.at) < DRAW_STATE_FRESH_MS;
  if (withinHour(note)) return note;
  if (heldStands() && withinHour(held.state)) return held.state;
  let fresh;
  try {
    const [settingsRows, stateRows, programRows] = await Promise.all([
      many("SELECT form_key, version, settings FROM form_settings"),
      many("SELECT form_key, state FROM form_state"),
      many("SELECT program_key, state FROM program_state"),
    ]);
    fresh = {
      schema: DRAW_STATE_SCHEMA, at: Number(now),
      settings: Object.fromEntries(settingsRows.map((r) => [r.form_key, { version: r.version, settings: r.settings }])),
      states: Object.fromEntries(stateRows.map((r) => [r.form_key, r.state])),
      programsOff: programRows.filter((r) => r.state === "off").map((r) => r.program_key),
    };
  } catch (e) {
    if (usable(note) && note.at > 0) return note;
    throw e;
  }
  try { await noteSet(KEY, fresh); held = null; }
  catch { /* the draw goes on with what it read; the held copy bounds the next read */
    held = { state: fresh, noteAt }; }
  return fresh;
}

/* A save wrote one of the rows the note carries: the note is emptied at once, so the next
   draw refreshes it from the database. Never throws — a save must not fail because the
   note could not be cleared; the 60-minute backstop still bounds the staleness. Returns
   true when the note was emptied, false when it could not be: a caller whose reply would
   otherwise read as a clean success must say the draw may lag (form-settings.mjs). */
export async function invalidateDrawState() {
  held = null;
  try { await noteSet(KEY, { schema: DRAW_STATE_SCHEMA, at: 0, settings: {}, states: {}, programsOff: [] }); return true; }
  catch (e) { console.error(`draw state: the note could not be invalidated (${e.code || e.message})`); return false; }
}
