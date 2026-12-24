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
 * copy stands within the hour, the poll answers from it and runs no statement — a save
 * empties the note, so the next poll after a change refreshes it once. A copy older
 * than the hour refreshes even on the poll, so a save whose invalidation failed still
 * bounds the poll's staleness to the hour (T14-33). A poll must never be the thing
 * that wakes the database hourly to learn nothing changed.
 *
 * A refresh writes its snapshot only over the copy it read (the conditional store
 * write in published.mjs): a save landing during the refresh's database read empties
 * the note, the conditional write is refused, and the refresh reads the rows again —
 * the post-save rows — instead of restoring the old rows as fresh (T14-MF6).
 */
import crypto from "node:crypto";
import { many } from "./db.mjs";
import { noteSet, noteGetEntry, noteSetEntry } from "./published.mjs";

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
let held = null; // { state, noteAt, noteGen }
export function forgetDrawState() { held = null; }

/* The draw state as it stands: the note when it is fresh, a refresh from the database when
   it is not. A failed refresh falls back to a stale note when one exists; with no note it
   throws, and the draw falls back to its live reads and their own failure answers. */
export async function drawStateNow({ now = Date.now(), heldOnly = false } = {}) {
  let entry = null, noteRead = true;
  try { entry = await noteGetEntry(KEY); } catch { entry = null; noteRead = false; }
  let note = entry?.value ?? null;
  const noteAt = usable(note) ? note.at : null;
  /* The note's invalidation generation (P19-17): an emptied note is told from the
     previous emptied note by its gen, so a held copy taken under one invalidation
     never stands under the next one, though both emptied notes read at: 0. */
  const noteGen = () => note?.gen ?? null;
  const heldStands = () => held && usable(held.state) && (!noteRead || (noteAt === held.noteAt && noteGen() === held.noteGen));
  /* Within the hour either way: instances' clocks differ by seconds, and a note dated a
     moment ahead of this instance is the same copy, not a stale one. An emptied note
     (at: 0) is outside the window on either side and still refreshes. */
  const withinHour = (n) => usable(n) && Math.abs(now - n.at) < DRAW_STATE_FRESH_MS;
  /* heldOnly (the form-state poll): a standing copy answers within the hour, zero
     statements. An emptied or missing note — a save, or the first read ever — and a
     copy older than the hour fall through to the refresh below, so the poll's
     staleness is bounded by the same hour even when a save's invalidation failed. */
  if (heldOnly) {
    if (withinHour(note) && note.at > 0) return note;
    if (heldStands() && withinHour(held.state) && held.state.at > 0) return held.state;
  }
  if (withinHour(note)) return note;
  if (heldStands() && withinHour(held.state)) return held.state;
  let fresh = null;
  for (let attempt = 0; attempt < 3; attempt++) {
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
    let result;
    try {
      result = await noteSetEntry(KEY, fresh, entry
        ? { onlyIfMatch: entry.etag, expected: entry.value }
        : { onlyIfNew: true });
    } catch { /* the draw goes on with what it read; the held copy bounds the next read */
      held = { state: fresh, noteAt, noteGen: entry?.value?.gen ?? null };
      return fresh;
    }
    if (result.modified) { held = null; return fresh; }
    /* Refused: the note moved during the read — a save emptied it, or another instance
       refreshed it. Take the copy that now stands as the next attempt's base and read
       the rows again, so the snapshot written is never older than the note it replaces. */
    try { entry = await noteGetEntry(KEY); } catch { entry = null; }
    note = entry?.value ?? null;
    if (withinHour(note) && note.at > 0) return note;
  }
  /* Three refusals in a row: other writers are landing faster than this refresh can
     read. Answer with the rows just read, unstored — the note that stands (emptied or
     newer) makes the next draw refresh again. */
  return fresh;
}

/* A save wrote one of the rows the note carries: the note is emptied at once, so the next
   draw refreshes it from the database. The write is unconditional, and a refresh in
   flight writes only over the copy it read, so this emptying always wins against it.
   Never throws — a save must not fail because the note could not be cleared; the
   60-minute backstop still bounds the staleness. */
export async function invalidateDrawState() {
  held = null;
  try { await noteSet(KEY, { schema: DRAW_STATE_SCHEMA, at: 0, gen: crypto.randomUUID(), settings: {}, states: {}, programsOff: [] }); return true; }
  catch (e) { console.error(`draw state: the note could not be invalidated (${e.code || e.message})`); return false; }
}
