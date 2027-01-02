import { one, tx } from "./db.mjs";
import { HttpError } from "./http.mjs";
import { invalidateDrawState } from "./draw-state.mjs";
import { chicagoInstant } from "../../src/shared/chicago-time.mjs";

/* A form's settings are only what its switch permission governs: its dates, and the Google
   Form link that sends people to a Google Form instead of the built-in form while it is set.
   A form's words — its title, introduction and closed message — are not settings: they are
   the definition's words as changed in Connect (form-wording.mjs), and no other store on
   this site carries a copy of them. */
export const SWITCH_FIELDS = ["opensAt", "closesAt", "deadline", "googleFormUrl"];
export const emptyFormSettings = () => ({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "" });
export function formInstant(value) {
  if (!value) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new HttpError(400, "settings.date");
  const instant = chicagoInstant(...value.split("T"));
  if (!instant) throw new HttpError(400, "settings.date");
  return Date.parse(instant);
}
/* A form with no saved settings takes its definition's shipped intake window (`intakeWindow`) as its
   dates, so a shipped closing date closes it on time; the first save replaces them, version 0 to 1. */
/* A form's settings from its saved row (or no row), as readFormSettings answers them. The
   page draw's held copy of the rows (draw-state.mjs) is read through this same function, so
   a drawn form's settings are the live read's settings, row for row. */
export function settingsFromRow(row, def = null) {
  const shipped = !row && def?.intakeWindow ? Object.fromEntries(["opensAt", "closesAt", "deadline"].filter(k => typeof def.intakeWindow[k] === "string").map(k => [k, def.intakeWindow[k]])) : {};
  /* Only the switch fields are read back: a row saved before the words moved to Connect may
     still carry them, and they are not settings any more. */
  const stored = Object.fromEntries(SWITCH_FIELDS.filter(k => typeof row?.settings?.[k] === "string").map(k => [k, row.settings[k]]));
  return { version: row?.version || 0, ...emptyFormSettings(), ...shipped, ...stored };
}
export async function readFormSettings(key, def = null) {
  return settingsFromRow(await one("SELECT version, settings FROM form_settings WHERE form_key=$1", [key]), def);
}
export function effectiveForm(def, settings, manualState, now = Date.now()) {
  /* A retired form is closed for good: no switch row, saved date or Google Form link can
     open it, and it reads as retired — its own stateReason — never as merely closed for
     now. Its definition is returned with no window, so nothing downstream can quote one. */
  if (def.retired === true) return {
    def: { ...def, state: "closed", intakeWindow: { opensAt: "", closesAt: "", deadline: "" } },
    state: "closed", manualState, stateReason: "retired", settings,
  };
  /* A form with a Google Form link set sends people there instead: its own intake is closed and
     its window blanked, and the link rides on the definition as `elsewhere` (the way onward
     where a page still draws the form) and as `googleForm` (the mark the pages function and the
     link policy send people straight to). The definition's questions and the form's other
     settings are untouched, and clearing the link restores the form below exactly as it was. */
  if (settings.googleFormUrl) return {
    def: { ...def, elsewhere: settings.googleFormUrl, googleForm: settings.googleFormUrl, intakeWindow: { opensAt: "", closesAt: "", deadline: "" } },
    state: "closed", manualState, stateReason: "elsewhere", settings,
  };
  const opens = formInstant(settings.opensAt), closes = formInstant(settings.closesAt), at = Number(now);
  const before = opens !== null && at < opens, after = closes !== null && at >= closes;
  const reason = manualState !== "open" ? "manual" : before ? "scheduled" : after ? "ended" : null;
  return {
    def: { ...def, intakeWindow: { opensAt: settings.opensAt, closesAt: settings.closesAt, deadline: settings.deadline } },
    state: reason ? "closed" : "open", manualState, stateReason: reason, settings,
  };
}
/* One pasted Google Form address: a single https address with no credentials in it, at most
   2,000 characters — the bound the settings field itself allows. */
function googleFormUrlOk(url) {
  if (url.length > 2000) return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === "https:" && !parsed.username && !parsed.password;
}
export function validateFormSettings(input) {
  const keys = ["version", ...SWITCH_FIELDS];
  if (!input || Object.keys(input).some(k => !keys.includes(k)) || !Number.isInteger(input.version) || input.version < 0) throw new HttpError(400, "settings.shape");
  const value = {};
  for (const k of ["opensAt", "closesAt", "deadline"]) {
    if (typeof input[k] !== "string") throw new HttpError(400, "settings.shape");
    formInstant(input[k]); value[k] = input[k];
  }
  if (typeof input.googleFormUrl !== "string") throw new HttpError(400, "settings.shape");
  value.googleFormUrl = input.googleFormUrl.trim();
  if (value.googleFormUrl && !googleFormUrlOk(value.googleFormUrl)) throw new HttpError(400, "settings.url");
  const opens = formInstant(value.opensAt), closes = formInstant(value.closesAt);
  if (opens !== null && closes !== null && opens >= closes) throw new HttpError(400, "settings.order");
  return value;
}

/* The card's Form Settings controls use this write inside their own transaction. */
export async function writeFormSettings(t, key, input, by) {
  const value = validateFormSettings(input);
  const updated = input.version === 0
    ? await t.one("INSERT INTO form_settings(form_key,version,settings,changed_by) VALUES($1,1,$2::jsonb,$3) ON CONFLICT(form_key) DO NOTHING RETURNING version", [key, JSON.stringify(value), by])
    : await t.one("UPDATE form_settings SET version=version+1,settings=$2::jsonb,changed_by=$3,changed_at=now() WHERE form_key=$1 AND version=$4 RETURNING version", [key, JSON.stringify(value), by, input.version]);
  if (!updated) throw new HttpError(409, "settings.conflict");
  await t.query("INSERT INTO form_settings_history(form_key,version,settings,changed_by) VALUES($1,$2,$3::jsonb,$4)", [key, updated.version, JSON.stringify(value), by]);
  return { version: updated.version, ...value };
}
export async function saveFormSettings(key, input, by) {
  validateFormSettings(input);
  const saved = await tx(t => writeFormSettings(t, key, input, by));
  /* The page draw holds these rows in the published store (draw-state.mjs): a save empties
     that note at once, so the next draw reads the new settings from the database. When the
     note cannot be emptied the save still stands — Send reads the database live — but the
     result carries drawError, so the staff reply does not report a clean success while a
     page draw can still show the old settings (the router's purgeError shape). */
  if (await invalidateDrawState()) return saved;
  return { ...saved, drawError: "draw.unavailable" };
}
