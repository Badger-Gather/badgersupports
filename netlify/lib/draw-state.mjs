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
 * The live answers stay live: currentForm without a draw state — the /api state check a
 * person filling in a form polls, a submission, the staff views — reads the database as
 * before. Only handlePage's visitor draw (pages.mjs) passes a draw state in; the staff
 * preview (previewResponse) draws live too.
 */
import { many } from "./db.mjs";
import { noteGet, noteSet } from "./published.mjs";

export const DRAW_STATE_SCHEMA = "bss.draw-state/1";
export const DRAW_STATE_FRESH_MS = 60 * 60 * 1000;
const KEY = "draw-state";

const usable = (note) => note && note.schema === DRAW_STATE_SCHEMA && typeof note.at === "number"
  && note.settings && typeof note.settings === "object" && note.states && typeof note.states === "object"
  && Array.isArray(note.programsOff);

/* The draw state as it stands: the note when it is fresh, a refresh from the database when
   it is not. A failed refresh falls back to a stale note when one exists; with no note it
   throws, and the draw falls back to its live reads and their own failure answers. */
export async function drawStateNow({ now = Date.now() } = {}) {
  let note = null;
  try { note = await noteGet(KEY); } catch { note = null; }
  if (usable(note) && now >= note.at && now - note.at < DRAW_STATE_FRESH_MS) return note;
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
  try { await noteSet(KEY, fresh); } catch { /* the draw goes on with what it read */ }
  return fresh;
}

/* A save wrote one of the rows the note carries: the note is emptied at once, so the next
   draw refreshes it from the database. Never throws — a save must not fail because the
   note could not be cleared; the 60-minute backstop still bounds the staleness. */
export async function invalidateDrawState() {
  try { await noteSet(KEY, { schema: DRAW_STATE_SCHEMA, at: 0, settings: {}, states: {}, programsOff: [] }); }
  catch (e) { console.error(`draw state: the note could not be invalidated (${e.code || e.message})`); }
}
