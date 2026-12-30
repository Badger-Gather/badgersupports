/* Notes mode's store: the notes editors pin to pages with the edit button, kept as one document
 * beside the published revision (published.mjs), never in the edits file, a revision, or anything
 * a visitor is served. A note is a work record — where it is pinned, what it says, who wrote it,
 * and a fingerprint of what it was pinned to — so the note itself is the only place it lives, and
 * removing one is withdrawing that record, which asks no reason.
 *
 *   { schema: "bss.notes/1", version: n, notes: [note, …] }
 *
 * A note: { id, page: { name, route }, anchor: { kind, id, text }, selector, pos: { dx, dy },
 * text, author, authorId, createdAt, fingerprint, state: "open" | "cleared", clearedAt? }. The anchor's
 * first layer is the edits system's own target for the words; the selector is the way back when
 * those words have been re-rendered, and pos places the pin inside the anchor's box.
 *
 * Every write names the document version it read, and a write from a stale copy is refused (409)
 * with the document as it now stands — the guard the edit save's `expected` gives one word, given
 * here to the whole list, so two editors noting at once cannot silently drop each other's notes.
 * A note is marked cleared by the client, never here: this file stores the state it is given.
 *
 * Beside the document sits one small record per editor (schema "bss.notes-copied/1"): the notes
 * that editor last copied, as { noteId: short hash of the note's words }. A note carries no
 * updated-at and an edit to its words keeps its createdAt, so the words are what tell a changed
 * note from a copied one. The marker holds no note text, is read only by its owner, and a
 * publish never reads it.
 */

import crypto from "node:crypto";
import { HttpError } from "./http.mjs";
import { editorNotesRead, editorNotesWrite, editorCopiedGet, editorCopiedSet } from "./published.mjs";

export const NOTES_SCHEMA = "bss.notes/1";
export const COPIED_SCHEMA = "bss.notes-copied/1";
const NOTES_LIMIT = 1000;

const str = (v, max) => (typeof v === "string" && v.length <= max ? v : null);
const frac = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);

/* The document as it stands, with the condition a write built on this read must carry.
   Only a confirmed-absent key reads as the empty document at version 0: a read error, or a
   stored value that is not a notes document, refuses with notes.unavailable — building a
   write on a false empty document could replace every note the store actually holds. */
async function read() {
  let entry;
  try { entry = await editorNotesRead(); } catch { throw new HttpError(503, "notes.unavailable"); }
  if (entry == null) return { was: { schema: NOTES_SCHEMA, version: 0, notes: [] }, expected: { isNew: true } };
  const was = entry.value;
  if (!was || was.schema !== NOTES_SCHEMA || !Array.isArray(was.notes) || !Number.isInteger(was.version)) throw new HttpError(503, "notes.unavailable");
  return { was, expected: { etag: entry.etag } };
}

async function doc() { return (await read()).was; }

function refuseStale(body, was) {
  if (!Number.isInteger(body?.version)) throw new HttpError(400, "notes.shape");
  if (body.version !== was.version) throw new HttpError(409, "notes.conflict", { version: was.version, notes: was.notes });
}

/* The version check and the write are one conditional store operation (published.mjs,
   editorNotesWrite): if another editor's write landed after this read, the store refuses
   and the caller gets the same 409 refusal refuseStale gives a stale read, carrying the
   document as it now stands — never a silent overwrite of the other editor's notes. */
async function write(readResult, notes) {
  const { was, expected } = readResult;
  const next = { schema: NOTES_SCHEMA, version: was.version + 1, notes };
  let landed;
  try { landed = await editorNotesWrite(next, expected); } catch { throw new HttpError(503, "notes.unavailable"); }
  if (!landed) {
    const now = await read();
    throw new HttpError(409, "notes.conflict", { version: now.was.version, notes: now.was.notes });
  }
  return { version: next.version, notes: next.notes };
}

/* The whole list, as it stands: every editor sees every note, open and cleared alike. The
   caller's own copied marker rides along, so their editor can mark what is new to them. */
export async function listNotes(who) {
  const was = await doc();
  return { version: was.version, notes: was.notes, copied: await copiedOf(who) };
}

/* The marker record's key: a digest of the editor's sign-in subject, so the key carries no
   name or address, and one editor's record is never another's. */
const copiedKey = (who) => crypto.createHash("sha256").update(String(who?.sub || who?.name || "")).digest("hex").slice(0, 32);

async function copiedOf(who) {
  const was = await editorCopiedGet(copiedKey(who)).catch(() => null);
  if (was && was.schema === COPIED_SCHEMA && was.copied && typeof was.copied === "object" && !Array.isArray(was.copied)) return was.copied;
  return {};
}

/* Record what this editor has just copied, replacing the marker whole: the copied block is
   the whole open list, so the marker is too. An id the document no longer holds is dropped —
   it can never be new again. A malformed entry refuses the write, as a malformed note does. */
export async function markCopied(who, body) {
  const sent = body?.copied;
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) throw new HttpError(400, "notes.shape");
  const entries = Object.entries(sent);
  if (entries.length > NOTES_LIMIT) throw new HttpError(400, "notes.shape");
  for (const [id, hash] of entries) {
    if (!/^n[0-9a-f]{12}$/.test(id) || typeof hash !== "string" || !/^[0-9a-f]{8}$/.test(hash)) throw new HttpError(400, "notes.shape");
  }
  const was = await doc();
  const held = new Set(was.notes.map((n) => n.id));
  const copied = Object.fromEntries(entries.filter(([id]) => held.has(id)));
  await editorCopiedSet(copiedKey(who), { schema: COPIED_SCHEMA, copied });
  return { copied };
}

/* A note's words: required, and no longer than the edit box's own limit. */
function noteText(body) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 2000) throw new HttpError(400, "notes.text");
  return text;
}

/* Create a note, change one's words, or mark one cleared. Changing the words leaves the
   fingerprint as it was made: a reworded note does not clear itself. */
async function saveNoteInner(who, body) {
  const r = await read();
  const was = r.was;
  refuseStale(body, was);
  if (body.id != null) {
    const note = was.notes.find((n) => n.id === body.id);
    if (!note) throw new HttpError(404, "notes.unknown");
    if (body.state === "cleared") {
      if (note.state !== "cleared") { note.state = "cleared"; note.clearedAt = new Date().toISOString(); }
    } else {
      note.text = noteText(body);
    }
    return write(r, was.notes);
  }
  if (was.notes.length >= NOTES_LIMIT) throw new HttpError(400, "notes.full");
  const page = body.page && typeof body.page === "object" ? body.page : {};
  const anchor = body.anchor && typeof body.anchor === "object" ? body.anchor : {};
  const pos = body.pos && typeof body.pos === "object" ? body.pos : {};
  const name = str(page.name, 120);
  const route = str(page.route, 200);
  const kind = anchor.kind === "edit-target" || anchor.kind === "selector" ? anchor.kind : null;
  const anchorId = str(anchor.id ?? "", 300);
  const anchorText = str(anchor.text ?? "", 80);
  const selector = str(body.selector, 600);
  /* A fingerprint is the empty string (no digest was available), a bare hash
     written before the format was versioned, or the versioned form
     "fp<n>:<hash>" the edit client now writes (Q-3110): the marker names the
     format the hash was computed under, and a stored fingerprint of any of
     these shapes is kept as written — an older format is never rewritten or
     refused for being old. */
  const fingerprint = typeof body.fingerprint === "string" && /^(|[0-9a-f]{16,64}|fp[0-9]+:[0-9a-f]{16,64})$/.test(body.fingerprint) ? body.fingerprint : null;
  const dx = frac(pos.dx), dy = frac(pos.dy);
  /* The staff page is not a note target (DS-32): its DOM is staff-only, so a note pinned there
     would make every other editors browser resolve its selector against activity the notes
     author cannot see, and the shared cleared state would report the answer back. The check is
     on the exact route segment, so a public page whose name merely starts with the same
     letters is untouched. */
  const staffRoute = route === "/staff" || (route != null && route.startsWith("/staff/"));
  if (name == null || route == null || !route.startsWith("/") || staffRoute || kind == null || anchorId == null || anchorText == null
    || selector == null || fingerprint == null || dx == null || dy == null) throw new HttpError(400, "notes.shape");
  const note = {
    id: `n${crypto.randomBytes(6).toString("hex")}`,
    page: { name, route },
    anchor: { kind, id: anchorId, text: anchorText },
    selector,
    pos: { dx, dy },
    text: noteText(body),
    author: who.name || "",
    /* The stable identity beside the display name (Q-3306): the client tells
       "my notes" from another editor's by this, so a rename or a shared
       display name cannot misattribute a note. Notes stored before this
       field existed carry no authorId and fall back to the name. */
    authorId: who.sub || "",
    createdAt: new Date().toISOString(),
    fingerprint,
    state: "open",
  };
  return write(r, [...was.notes, note]);
}

/* A save refusal carries a short reference the person can quote: it rides on the
   refusal beside the refusal code, and the same pair is logged server-side, so a
   quoted reference finds the refusal that issued it. */
export function noteSaveRef() {
  return `E${crypto.randomInt(100, 1000)}`;
}

export async function saveNote(who, body) {
  try {
    return await saveNoteInner(who, body);
  } catch (e) {
    if (e instanceof HttpError) {
      const ref = noteSaveRef();
      console.error(`notes save refused: ${e.code} (ref ${ref})`);
      e.extra = { ...(e.extra || {}), ref };
    }
    throw e;
  }
}

/* Take one note off the list, whichever state it is in. */
export async function removeNote(who, body) {
  const r = await read();
  const was = r.was;
  refuseStale(body, was);
  if (!was.notes.some((n) => n.id === body.id)) throw new HttpError(404, "notes.unknown");
  return write(r, was.notes.filter((n) => n.id !== body.id));
}

/* Clear all: every note, open and cleared — or, with scope "cleared", only the cleared ones. */
export async function clearNotes(who, body) {
  const r = await read();
  const was = r.was;
  refuseStale(body, was);
  if (body.scope != null && body.scope !== "all" && body.scope !== "cleared") throw new HttpError(400, "notes.shape");
  return write(r, body.scope === "cleared" ? was.notes.filter((n) => n.state !== "cleared") : []);
}
