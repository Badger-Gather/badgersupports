/* The application switches' service door: the second door Connect opens on this site
 * (the first is the team-photo refresh, live-content.mjs).
 *
 * Connect's Website Forms admin carries an "Open applications" panel whose two switches —
 * Paid positions open (staff-application) and Volunteer applications open
 * (volunteer-application) — are THIS site's per-form switches (the form_state rows the staff
 * page's switch writes, behind forms.switch:<key>). The panel does not hold a flag of its
 * own: it reads and writes through this door, so there is one switch, read the same way
 * everywhere.
 *
 *   POST /api/application-switches   {}                                  read both forms
 *   POST /api/application-switch     { form, state, actor, confirm?, expectedState? }
 *
 * The read answers, per form: the switch row's state (switchState), the settings window
 * (opensAt / closesAt / deadline), whether the form is sent elsewhere (a Google Form link
 * is set), and the effective state intake itself would decide (effectiveState +
 * stateReason, from currentForm — the same resolution a submission meets).
 *
 * The write performs exactly the staff switch's write: router.mjs's applyFormSwitch, which
 * the staff route and this door share — the same form_state write (setSwitch /
 * setSwitchExpected in intake.mjs, with its draw-state invalidation) and the same CDN tag
 * clearing, so the next draw and the next state read reflect the change at once. `actor`
 * is the Connect username of the person who flipped the switch in Connect, recorded as
 * the row's changed_by; who may flip it is Connect's decision (its Website Forms switch
 * grants), never this door's — the door is service-key only and holds no permission model
 * of its own. Opening keeps the staff switch's guards: the form's key sent back as
 * `confirm`, and a form with no usable questions never opens. `expectedState`, when sent,
 * is the switch state the panel read: a switch that has moved since refuses with
 * settings.conflict, the settings screens' stale-save answer.
 *
 * THE SIGNATURE IS THE SERVICE SIGNATURE, BYTE FOR BYTE (connect.mjs): the same secret
 * Connect signs its refresh notes with — Connect holds it in its PUBLIC_SITE_SERVICE_KEYS
 * ring and this site holds it as PUBLIC_SITE_SERVICE_SECRET — carried in the same four
 * x-public-* headers, over the same base string with each door path's own name. A wrong
 * key id, a timestamp more than five minutes off, or a wrong signature all fail the same
 * way, and the failure is never described. No nonce is spent on this side, as at the
 * refresh door: a replay of the read changes nothing, and a replay of the write can only
 * re-apply the state it names (with expectedState, not even that, once the state moved).
 *
 * Only the two application forms exist at this door. Any other form key is refused before
 * anything is read or written: every other form keeps its own controls, exactly as before.
 *
 * No database-awake guard stands here, unlike the refresh door: that guard exists for
 * callers on a cadence, and this door is worked by a person at a panel — a switch write
 * the guard answered quietly would look exactly like a switch that landed. Calls are
 * recorded in the Caller Log (caller-log.mjs), signed or not, like the refresh door's.
 */

import crypto from "node:crypto";
import { serviceConfigNow, hmacB64u, signatureBase } from "./connect.mjs";
import { currentForm } from "./intake.mjs";
import { recordCaller } from "./caller-log.mjs";
import { HttpError, json } from "./http.mjs";

export const APPLICATION_FORM_KEYS = ["staff-application", "volunteer-application"];
export const APPLICATION_SWITCHES_PATH = "/api/application-switches";
export const APPLICATION_SWITCH_PATH = "/api/application-switch";
const DOOR_SKEW_SECONDS = 300;
const DOOR_MAX_BODY = 64 * 1024;

const doorRefused = () => new HttpError(403, "switch.refused");

function doorSigned(req, raw, cfg, path, now = Date.now()) {
  const h = (k) => String(req.headers.get(k) || "");
  const keyId = h("x-public-key-id"), ts = h("x-public-timestamp"), nonce = h("x-public-nonce"), sig = h("x-public-signature");
  if (keyId !== cfg.keyId || !/^\d{9,11}$/.test(ts) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !sig) return false;
  if (Math.abs(now / 1000 - Number(ts)) > DOOR_SKEW_SECONDS) return false;
  const expected = hmacB64u(cfg.secret, signatureBase(ts, nonce, "POST", path, raw));
  const a = Buffer.from(expected), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* The body, read under its limit, as at the refresh door: a declared length over the limit
   is refused before any byte is read, and an undeclared body is read in chunks that stop
   at the first chunk past the limit. Returns null when the body is over the limit. */
async function doorBody(req) {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > DOOR_MAX_BODY) return null;
  if (!req.body) return req.text();
  const parts = [];
  let n = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > DOOR_MAX_BODY) { await reader.cancel().catch(() => {}); return null; }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts, n).toString("utf8");
}

/* Signature first, the caller log either way, then the parsed body. Every failure is the
   one refusal, as at the refresh door. */
async function doorCall(req, path, action) {
  const cfg = serviceConfigNow();
  if (!cfg) throw new HttpError(503, "switch.unavailable");
  const raw = await doorBody(req);
  if (raw === null) throw new HttpError(413, "switch.too-large");
  const signed = doorSigned(req, raw, cfg, path);
  let presented = "";
  try { presented = JSON.parse(raw || "{}")?.callerId || ""; } catch { /* the refusal below names it */ }
  await recordCaller({ action,
    callerId: req.headers.get("x-badger-caller-id") || presented || (signed ? "connect" : "unknown"),
    token: req.headers.get("x-public-key-id") || "", userAgent: req.headers.get("user-agent") || "", verified: signed });
  if (!signed) throw doorRefused();
  let body;
  try { body = JSON.parse(raw || "{}"); } catch { throw new HttpError(400, "switch.invalid"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "switch.invalid");
  return body;
}

/* One application form as the door answers it: the switch, the window, the elsewhere mark,
   and the effective state currentForm resolves — the same resolution intake applies to a
   submission, so the panel's "effective" can never disagree with the form itself. */
export async function applicationState(key) {
  const f = await currentForm(key);
  if (!f) throw new HttpError(404, "form.unknown");
  return {
    form: key,
    switchState: f.manualState,
    effectiveState: f.state,
    stateReason: f.stateReason || null,
    opensAt: f.settings.opensAt || "",
    closesAt: f.settings.closesAt || "",
    deadline: f.settings.deadline || "",
    elsewhere: !!f.settings.googleFormUrl,
  };
}

/* POST /api/application-switches — both application forms, read only. */
export async function applicationSwitchesResponse(req) {
  await doorCall(req, APPLICATION_SWITCHES_PATH, "application-switches");
  const forms = [];
  for (const key of APPLICATION_FORM_KEYS) forms.push(await applicationState(key));
  return json(200, { ok: true, forms });
}

/* POST /api/application-switch — one form's switch, written by the staff switch's own path
   (applySwitch is router.mjs's applyFormSwitch, passed in so the two callers share the one
   write and this file imports no router). The reply is the form as it now stands. */
export async function applicationSwitchSetResponse(req, context, applySwitch) {
  const body = await doorCall(req, APPLICATION_SWITCH_PATH, "application-switch");
  if (!APPLICATION_FORM_KEYS.includes(body.form)) throw new HttpError(400, "switch.form");
  const actor = typeof body.actor === "string" ? body.actor.trim() : "";
  if (!actor || actor.length > 120) throw new HttpError(400, "switch.actor");
  await applySwitch(body.form, body, context, actor);
  return json(200, { ok: true, form: await applicationState(body.form) });
}
