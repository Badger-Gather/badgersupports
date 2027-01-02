/* Error references (Nicholas, 4 December 2026, for all three sites and any site that follows;
   the scheme and its reasoning are recorded in ERROR-REFERENCE-ID-RESEARCH-2026-12-04.md in
   the workspace): every error this site shows carries a two-part reference, appended by code
   after the message and anything the message offers to do —

     Reference: E501 · M3T8-2QZK

   The E-number names the kind of error, from the registry below. The incident code names this
   one occurrence: eight Crockford Base32 characters (the alphabet leaves out I, L, O and U, so
   no character reads as another) in two groups of four, minted fresh by the server for each
   error, never stored against a person and never sequential. Characters 1–7 are random
   (35 bits); character 8 is a check character — the first seven read as a base-32 number,
   taken mod 37 — so a code copied down wrong almost always fails incidentCodeValid below and
   can be re-asked for instead of silently finding nothing. A check value that would print as
   one of Crockford's five extra symbols (* ~ $ = U) is never used: the draw is repeated, so
   every printed character comes from the one alphabet.

   An error the browser meets with no answer from the server (a send that never arrived, a
   list that never loaded) shows the E-number alone: there is no server occurrence to name,
   and inventing one would send whoever follows it up looking for a log line that does not
   exist. Those two numbers are CLIENT_TYPES below.

   THE REGISTRY IS APPEND-ONLY. A number, once given, is never reused or moved; a retired
   code keeps its number, struck through in its note, and a new kind takes the next free
   number in its class. Classes: E1xx sign-in, E2xx permission, E3xx not found, E4xx the ask
   cannot be done as asked, E5xx wait and retry, E9xx the site's own error. The classes are
   the same on every site, so a reference reads the same way everywhere; the numbers under
   each class are this site's own. The class generics (E100, E200, …) are what typeFor hands
   back for a code the registry does not name, so an error added before its registry line
   still carries the right class. */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newIncidentCode() {
  for (;;) {
    const bytes = new Uint8Array(7);
    globalThis.crypto.getRandomValues(bytes);
    let value = 0;
    const chars = [];
    for (const b of bytes) {
      const n = b % 32; // 256 is a whole multiple of 32, so no draw is favoured
      value = (value * 32 + n) % 37;
      chars.push(ALPHABET[n]);
    }
    if (value >= 32) continue; // the check character must come from the alphabet: draw again
    chars.push(ALPHABET[value]);
    return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
  }
}

/* A code as a person might type it back: case does not matter, the hyphen is optional, and
   the characters Crockford lets a reader confuse (O for 0, I and L for 1) are read as the
   characters they resemble. Anything else wrong — a substituted, dropped or swapped
   character — fails here. */
export function incidentCodeValid(code) {
  if (typeof code !== "string") return false;
  const clean = code.toUpperCase().replace(/[-\s]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 8) return false;
  let value = 0;
  for (let i = 0; i < 7; i++) {
    const n = ALPHABET.indexOf(clean[i]);
    if (n < 0) return false;
    value = (value * 32 + n) % 37;
  }
  return value < 32 && ALPHABET[value] === clean[7];
}

export const ERROR_TYPES = {
  // E1xx — sign-in
  "auth.required": "E101", // this needs a signed-in staff session first
  "auth.again": "E102", // the sign-in has lapsed; sign in again
  "auth.fresh": "E103", // this needs a sign-in fresher than the one held
  "auth.unavailable": "E110", // sign-in is not available on this copy of the site
  "auth.state": "E111", // the sign-in attempt could not be matched; start it again
  "auth.expired": "E112", // the sign-in attempt took too long; start it again
  "auth.unreachable": "E113", // the sign-in service could not be reached
  "auth.refused": "E114", // the sign-in service refused the attempt
  "rights.session": "E115", // a records request link or session is not live
  // E2xx — permission
  "staff.forbidden": "E201", // signed in, but this account may not do that
  "origin.refused": "E202", // the post did not come from this site's own pages
  // E3xx — not found
  "not.found": "E301", // nothing here answers to that address
  "form.unknown": "E302", // that form is not here
  "page.unknown": "E303", // that page is not here
  "program.unknown": "E304", // that program is not here
  "versions.unknown": "E305", // that version is not here
  "notes.unknown": "E306", // that note is not here
  "file.question": "E307", // that file question is not on the form
  // E4xx — the ask cannot be done as asked
  "body.invalid": "E410", // what was sent could not be read as sent
  "body.too-large": "E411", // what was sent is too large
  "body.type": "E412", // what was sent is of a kind this address does not take
  "file.tooBig": "E413", // the file is too large
  "file.notPdf": "E414", // the file is not a PDF
  "answers.invalid": "E420", // some answers do not fit their questions; each is marked
  "form.closed": "E421", // the form closed before the send arrived
  "mood.unknown": "E422", // that feeling is not one the check-in offers
  "query.refused": "E423", // the address carries a query this route does not take
  "switch.state": "E424", // the switch is not in the state the ask expects
  "switch.confirm": "E425", // switching needs the confirmation word
  "switch.empty": "E426", // a form with nothing on it cannot be switched that way
  "pages.action": "E427", // that page action is not one the site offers
  "edit.conflict": "E430", // the words changed under the edit; reload and save again
  "edit.page": "E431", // that page cannot be edited that way
  "edit.target": "E432", // that edit names something the site does not have
  "edit.value": "E433", // that edit's value does not fit what it edits
  "notes.conflict": "E434", // the note changed under the edit; reload and save again
  "notes.full": "E435", // there is no room for another note
  "notes.shape": "E436", // the note sent does not fit the shape of a note
  "notes.text": "E437", // the note's words do not fit
  "pages.conflict": "E438", // the page changed under the edit; reload and save again
  "settings.conflict": "E439", // the settings changed under the edit; reload and save again
  "settings.date": "E440", // that date does not fit
  "settings.order": "E441", // that order does not fit
  "settings.shape": "E442", // the settings sent do not fit their shape
  "settings.url": "E443", // that address does not fit
  "settings.words": "E444", // those words do not fit
  "records.event": "E445", // that event record does not fit
  "records.mood": "E446", // that check-in record does not fit
  "records.room": "E447", // that room record does not fit
  "records.settings": "E448", // that settings record does not fit
  "versions.conflict": "E449", // that version is already taken
  "refresh.invalid": "E450", // the refresh ask could not be read as sent
  "refresh.refused": "E451", // the refresh ask is not signed as it must be
  "method.not-allowed": "E452", // that way of asking is not one this address takes
  "refresh.too-large": "E453", // the refresh ask is too large
  "rights.kind": "E454", // a records request names a kind the site does not take
  "rights.state": "E455", // a records request is not in the state the ask needs
  "maintenance.level": "E456", // the maintenance level named is not one the site takes
  "form.version": "E457", // the form version named is not one the site takes (row added at the Q-1092 integration, 1 Jan 2027: production gained the code after the registry was written)
  "records.ribbons": "E458", // the ribbons record cannot be read as it stands (row added at the Q-1092 integration, 1 Jan 2027)
  // E5xx — wait and retry
  "rate.limited": "E501", // too many asks in the hour; wait, then send again
  "refresh.soon": "E502", // a refresh ran a moment ago; wait, then ask again
  // E503 and E504 are the browser's own (CLIENT_TYPES below): no server occurrence exists.
  // E9xx — the site's own error
  "server.error": "E900", // the site failed while answering; the log line carries the fault
  "config.missing": "E902", // this copy of the site is missing a setting it needs
  "form.broken": "E903", // the form itself is broken, not the answers
  "pages.unavailable": "E904", // the saved pages could not be read
  "words.unavailable": "E905", // the saved words could not be read
  "words.save": "E906", // the words could not be saved
  "refresh.failed": "E907", // the refresh itself failed
  "refresh.unavailable": "E908", // the refresh service is not available
  "notes.unavailable": "E909", // the saved notes could not be read (row added at the Q-1092 integration, 1 Jan 2027)
};

/* The class generics: the number an error carries when its code has no registry line yet. */
const CLASS_BY_STATUS = new Map([[401, "E100"], [403, "E200"], [404, "E300"], [429, "E500"]]);

export function typeFor(code, status) {
  if (code && ERROR_TYPES[code]) return ERROR_TYPES[code];
  if (CLASS_BY_STATUS.has(status)) return CLASS_BY_STATUS.get(status);
  return status >= 500 ? "E900" : "E400";
}

/* Errors the browser meets with no answer from the server: the E-number alone, never an
   incident code. E503 — a send or save got no answer (the connection failed, or the wait
   ran out). E504 — a list the page reads for itself got no usable answer. */
export const CLIENT_TYPES = { network: "E503", load: "E504" };

export const referenceText = (type, incident) => (incident ? `${type} · ${incident}` : type);
