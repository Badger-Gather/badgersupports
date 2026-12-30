/* Staff sign-in, through Connect. This site keeps no accounts and no passwords: Connect says who
 * someone is and what they may do here, and this file keeps that for a working day.
 *
 *   1. GET /api/auth/start      a random state (in a short cookie) and a PKCE verifier (kept
 *                               here); the browser goes to Connect's sign-in page with the state,
 *                               the verifier's hash and where to come back, all in the fragment.
 *   2. Connect                  the director signs in there as they always do, and is sent back
 *                               with a one-time code and the same state.
 *   3. POST /api/auth/callback  Connect's door sends the code and the state back in a form body,
 *                               not in the address; a GET return carrying both in the query is
 *                               still accepted. The state must match the cookie and a start not
 *                               yet used; the code and verifier are traded server to server for
 *                               Connect's signed note (connect.mjs); a session row and an
 *                               HttpOnly cookie follow, and the answer redirects to a clean
 *                               address. On a GET return, Netlify puts this request's query on
 *                               the redirect back, which has none of its own; the page's inline
 *                               script takes code and state off the address
 *                               (src/render/layout.mjs, INLINE_JS).
 *
 * Scopes come from the note: forms.read:<key> (or forms.read:*) to read a form's answers here,
 * forms.switch:<key> (or forms.switch:*) to open and close a form, site.edit to change words on the
 * site, site.publish to download them for a publish. A super admin
 * sets which roles hold which in Connect; the note also leaves the name empty when Connect is set
 * not to share first names. A second cookie, bss_staff_hint, says only "someone
 * signed in on this browser" so the pages know to load the edit button; it carries nothing a
 * script could use, and every staff call checks the real session.
 *
 * Signing out here ends this site's session only. How long Connect's note holds (sessionFrom):
 *   - Until CONNECT_SESSION_STATUS=on turns on Connect's publicSsoStatus check, reading
 *     answers lasts an hour from signing in; after that the page asks for a fresh sign-in, while
 *     editing and publishing words last the session. Someone switched off in Connect cannot sign
 *     in again, and so loses the answers within the hour.
 *   - With it on, a session is checked again ten minutes after Connect last vouched for it. Fewer
 *     scopes take effect at once, more never do (sign in again for those), and switched off ends the
 *     session. Connect not answering, or answering with anything that does not check out, keeps the
 *     session as it was for half an hour from that last answer, then nothing works until it answers.
 *   - Whatever the check says, a session ends twelve hours after it began and after thirty
 *     minutes unused (H-P1, migration 012), and publishing asks more than the rest: a check
 *     against Connect at publish time and an authentication no older than ten minutes
 *     (publishCheck).
 * docs/ARCHITECTURE.md, "Staying signed in", has the Connect side.
 */

import crypto from "node:crypto";
import { q, one } from "./db.mjs";
import { HttpError, readBody } from "./http.mjs";
import { connectConfig, tradeCode, sessionStatus, randomB64u, sha256Hex, sha256B64u, CLIENT_ID } from "./connect.mjs";

const SESSION_HOURS = 12;
const START_MINUTES = 10;
const READ_MINUTES = 60;    // status check off: reading answers, from signing in
const CHECK_MINUTES = 10;   // status check on: ask Connect again this long after its last answer
const GRACE_MINUTES = 30;   // status check on: Connect silent this long after its last answer, and nothing works
export const IDLE_MINUTES = 30;          // H-P1: a session unused this long is over, however much of it is left
export const PUBLISH_FRESH_MINUTES = 10; // H-P1: publishing asks for an authentication this recent
/* How old Connect's last answer may be before a publish asks again. It must sit below
   PUBLISH_FRESH_MINUTES: a session's authentication is never younger than its creation
   (auth_at <= created_at <= checked_at), so the age of the last answer never exceeds the
   authentication's age, and a threshold at the freshness window's own length would leave
   the publish-time ask unreachable on every publish that can succeed. One minute keeps
   the ask off a publish that follows straight from sign-in or a standing check. */
export const PUBLISH_CHECK_MINUTES = 1;
export const HINT = "bss_staff_hint";

const secure = (req) => new URL(req.url).protocol === "https:";

/* On https the cookies are __Host- cookies: this host only, every path, never sent in the clear. */
const names = (req) => (secure(req) ? { session: "__Host-bss_staff", auth: "__Host-bss_auth" } : { session: "bss_staff", auth: "bss_auth" });

const callbackUrl = (req) => `${new URL(req.url).origin}/api/auth/callback`;

function readCookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* a mangled cookie is no cookie */ }
  }
  return out;
}

function cookie(req, name, value, { maxAge, httpOnly = true, sameSite = "Lax" }) {
  return [`${name}=${value}`, "Path=/", `SameSite=${sameSite}`, httpOnly ? "HttpOnly" : null, secure(req) ? "Secure" : null, `Max-Age=${maxAge}`].filter(Boolean).join("; ");
}

/* H-C3: the state cookie is the one cookie the return leg depends on. Connect's door sends the
 * browser back with a cross-site form POST, and a SameSite=Lax cookie is not reliably sent on
 * that leg — the callback would refuse the person's own sign-in — so on https this cookie
 * alone is SameSite=None (still Secure, still HttpOnly, and the __Host- name already holds it
 * to this host and every path). Badger SPILL settled the same treatment for its own state
 * cookie. On plain http (the local rig) a None cookie without Secure is refused by browsers
 * and no cross-site leg exists, so Lax stays. The session and hint cookies travel only on
 * this site's own requests and keep Lax. */
function authCookie(req, name, value, opts) {
  return cookie(req, name, value, { ...opts, sameSite: secure(req) ? "None" : "Lax" });
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* Where to land after signing in: a path on this site, nothing else. The staff page's view
   may ride along as its hash (WF89-84), so Sign in again returns to the view being worked in;
   the hash is a view name only — letters, digits and hyphens. */
export function returnPath(v) {
  const s = String(v || "");
  return s.length <= 200 && /^\/(?!\/)[A-Za-z0-9\-._~/]*(#[a-z0-9-]+)?$/.test(s) ? s : "/staff/";
}

function redirect(location, cookies, status = 302) {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status, headers });
}

let lastAuthSweep = 0;
export function forgetAuthSweep() { lastAuthSweep = 0; }

export async function startSignIn(req) {
  const cfg = connectConfig();
  if (!cfg) throw new HttpError(503, "auth.unavailable");
  const state = randomB64u(24), verifier = randomB64u(48), nonce = randomB64u(16);
  const back = returnPath(new URL(req.url).searchParams.get("return"));
  /* The dead-row sweeps run at most once an hour per instance (burn hunt round 3, the
     rate limiter's own shape): every start used to pay both DELETEs, junk starts included.
     Rows a sweep leaves wait for the next hour's; nothing reads them meanwhile. */
  if (Date.now() - lastAuthSweep >= 60 * 60_000) {
    lastAuthSweep = Date.now();
    await q("DELETE FROM auth_starts WHERE expires_at < now() - interval '1 day'");
    await q("DELETE FROM staff_sessions WHERE expires_at < now()");
  }
  /* Q-1471 (T14-M6): the session this sign-in replaces is bound to the start itself, hashed
     as the session table keys it. The callback's cross-site return does not reliably carry
     the SameSite=Lax session cookie (the H-C3 note below), so finishSignIn cannot count on
     finding the old session in its cookie jar; the start row is what carries it. */
  const prev = readCookies(req)[names(req).session];
  await q(`INSERT INTO auth_starts (state_hash, verifier, nonce, return_to, expires_at, prev_session_hash)
           VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 minute'), $6)`,
    [sha256Hex(state), verifier, nonce, back, START_MINUTES, prev ? sha256Hex(prev) : null]);
  /* Q-1471 (T14-M7): max_age=0 asks Connect to authenticate the person now, not to reuse the
     authentication behind its existing session. Without it the note's auth_time can be hours
     old on arrival, and the replacement session fails the publish freshness gate at once. */
  const fragment = new URLSearchParams({ client: CLIENT_ID, state, challenge: sha256B64u(verifier), redirect: callbackUrl(req), nonce, max_age: "0" });
  /* The platform keeps a request's query on a redirect whose address has none of its own
     (ops/dev-server.mjs, netlifyLocation), so an address without a query would carry the visitor's
     own ?return= on to Connect exactly as sent — any length, any value — where it lands in Connect's
     addresses and logs. This address therefore carries the return itself, as returnPath() settled
     it: a path on this site and nothing else. Connect's door reads its request from the fragment and
     takes no direction from the query; the stored return_to above is what the callback lands on. */
  return redirect(`${cfg.url}/public-sso.html?return=${encodeURIComponent(back)}#${fragment}`, [authCookie(req, names(req).auth, state, { maxAge: START_MINUTES * 60 })]);
}

/* The callback's cheap refusals, run by the router before the rate limiter writes
   (burn hunt round 3): not set up, a body that is not the form return, and a state that
   is missing or is not the cookie's — each refused with finishSignIn's own words at no
   statement. The body is read from a clone, so finishSignIn reads the original. A return
   that passes here is checked again there; this only settles who pays for junk. */
export async function refuseJunkCallback(req) {
  if (!connectConfig()) throw new HttpError(503, "auth.unavailable");
  let state = "", code = "";
  if (req.method === "POST") {
    const form = await readBody(req.clone());
    if (!(form instanceof URLSearchParams)) throw new HttpError(415, "body.type");
    state = form.get("state") || "";
    code = form.get("code") || "";
  } else {
    const u = new URL(req.url);
    state = u.searchParams.get("state") || "";
    code = u.searchParams.get("code") || "";
  }
  if (!state || !code || !safeEqual(readCookies(req)[names(req).auth] || "", state)) throw new HttpError(400, "auth.state");
}

export async function finishSignIn(req) {
  const cfg = connectConfig();
  if (!cfg) throw new HttpError(503, "auth.unavailable");
  /* Connect's door returns the code in a form POST (H-C3), form-encoded, and state and code
     are read from the body; the GET return, with both in the query, is still accepted.
     Either way the state is checked against the cookie before the start below is spent and
     before the code is traded, so a state that does not match discards the code: it is
     never traded. */
  let state = "", code = "";
  if (req.method === "POST") {
    const form = await readBody(req);
    if (!(form instanceof URLSearchParams)) throw new HttpError(415, "body.type");
    state = form.get("state") || "";
    code = form.get("code") || "";
  } else {
    const u = new URL(req.url);
    state = u.searchParams.get("state") || "";
    code = u.searchParams.get("code") || "";
  }
  const n = names(req);
  const jar = readCookies(req);
  if (!state || !code || !safeEqual(jar[n.auth] || "", state)) throw new HttpError(400, "auth.state");
  // Spent in the statement that reads it: a second use of the same state finds nothing.
  const start = await one(`UPDATE auth_starts SET used_at = now()
                            WHERE state_hash = $1 AND used_at IS NULL AND expires_at > now()
                        RETURNING verifier, nonce, return_to, prev_session_hash`, [sha256Hex(state)]);
  if (!start) throw new HttpError(400, "auth.expired");
  let who;
  try {
    who = await tradeCode(cfg, { code, verifier: start.verifier, redirect: callbackUrl(req), nonce: start.nonce });
  } catch (e) {
    if (e?.code === "connect.unreachable" || e?.code === "connect.bad-reply") throw new HttpError(502, "auth.unreachable");
    throw new HttpError(403, "auth.refused");
  }
  if (!who.scopes.length) throw new HttpError(403, "auth.refused");
  const id = randomB64u(32);
  /* `method` (Connect GOOGLE-SIGNIN): kept so the status check can ask about the route this session came by.
     `auth_at` is when the person proved themselves to Connect (the note's authTime, connect.mjs),
     kept apart from the session's own start: the publish step-up measures from it (publishCheck).
     `auth_basis` is what that time rests on — the note's own auth_time, or the handoff's iat
     while Connect sends no auth_time (connect.mjs) — so the step-up is never described as
     fresher proof than it is; the staff page's answer carries it (router.mjs, staffMe).
     `seen_at` is the session's last use, for the idle limit. */
  const newSession = [sha256Hex(id), who.sub, who.name, JSON.stringify(who.scopes), SESSION_HOURS, who.method === "google" ? "google" : "password", who.authTime, who.authBasis];
  /* Q-1052 fix 3 (13 December 2026): the old session's end and the new session's start
     are one statement when the browser brought an old session cookie — the delete rides
     the insert's WITH, so the callback pays one trip for the pair instead of two. With
     no old cookie there is nothing to delete and the insert stands alone, as before. */
  /* The old session to end is the one bound at the start (T14-M6); the cookie is only the
     fallback for a start that carried none. */
  const oldHash = start.prev_session_hash || (jar[n.session] ? sha256Hex(jar[n.session]) : null);
  if (oldHash) {
    await q(`WITH gone AS (DELETE FROM staff_sessions WHERE id_hash = $9)
             INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method, auth_at, seen_at, auth_basis)
             VALUES ($1, $2, $3, $4::jsonb, now() + ($5::int * interval '1 hour'), $6, to_timestamp($7), now(), $8)`,
      [...newSession, oldHash]);
  } else {
    await q(`INSERT INTO staff_sessions (id_hash, sub, name, scopes, expires_at, method, auth_at, seen_at, auth_basis)
             VALUES ($1, $2, $3, $4::jsonb, now() + ($5::int * interval '1 hour'), $6, to_timestamp($7), now(), $8)`,
      newSession);
  }
  const age = SESSION_HOURS * 3600;
  /* A POST is answered 303, so the browser follows with a plain GET of the landing page and
     the code sits in no address, history or Referer. */
  return redirect(start.return_to, [
    cookie(req, n.session, id, { maxAge: age }),
    cookie(req, HINT, "1", { maxAge: age, httpOnly: false }),
    authCookie(req, n.auth, "", { maxAge: 0 }),
  ], req.method === "POST" ? 303 : 302);
}

/* The signed-in person, or null. With the status check off, an hour on, reading answers moves to
   `lapsed`: the router answers auth.again for it, and the staff page offers a fresh sign-in. */
/* A well-shaped cookie naming no session used to cost a SELECT on every ask, on every
   director door and the status door alike — a made-up cookie at a five-minute cadence
   holds the database awake (burn hunt round 3). This instance remembers a dead hash for
   ten minutes and answers repeats at no statement. A session id is minted here at
   random, so a dead hash does not become a live one; the memory is bounded and holds
   hashes only. A cold instance still pays the one SELECT — named in the record. */
const deadSessions = new Map();
export function forgetDeadSessions() { deadSessions.clear(); }
function rememberDead(hash) {
  if (deadSessions.size >= 512) deadSessions.clear();
  deadSessions.set(hash, Date.now() + 10 * 60_000);
}

/* Q-1471 (T14-M4): a status note is answered from a snapshot taken when the request began.
   Writing its narrowed scopes back unconditionally would restore scopes a newer check —
   landed while this one was still asking Connect — already took away. The write therefore
   carries the snapshot's checked_at: it lands only if no newer check has stamped the row
   since. On a lost race the row is re-read once and the note is narrowed against the row's
   current scopes under the same guard; if that also loses, the scopes narrowed against the
   freshest read are what this request returns, and the next check settles the row. Returns
   the scopes in force, or null when the session is over (Connect says the person is no
   longer active, the narrowed scopes are empty, or the row is gone).
   Invariant: every read that feeds this guard takes checked_at cast to text.
   The column is stamped at microsecond precision and
   the pg-family drivers return a JS Date at millisecond precision, so a snapshot read
   the ordinary way could never match the row it came from and the guarded write would
   silently miss; the text form round-trips the stored value exactly. */
async function writeStatusScopes(hash, snapshot, baseScopes, note) {
  let scopes = note.active ? narrower(baseScopes, note.scopes) : [];
  let seen = snapshot;
  let base = baseScopes;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!scopes.length) {
      await q("DELETE FROM staff_sessions WHERE id_hash = $1", [hash]);
      return null;
    }
    const r = await q(`UPDATE staff_sessions SET scopes = $2::jsonb, name = $3, checked_at = now()
                        WHERE id_hash = $1 AND checked_at IS NOT DISTINCT FROM $4::timestamptz`,
      [hash, JSON.stringify(scopes), note.name, seen]);
    if (r.rowCount) return scopes;
    const fresh = await one("SELECT scopes, checked_at::text AS checked_at FROM staff_sessions WHERE id_hash = $1 AND expires_at > now()", [hash]);
    if (!fresh) return null;
    base = fresh.scopes; seen = fresh.checked_at;
    scopes = note.active ? narrower(base, note.scopes) : [];
  }
  if (!scopes.length) {
    await q("DELETE FROM staff_sessions WHERE id_hash = $1", [hash]);
    return null;
  }
  return scopes;
}

export async function sessionFrom(req) {
  const id = readCookies(req)[names(req).session];
  if (!id || !/^[A-Za-z0-9_-]{43}$/.test(id)) return null;
  const hash = sha256Hex(id);
  if ((deadSessions.get(hash) || 0) > Date.now()) return null;
  const row = await one(`SELECT sub, name, scopes, method, auth_basis, checked_at::text AS checked_at, extract(epoch FROM now() - coalesce(checked_at, created_at))::float8 / 60 AS minutes,
                           extract(epoch FROM now() - created_at)::float8 / 60 AS read_minutes,
                           extract(epoch FROM now() - coalesce(seen_at, created_at))::float8 / 60 AS idle_age,
                           extract(epoch FROM now() - coalesce(auth_at, created_at))::float8 / 60 AS auth_age
                         FROM staff_sessions WHERE id_hash = $1 AND expires_at > now()`, [hash]);
  if (!row) { rememberDead(hash); return null; }
  /* Idle (H-P1): a session unused for IDLE_MINUTES is over, however much of its twelve hours
     is left. Any staff call is a use, this one included; a use inside the last minute is not
     written again, so reading a page does not become a write per request. */
  if (row.idle_age > IDLE_MINUTES) {
    await q("DELETE FROM staff_sessions WHERE id_hash = $1", [hash]);
    rememberDead(hash);
    return null;
  }
  if (row.idle_age >= 1) await q("UPDATE staff_sessions SET seen_at = now() WHERE id_hash = $1", [hash]).catch(() => {});
  const who = { sub: row.sub, name: row.name, scopes: row.scopes, authAge: row.auth_age, authBasis: row.auth_basis || null };
  const cfg = connectConfig();
  if (!cfg?.statusCheck) {
    /* Q-1471 (T14-M5): the reading hour runs from signing in (created_at), never from
       checked_at — a publish-time status ask stamps checked_at (publishCheck), and that
       stamp must not restart the reading clock. */
    if (row.read_minutes < READ_MINUTES) return who;
    const reads = (s) => s.startsWith("forms.read:");
    return { ...who, scopes: who.scopes.filter((s) => !reads(s)), lapsed: who.scopes.filter(reads) };
  }
  if (row.minutes < CHECK_MINUTES) return who;
  let note;
  try { note = await sessionStatus(cfg, row.sub, row.method); } catch { return row.minutes < GRACE_MINUTES ? who : null; }
  const scopes = await writeStatusScopes(hash, row.checked_at, who.scopes, note);
  if (!scopes) return null;
  return { ...who, name: note.name, scopes };
}

/* The gate on publish-level actions — the ones the site.publish scope names (router.mjs):
   putting a page on or retiring one, moving one, the menu, the site's settings, a room's
   words, bringing a version back, and downloading the edits file a publish is made from. Two
   questions, in order (workflow audit PF-5; hardening item H-P1):
     1. Is this person still a publisher, by Connect's word now? The standing status check asks
        every ten minutes for everything, when its switch is on; this asks at publish time
        regardless of the switch, once the last answer is older than PUBLISH_CHECK_MINUTES —
        the audit's interim measure for the switch being off, and no extra ask when it is on,
        since a standing check has just stamped the row. A verified note governs: no longer
        active ends the session here, and scopes narrow as sessionFrom narrows them. When
        Connect cannot answer, its silence decides nothing: the second question is the
        backstop.
     2. Did they prove themselves to Connect within PUBLISH_FRESH_MINUTES? Publishing is the
        act that changes what the public reads, so it asks for a recent authentication — the
        note's auth_time, or the handoff's own moment while Connect sends none (connect.mjs;
        the session's auth_basis says which, and is never read as more than it is).
   Throws HttpError: 401 auth.again (the session is over), 403 staff.forbidden (no longer a
   publisher), 403 auth.fresh (sign in again to publish). Returns the person, narrowed if
   Connect narrowed them. */
export async function publishCheck(req, who) {
  const id = readCookies(req)[names(req).session];
  const hash = id ? sha256Hex(id) : "";
  const row = hash ? await one(`SELECT sub, scopes, method, auth_basis, checked_at::text AS checked_at,
                                   extract(epoch FROM now() - coalesce(checked_at, created_at))::float8 / 60 AS minutes,
                                   extract(epoch FROM now() - coalesce(auth_at, created_at))::float8 / 60 AS auth_age
                              FROM staff_sessions WHERE id_hash = $1 AND expires_at > now()`, [hash]) : null;
  if (!row) throw new HttpError(401, "auth.again");
  let out = { ...who, authAge: row.auth_age, authBasis: row.auth_basis || null };
  const cfg = connectConfig();
  if (cfg && row.minutes >= PUBLISH_CHECK_MINUTES) {
    let note = null;
    try { note = await sessionStatus(cfg, row.sub, row.method); } catch { note = null; }
    if (note) {
      /* The narrowing is written from the row this gate itself just read — its scopes and
         its checked_at together — never from the scopes sessionFrom read earlier in the
         request: the write's guard is keyed on checked_at, so a snapshot mixed from two
         reads could overwrite a narrowing a newer check stamped in between. The person
         returned is then narrowed against the request's own view, so this gate never
         hands back a scope the request did not already hold. */
      const stored = await writeStatusScopes(hash, row.checked_at, row.scopes, note);
      if (!stored) throw new HttpError(401, "auth.again");
      out = { ...out, name: note.name, scopes: narrower(who.scopes, stored) };
      if (!can(out, "site.publish")) throw new HttpError(403, "staff.forbidden");
    }
  }
  if (out.authAge > PUBLISH_FRESH_MINUTES) throw new HttpError(403, "auth.fresh");
  return out;
}

/* What both notes allow, so a check can take scopes away but never add one. */
const narrower = (was, now) => [...new Set([...now.filter((s) => can({ scopes: was }, s)), ...was.filter((s) => can({ scopes: now }, s))])];

export async function signOut(req, { asJson = false } = {}) {
  const n = names(req);
  const id = readCookies(req)[n.session];
  if (id) await q("DELETE FROM staff_sessions WHERE id_hash = $1", [sha256Hex(id)]);
  const gone = [cookie(req, n.session, "", { maxAge: 0 }), cookie(req, HINT, "", { maxAge: 0, httpOnly: false })];
  if (!asJson) return redirect("/staff/", gone, 303);
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  for (const c of gone) headers.append("set-cookie", c);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

/* forms.read:* and forms.switch:* cover every form; any other scope must be named exactly. */
export function can(who, scope) {
  if (!who) return false;
  const kind = scope.split(":")[0];
  return who.scopes.includes(scope) || who.scopes.includes(`${kind}:*`);
}
