/* The words on this site's forms as changed in Connect (Connect's formwords.mjs).
 *
 * The base: each form's words, under the slot ids src/shared/forms.mjs gives them, go to Connect's
 * publicFormDefinitions the first time this instance draws that version of the form, and again whenever those words
 * change. Connect can only edit a slot it was sent. A send that fails is tried again a minute later; it never stops a
 * form from being drawn.
 *
 * The changes: publicFormWording, read at most once a minute per instance. Connect lists only forms ever edited, and
 * only their changed slots; `slots: {}` means every word was put back. A failed read keeps the last good answer this
 * instance had, or none, in which case forms show the site's own words. Nothing about who edited is received.
 */
import { call, serviceConfigNow, canonicalJson, sha256Hex } from "./connect.mjs";
import { wordingSlots, withWording } from "../../src/shared/forms.mjs";
import { one } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";

export const FORM_WORDING_SCHEMA = "bss.form-wording/1";
const FRESH_MS = 5 * 60_000; // a form tab polls its state every minute; the words behind it need not be re-asked of Connect each time
const RETRY_MS = 60_000;
const TIMEOUT_MS = 4000;
const sent = new Map();          // form key -> { sig, until } : the base this instance last sent, or a failed send's wait
let read = { until: 0, forms: null, source: "" };
let readGen = 0;                 // bumped whenever the read cache is dropped, so a read already in flight cannot put back what a save cleared

export function forgetFormWording() { sent.clear(); readGen++; read = { until: 0, forms: null, source: "" }; }

async function postBase(cfg, def, slots) {
  const r = await call(cfg, { action: "publicFormDefinitions", forms: [{ id: def.key, version: def.version, slots }] }, { timeout: TIMEOUT_MS });
  if (!Array.isArray(r.forms) || r.forms[0]?.id !== def.key) throw Object.assign(new Error("Unexpected reply"), { code: "connect.bad-reply" });
}

async function sendBase(cfg, def, now) {
  const slots = wordingSlots(def);
  if (!Object.keys(slots).length) return;
  const sig = `${cfg.url}|${def.version}|${sha256Hex(canonicalJson(slots))}`;
  const was = sent.get(def.key);
  if (was && (was.sig === sig || (was.failedSig === sig && was.until > now))) return;
  try {
    await postBase(cfg, def, slots);
    sent.set(def.key, { sig });
  } catch (e) {
    console.error(`form wording: the base for ${def.key} could not be sent (${e.code || "error"})`);
    sent.set(def.key, { ...was, failedSig: sig, until: now + RETRY_MS });
  }
}

async function changesNow(cfg, now) {
  if (read.source === cfg.url && read.until > now) return read.forms;
  const gen = readGen;
  let forms = read.source === cfg.url ? read.forms : null;
  try {
    const r = await call(cfg, { action: "publicFormWording" }, { timeout: TIMEOUT_MS });
    if (r.schema !== FORM_WORDING_SCHEMA || !r.forms || typeof r.forms !== "object" || Array.isArray(r.forms)) throw Object.assign(new Error("Unexpected reply"), { code: "connect.bad-reply" });
    forms = r.forms;
  } catch (e) {
    console.error(`form wording: Connect's changes could not be read (${e.code || "error"})`);
  }
  if (gen === readGen) read = { until: now + FRESH_MS, forms, source: cfg.url };
  return forms;
}

/* The form as it should read now. Without Connect set up, the form as it came. */
export async function wordedForm(def, { now = Date.now() } = {}) {
  now = Number(now); // callers pass a Date as often as a timestamp; the cache arithmetic below needs a number
  const cfg = serviceConfigNow();
  if (!cfg || !def?.key) return def;
  await sendBase(cfg, def, now);
  const changes = (await changesNow(cfg, now))?.[def.key]?.slots;
  return withWording(def, changes);
}

/* ------------------------------------------------------------ the second door: saving from here
 *
 * The staff pages on this site are the second door onto the same store (the first is Connect's own
 * wording editor). A director holding a form's switch line who changes its title, introduction or
 * closed message here saves through publicSaveFormWording, signed like every other service call;
 * Connect checks the named person against its own records — active, no password change outstanding,
 * and holding the form's forms.switch line — so this site's say-so alone cannot widen who may save.
 * Nothing is written to this site's own stores: form_settings keeps only the switch fields, exactly
 * as the combine left it, and the words are read back the usual way (publicFormWording) — on a save
 * the read cache is dropped, so the next draw shows the new words at once instead of a minute later.
 *
 * The save is not a transaction across the two sites, and does not pretend to be: the words go
 * first, so a words failure (502 words.save) leaves the local save unattempted, while a local
 * failure after the words landed leaves the words changed — an edit, not half an edit. A save
 * Connect refuses as stale is the one refusal the reply can be told apart from the rest: it carries
 * the current version and base digest, and either one differing from what was sent means the words
 * moved under the saver (409 settings.conflict, the code the settings screens already reload on);
 * a refusal carrying the same version and digest changed nothing, which is the answer a saver whose
 * words already read as asked needs, so it is taken as saved. Any other failure is 502 words.save.
 */

export const WORD_FIELDS = ["title", "introduction", "closedMessage"];
const TITLE_MAX = 200;    /* the title field's own bound, as the settings screens draw it */
const FIELD_MAX = 8000;   /* the introduction field's own bound */
const WORD_MAX = 4000;    /* one slot's bound: SLOT_MAX in src/shared/forms.mjs, WORDS_MAX in Connect */

const wordsBad = () => new HttpError(400, "settings.words");

/* The current definition before any wording is laid on: the shipped file, or the newer version
   published from Connect — the resolution currentForm (intake.mjs) makes before wordedForm. */
async function baseForm(key) {
  const shipped = serverContent().forms[key] || null;
  const published = await one("SELECT definition FROM form_versions WHERE form_key = $1 ORDER BY version DESC LIMIT 1", [key]);
  let def = shipped;
  if (published && (!shipped || published.definition.version > shipped.version)) def = published.definition;
  if (!def) throw new HttpError(404, "form.unknown");
  return def;
}

/* The three word fields as the slots they change, checked the way the settings fields were checked
   when they were settings. The introduction is the one field that is not one slot: it maps onto
   intro.<i> positionally, and only when the shipped introduction is a list of plain paragraphs of
   the same count (or a single string, intro.0) — anything else has no positional meaning, and the
   save is refused rather than the words being reshaped to fit. */
function wordChanges(def, fields) {
  const changes = {};
  if (fields.title !== undefined) {
    const v = fields.title;
    if (typeof v !== "string" || !v.trim() || v.trim().length > TITLE_MAX) throw wordsBad();
    changes.title = v.trim();
  }
  if (fields.closedMessage !== undefined) {
    const v = fields.closedMessage;
    if (typeof v !== "string" || !v.trim() || v.trim().length > WORD_MAX) throw wordsBad();
    changes.closedMessage = v.trim();
  }
  if (fields.introduction !== undefined) {
    const v = fields.introduction;
    if (typeof v !== "string" || v.length > FIELD_MAX) throw wordsBad();
    const paragraphs = v.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    const parts = typeof def.intro === "string" ? [def.intro] : Array.isArray(def.intro) ? def.intro : null;
    if (!parts || !parts.length || parts.some(p => typeof p !== "string") || paragraphs.length !== parts.length) throw wordsBad();
    paragraphs.forEach((p, i) => { if (p.length > WORD_MAX) throw wordsBad(); changes[`intro.${i}`] = p; });
  }
  return changes;
}

/* The base, sent now and awaited — a save builds on the base it names, so a failed send stops it. */
async function sendFormBase(cfg, def) {
  const slots = wordingSlots(def);
  if (Object.keys(slots).length) {
    await postBase(cfg, def, slots);
    sent.set(def.key, { sig: `${cfg.url}|${def.version}|${sha256Hex(canonicalJson(slots))}` });
  }
  return slots;
}

/* Connect's current overrides for one form, read now rather than from the minute's cache; the read
   refreshes the cache too, so what the site draws next is at most this old. */
async function freshWording(cfg, key) {
  const gen = readGen;
  const r = await call(cfg, { action: "publicFormWording" }, { timeout: TIMEOUT_MS });
  if (r.schema !== FORM_WORDING_SCHEMA || !r.forms || typeof r.forms !== "object" || Array.isArray(r.forms)) throw Object.assign(new Error("Unexpected reply"), { code: "connect.bad-reply" });
  if (gen === readGen) read = { until: Date.now() + FRESH_MS, forms: r.forms, source: cfg.url };
  return r.forms[key] || null;
}

function dropWordingReads() { readGen++; read = { until: 0, forms: null, source: "" }; }

/* Save a form's changed word fields to Connect. `fields` carries only the fields that differ from
   the words the form currently reads (the router compares); slots that already read as asked are
   left out of the call, and if none remain there is nothing to save. */
export async function saveStaffWords(key, fields, who) {
  const cfg = serviceConfigNow();
  if (!cfg) throw new HttpError(503, "words.unavailable");
  const def = await baseForm(key);
  const changes = wordChanges(def, fields);
  let baseSlots;
  try { baseSlots = await sendFormBase(cfg, def); } catch { throw new HttpError(502, "words.save"); }
  let current;
  try { current = await freshWording(cfg, key); } catch { throw new HttpError(502, "words.save"); }
  const effective = wordingSlots(withWording(def, current?.slots));
  for (const slot of Object.keys(changes)) if (changes[slot] === effective[slot]) delete changes[slot];
  if (!Object.keys(changes).length) return;
  const expectedVersion = current?.version || 0;
  const baseSha256 = sha256Hex(canonicalJson(baseSlots));
  try {
    await call(cfg, { action: "publicSaveFormWording", form: key, actor: who?.sub || "", expectedVersion, baseSha256, changes }, { timeout: TIMEOUT_MS });
  } catch (e) {
    const rep = e?.code === "connect.refused" ? e.reply : null;
    if (rep && typeof rep === "object") {
      const moved = (typeof rep.version === "number" && rep.version !== expectedVersion) || (typeof rep.baseSha256 === "string" && rep.baseSha256 !== baseSha256);
      if (moved) throw new HttpError(409, "settings.conflict");
      if (typeof rep.version === "number" || typeof rep.baseSha256 === "string") { dropWordingReads(); return; }
    }
    throw new HttpError(502, "words.save");
  }
  dropWordingReads();
}
