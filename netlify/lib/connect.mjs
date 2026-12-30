/* The only file that talks to Badger Supports Connect (home.badgersupports.org).
 *
 * Calls, all signed server to server and never made from a browser:
 *   publicSsoToken    trade the one-time code Connect's sign-in page sent back for a signed note
 *                     of who this is and what they may do here (staff.mjs).
 *   publicSsoStatus   a fresh note for someone already signed in, so a session here follows Connect
 *                     within minutes (staff.mjs). Made only with CONNECT_SESSION_STATUS=on;
 *                     docs/ARCHITECTURE.md, "Staying signed in".
 *   publicFormIngest  hand one submission to Connect's Website Forms queue (deliver.mjs).
 *   publicFormFilePiece  transfer the PDFs accepted with that submission, with verified completion.
 *   publicEvents      the public event list, which the build reads (ops/connect-feed.mjs) and the
 *                     events refresh reads again between publishes (live-events.mjs).
 *
 * THE SIGNATURE IS CONNECT'S, BYTE FOR BYTE (its netlify/lib/public-service.mjs):
 * base64url(HMAC-SHA256(secret, ts \n nonce \n POST \n /api \n hex(sha256(raw body)))), in
 * x-public-key-id / x-public-timestamp / x-public-nonce / x-public-signature. Connect answers every
 * failure the same way ("Unknown action."), so a refusal here is reported as connect.refused and
 * never guessed at.
 *
 * Configuration is environment only, never a file in this repository:
 *   CONNECT_URL                  Connect's origin, e.g. https://home.badgersupports.org
 *   PUBLIC_SITE_SERVICE_KEY_ID   the key id Connect lists in PUBLIC_SITE_SERVICE_KEYS
 *   PUBLIC_SITE_SERVICE_SECRET   that key's secret (32 characters or more)
 *   PUBLIC_SSO_SECRET            the secret Connect signs sign-in notes with (32 or more)
 * With any of them missing, staff sign-in answers "not set up" and submissions wait in the outbox.
 *   CONNECT_SESSION_STATUS       "on" makes the publicSsoStatus check. Anything else, and reading
 *                                answers lasts an hour from signing in (staff.mjs).
 */

import crypto from "node:crypto";

export const CLIENT_ID = "badgersupports-public";
const TIMEOUT_MS = 8000;
const STATUS_TIMEOUT_MS = 4000;   // a status check holds up a staff request, so it waits less

let override;

/* Tests and the local rig install their own, including a fake fetch. null puts the environment back. */
export function useConnect(cfg) { override = cfg; }

/* ------------------------------------------------------------ read-only processes
 *
 * A verification process (the local rig and the servers the checks start, ops/dev-server.mjs)
 * may read Connect's public lists and wording with the live service key, so a production-data
 * build can be judged as it will really serve — but it must never write to the live service:
 * no form base, no submission, no saved words, no mail. Such a process turns this on, and
 * call() then refuses every action that is not a read, before anything is signed or sent.
 * An action Connect adds later is refused too, until it is named here as a read. Production
 * never turns it on. */
const READ_ACTIONS = new Set([
  "publicAlumniHistory", "publicDeliveryDetail", "publicEvents", "publicFormWording",
  "publicLegalDocuments", "publicResourceExport", "publicSigninQuotes", "publicSsoStatus",
  "publicTeam", "publicWallNotes",
]);
let readOnly = false;
export function useReadOnlyConnect(on = true) { readOnly = on; }
export const connectReadOnly = () => readOnly;

export function connectConfig() {
  if (override !== undefined && override !== null) return override;
  const cfg = serviceConfig();
  const ssoSecret = String(process.env.PUBLIC_SSO_SECRET || "");
  return cfg && ssoSecret.length >= 32 ? { ...cfg, ssoSecret, statusCheck: process.env.CONNECT_SESSION_STATUS === "on" } : null;
}

/* Connect's address must be https, except on this machine: a plain-http address is accepted only
   for a loopback host (the local rig), never for a host the signed calls would cross a network to
   reach (Q-1472: PR #14 T14-M8, PR #13 T13-S1). */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export function connectUrlAllowed(url) {
  if (!/^https?:\/\/[^\s/]+$/.test(url)) return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === "https:" || LOOPBACK_HOSTS.has(parsed.hostname);
}

/* Connect's address and the service key, without the sign-in secret: enough for the reads the build
   and the events refresh make. Null when any is missing. */
export function serviceConfig(env = process.env) {
  const url = String(env.CONNECT_URL || "").replace(/\/+$/, "");
  const keyId = String(env.PUBLIC_SITE_SERVICE_KEY_ID || "");
  const secret = String(env.PUBLIC_SITE_SERVICE_SECRET || "");
  if (!connectUrlAllowed(url) || !keyId || secret.length < 32) return null;
  return { url, keyId, secret, fetch: globalThis.fetch };
}

/* The one a test or the local rig installed, else serviceConfig(). */
export const serviceConfigNow = () => (override !== undefined && override !== null ? override : serviceConfig());

/* ------------------------------------------------------------------ the signature */

export function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object") {
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export const sha256Hex = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const sha256B64u = (s) => crypto.createHash("sha256").update(s).digest("base64url");
export const hmacB64u = (key, s) => crypto.createHmac("sha256", key).update(s).digest("base64url");
export const randomB64u = (bytes) => crypto.randomBytes(bytes).toString("base64url");

export const signatureBase = (ts, nonce, method, path, body) =>
  `${ts}\n${nonce}\n${String(method).toUpperCase()}\n${path}\n${sha256Hex(body || "")}`;

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* One signed POST to Connect's /api. Returns Connect's JSON, or throws connect.unreachable /
   connect.refused / connect.bad-reply. */
export async function call(cfg, body, { timeout = TIMEOUT_MS } = {}) {
  if (readOnly && !READ_ACTIONS.has(body?.action)) throw Object.assign(new Error(body?.action ? `Connect is read-only in this process, so ${body.action} was not sent.` : "Connect is read-only in this process, so the action was not sent."), { code: "connect.read-only" });
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomB64u(18);
  const target = new URL("/api", cfg.url);
  const headers = {
    "content-type": "application/json",
    "x-public-key-id": cfg.keyId,
    "x-public-timestamp": ts,
    "x-public-nonce": nonce,
    "x-public-signature": hmacB64u(cfg.secret, signatureBase(ts, nonce, "POST", target.pathname, raw)),
  };
  let res;
  try {
    /* redirect: "error" — a signed request is never followed to another host (Q-1472: PR #14 T14-M9);
       a redirect answer fails the call as connect.unreachable instead. */
    res = await (cfg.fetch || globalThis.fetch)(target.href, { method: "POST", headers, body: raw, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw Object.assign(new Error("Connect did not answer."), { code: "connect.unreachable" });
  }
  let out;
  try { out = await res.json(); } catch { throw Object.assign(new Error("Connect's answer was not JSON."), { code: "connect.bad-reply" }); }
  if (!out || out.ok !== true) throw Object.assign(new Error("Connect refused the call."), { code: "connect.refused", reply: out });
  return out;
}

/* ------------------------------------------------------------------ sign-in */

/* Trade the code for Connect's signed note, and check the note. Returns { sub, name, scopes }. */
export async function tradeCode(cfg, { code, verifier, redirect, nonce }) {
  const r = await call(cfg, { action: "publicSsoToken", code, verifier, client: CLIENT_ID, redirect });
  return verifyAssertion(cfg, r.assertion, r.sig, { nonce });
}

/* sub, when given, makes this a status note: it must be about that person, and active may be false.
   A sign-in note must say active. */
export function verifyAssertion(cfg, assertion, sig, { nonce, sub, now = Date.now() } = {}) {
  const bad = () => { throw Object.assign(new Error("Connect's sign-in note did not check out."), { code: "auth.invalid" }); };
  if (!assertion || typeof assertion !== "object" || typeof sig !== "string") bad();
  if (!safeEqual(hmacB64u(cfg.ssoSecret, canonicalJson(assertion)), sig)) bad();
  const s = now / 1000;
  if (assertion.v !== 1 || assertion.aud !== CLIENT_ID) bad();
  if (sub === undefined ? assertion.active !== true : typeof assertion.active !== "boolean" || assertion.sub !== sub) bad();
  if (!Number.isFinite(assertion.exp) || assertion.exp <= s || !Number.isFinite(assertion.iat) || assertion.iat > s + 60) bad();
  if ((assertion.nonce || "") !== (nonce || "")) bad();
  if (typeof assertion.sub !== "string" || !assertion.sub || typeof assertion.name !== "string") bad();
  if (!Array.isArray(assertion.scopes) || !assertion.scopes.every((x) => typeof x === "string")) bad();
  /* `method` (Connect GOOGLE-SIGNIN, 30 October 2026): how the Connect session behind the note was opened. Signed with
     the rest; a note from a Connect that does not send it is a password one. */
  /* `auth_time`: when the person proved themselves to Connect, as opposed to `iat`, when this
     note was minted — the two differ whenever a Connect session is reused for a later handoff.
     The publish step-up (staff.mjs, H-P1) reads it. A note from a Connect that does not send it
     (Connect's assertion carries only iat/exp until its H-C5 work lands) falls back to `iat`:
     the moment of this handoff, the closest word available. A malformed claim is ignored the
     same way, never a reason to refuse the note: one that is not a finite, positive time, or
     that sits after the note itself was minted (beyond the skew the iat check above allows),
     is not evidence of anything and the fallback stands. `authBasis` says which of the two
     the returned time is, so a step-up measured from a handoff is never presented as a fresh
     proof of credentials; it is recorded on the session (staff.mjs) and named in the staff
     page's answer. */
  const authClaim = Number.isFinite(assertion.auth_time) && assertion.auth_time > 0 && assertion.auth_time <= assertion.iat + 60
    ? assertion.auth_time : null;
  const authTime = authClaim ?? assertion.iat;
  return { sub: assertion.sub.slice(0, 200), name: assertion.name.slice(0, 80), scopes: assertion.scopes.slice(0, 50), active: assertion.active,
           method: assertion.method === "google" ? "google" : "password", authTime, authBasis: authClaim === null ? "iat" : "auth_time" };
}

/* Asks whether the person behind a session is still active here, and with what; the note is
   bound to this call by its nonce, so an old answer cannot be sent again. Returns { active,
   name, scopes }; throws as call() does, or auth.invalid. Connect has this action
   (publicSsoStatus, built there 25 October 2026 under SIGNIN-PARITY item 4 — this file's older
   "proposed change" wording was stale, corrected in the PF-5 pass, 21 November 2026); whether
   the standing check runs is the CONNECT_SESSION_STATUS switch (serviceConfig), and the
   publish-time check (staff.mjs publishCheck) asks the same question regardless of it. */
/* `method` (Connect GOOGLE-SIGNIN): the session's own, from its sign-in note. Connect holds a Google-opened session to
   its Google route — switched off there, the answer is `active: false` — and a password one to the password gates. */
export async function sessionStatus(cfg, sub, method = "password") {
  const nonce = randomB64u(16);
  const r = await call(cfg, { action: "publicSsoStatus", client: CLIENT_ID, sub, nonce, method: method === "google" ? "google" : "password" }, { timeout: STATUS_TIMEOUT_MS });
  return verifyAssertion(cfg, r.assertion, r.sig, { nonce, sub });
}

/* Connect's one shared list of sign-in quotes (Connect GOOGLE-SIGNIN, publicSigninQuotes): the list when its Show switch
   is on, [] otherwise. Read for the staff page, five minutes per instance; any failure is no quote and never blocks
   signing in. Nothing about anyone is sent or received, and this site keeps no copy anyone can edit. */
/* A failed read is kept for a minute too, so a page opened again and again while Connect is down does not ask it each time. */
let quoteCache = { until: 0, quotes: null };
export function resetQuoteCache() { quoteCache = { until: 0, quotes: null }; }
export async function signinQuotes(cfg, now = Date.now()) {
  if (!cfg) return [];
  if (quoteCache.quotes && now < quoteCache.until) return quoteCache.quotes;
  try {
    const r = await call(cfg, { action: "publicSigninQuotes" }, { timeout: STATUS_TIMEOUT_MS });
    const quotes = (Array.isArray(r.quotes) ? r.quotes : []).filter((x) => typeof x === "string" && x && x.length <= 300).slice(0, 500);
    quoteCache = { until: now + 5 * 60 * 1000, quotes };
    return quotes;
  } catch {
    quoteCache = { until: now + 60 * 1000, quotes: [] };
    return [];
  }
}

/* ------------------------------------------------------------------ form delivery */

export const FILE_PIECE_BYTES = 512 * 1024;
export const DELIVERY_BUDGET_MS = 40_000;
const deliveryError = (code) => Object.assign(new Error("Connect delivery is incomplete."), { code });

/* Each attempt resumes against the receiver's kept pieces. No file is complete until the
   receiver has checked its full size, digest and PDF signature. A lost completion reply is safe
   to retry with the same submission/file ids and a fresh request signature. */
export async function deliverForm(cfg, payload, { readFile, deadline = Date.now() + DELIVERY_BUDGET_MS } = {}) {
  const files = payload.files || [];
  const binaries = new Map();
  for (const file of files) {
    const data = await readFile?.(file.fileId);
    if (!(data instanceof Uint8Array)) throw deliveryError("file.missing");
    const bytes = Buffer.from(data);
    if (binaries.has(file.fileId) || !bytes.length || bytes.length > 3 * 1024 * 1024 ||
        bytes.length !== file.bytes || sha256Hex(bytes) !== file.sha256 ||
        file.type !== "application/pdf" || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw deliveryError("file.changed");
    }
    binaries.set(file.fileId, bytes);
  }
  const send = (body) => {
    const left = deadline - Date.now();
    if (left <= 0) throw deliveryError("connect.delivery-pending");
    return call(cfg, body, { timeout: Math.min(TIMEOUT_MS, left) });
  };
  const r = await send({ ...payload, action: "publicFormIngest" });
  if (r.ref !== payload.ref || !["new", "already"].includes(r.stored)) throw deliveryError("connect.bad-reply");
  const accepted = r.files;
  if (files.length ? (!Array.isArray(accepted) || accepted.length !== files.length ||
      new Set(accepted).size !== accepted.length || accepted.some(id => !binaries.has(id))) :
      accepted !== undefined && (!Array.isArray(accepted) || accepted.length !== 0)) {
    throw deliveryError("connect.files-refused");
  }
  const complete = [];
  for (const file of files) {
    const bytes = binaries.get(file.fileId);
    const pieces = Math.ceil(bytes.length / FILE_PIECE_BYTES);
    const sent = new Set();
    let piece = 0;
    for (;;) {
      sent.add(piece);
      let reply;
      try {
        reply = await send({ action: "publicFormFilePiece", ref: payload.ref, fileId: file.fileId,
          piece, pieces, data: bytes.subarray(piece * FILE_PIECE_BYTES, (piece + 1) * FILE_PIECE_BYTES).toString("base64") });
      } catch (e) {
        if (e.reply?.restart === true && e.reply.ref === payload.ref && e.reply.fileId === file.fileId) {
          throw deliveryError("connect.file-restart");
        }
        throw e;
      }
      if (reply.ref !== payload.ref || reply.fileId !== file.fileId) throw deliveryError("connect.bad-reply");
      if (reply.complete === true) { complete.push(file.fileId); break; }
      const wanted = reply.wanted;
      if (reply.complete !== false || !Array.isArray(wanted) || !wanted.length || wanted.length >= pieces ||
          new Set(wanted).size !== wanted.length || wanted.some(i => !Number.isInteger(i) || i < 0 || i >= pieces || sent.has(i))) {
        throw deliveryError("connect.bad-reply");
      }
      piece = wanted[0];
    }
  }
  return { ref: r.ref, stored: r.stored, files: complete };
}
