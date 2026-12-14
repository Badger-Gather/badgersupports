/* Maintenance mode: while it stands, the whole site is answered by one self-contained
 * page (below), and nothing else on the site runs.
 *
 * The flag is one record in the published store (published.mjs — Netlify Blobs when
 * deployed, memory in the local rig), under the key notes/maintenance:
 *
 *   { level: "off" | "standard" | "locked", setBy, setAt }
 *
 * setBy is the Connect person id (sub) of whoever set the level, or the label the
 * agent control script writes when it sets the record out of band; setAt is the ISO
 * time it was set. The record lives outside the database on purpose: reading it costs
 * no database statement, so a held site stays asleep, and the shared control script
 * (~/workspace/scripts/maintenance.mjs) reads and writes the same record shape on
 * every site. A record that cannot be read, or does not parse, reads as "off": a
 * broken flag must never take the site down by accident.
 *
 * The two levels (owner, 9 December 2026):
 *   standard — a holder of site.publish, this site's top admin scope, may set it
 *              and may lift it.
 *   locked   — a holder of site.publish may set it, but only the owner may lift
 *              it (lifting is setting any other level, "off" included). The owner
 *              is the person, not a scope: the one whose Connect person id the
 *              Netlify setting PUBLIC_OWNER_SUB names — the credit log's gate.
 *              With the setting unset, nobody lifts a locked site from the staff
 *              page (fail closed); the record can still be rewritten out of band.
 * Anyone signed in may read the state, and see that a locked site is locked and who
 * set it; changing it is the only gated act.
 *
 * While the level is not "off":
 *   - pages.mjs answers every page with the maintenance page (503, Retry-After,
 *     no-store) before any other draw work. A visitor with no staff cookie costs
 *     zero database statements. A request carrying a staff session cookie is
 *     checked against its session (staff.mjs) and a live session draws the site
 *     as normal — that check is the only database work a held page can cause,
 *     and only for a cookie a browser chose to send.
 *   - router.mjs answers every public API route except sign-in and the health
 *     check with 503 before any handler runs.
 *   - the outbox timer returns at once (netlify/functions/outbox.mjs).
 * A change made on the staff page clears the "page" cache tag, so a page the CDN
 * was holding cannot outlive the switch in either direction.
 *
 * The page itself is self-contained: one inline stylesheet, the site's own fonts
 * and brand picture as static files, no scripts, no analytics. Its words are the
 * maintenance.* entries of content/text.json, with any published edit of them laid
 * over (the revision is read from the same store, never the database). The brand
 * row is the admin door: it links to the staff sign-in start, and nothing on the
 * page labels it. Sign-in itself is Connect's, unchanged — this file builds none.
 */

import { noteGet, noteSet, currentRevision } from "./published.mjs";
import { serverContent } from "./content.mjs";
import { can } from "./staff.mjs";

export const MAINTENANCE_LEVELS = ["off", "standard", "locked"];
/* No window is promised on the page; the header names an hour, the longest a
   routine hold is expected to run, and a hold that runs longer re-asks then. */
export const RETRY_AFTER_SECONDS = 3600;

const OFF = Object.freeze({ level: "off", setBy: "", setAt: "" });
/* Two ways the read can fail, judged differently. A record that is PRESENT but
   not a record — corrupted, or written in a shape this code does not know —
   reads as HELD, at standard, with nobody named: reading it as off would let
   bad data quietly end a hold, a locked one included. A store that THROWS is
   the other case: the site's standing rule for its store is that an outage
   never takes the site down (the build's pages answer, as the page draw's own
   fallback does), and while the store is down no record can be set or lifted
   either — the moment it answers again, the record as it stands governs. So a
   throw reads as off, and is logged. An ABSENT record — nothing was ever set —
   reads as off without comment. */
const UNREADABLE = Object.freeze({ level: "standard", setBy: "", setAt: "" });

/* A stored value as a record, or null when it is not one. */
export function validRecord(v) {
  if (!v || typeof v !== "object" || !MAINTENANCE_LEVELS.includes(v.level)) return null;
  return { level: v.level, setBy: typeof v.setBy === "string" ? v.setBy : "", setAt: typeof v.setAt === "string" ? v.setAt : "" };
}

/* The record as it stands. Read from the store on every call and never held in
   this instance, so a change made by the control script or another copy is in
   force on the next request. Absent reads as off; a malformed value reads as
   held; a store error reads as off (the two cases are told apart above). */
export async function maintenanceNow() {
  let raw;
  try {
    raw = await noteGet("maintenance");
  } catch (e) {
    console.error(`maintenance: the record could not be read, read as off (${e.code || e.message})`);
    return { ...OFF };
  }
  if (raw == null) return { ...OFF };
  const rec = validRecord(raw);
  if (!rec) console.error("maintenance: the stored value is not a record, read as held");
  return rec || { ...UNREADABLE };
}

/* Write the record. Returns what was written. */
export async function setMaintenance(level, setBy, { now = new Date() } = {}) {
  if (!MAINTENANCE_LEVELS.includes(level)) throw new Error(`maintenance: unknown level ${level}`);
  const record = { level, setBy: String(setBy || ""), setAt: now.toISOString() };
  await noteSet("maintenance", record);
  return record;
}

/* The owner is a person, named by a Netlify setting, never by a scope a role
   could be given (the credit log's gate, PUBLIC-CREDIT-LOG-HANDOFF-2026-12-08). */
export const ownerSub = () => String(process.env.PUBLIC_OWNER_SUB || "");
export const isOwner = (who) => !!who && !!ownerSub() && who.sub === ownerSub();

/* May this person move the record from `current` to `next`? The staff page asks
   the same question the route enforces, so what it offers is what will be done. */
export function maySet(who, current, next) {
  if (!who || !MAINTENANCE_LEVELS.includes(next)) return false;
  if (current.level === next) return true;
  if (current.level === "locked") return isOwner(who);
  return can(who, "site.publish");
}

/* ------------------------------------------------------------------ the page */

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const headerPairs = (lines) => Object.fromEntries((lines || []).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()]; }));

/* The page's words: the build's text table with the published revision's edits of
   the maintenance keys (and the wordmark) laid over, as the page draw lays them
   over a page. The revision is read from the store; a failure leaves the build's
   words standing. */
async function maintenanceWords() {
  const c = serverContent();
  const text = { ...(c.text || {}) };
  try {
    const revision = await currentRevision();
    for (const [target, raw] of Object.entries(revision?.edits || {})) {
      if (!target.startsWith("text:")) continue;
      const key = target.slice(5);
      if ((key.startsWith("maintenance.") || key === "header.wordmark") && typeof raw === "string" && raw.trim()) text[key] = raw.trim();
    }
  } catch { /* the build's words stand */ }
  return { c, text };
}

/* The contact line: the word carries {{email}} where the address goes, as a
   mailto link in the site's own link treatment. An edit that drops the
   placeholder drops the link with it (placeholders are optional everywhere). */
function contactHtml(text) {
  const raw = String(text["maintenance.contact"] || "");
  const email = "hello@badgersupports.org";
  if (!raw.includes("{{email}}")) return esc(raw);
  const [before, after] = raw.split("{{email}}");
  return `${esc(before)}<a href="mailto:${email}">${email}</a>${esc(after || "")}`;
}

const PAGE_CSS = `
  @font-face { font-family:"Montserrat"; font-weight:400; font-display:swap; src:url("/assets/fonts/montserrat-400.woff2") format("woff2"); }
  @font-face { font-family:"Montserrat"; font-weight:600; font-display:swap; src:url("/assets/fonts/montserrat-600.woff2") format("woff2"); }
  @font-face { font-family:"Montserrat"; font-weight:800; font-display:swap; src:url("/assets/fonts/montserrat-800.woff2") format("woff2"); }
  * { margin:0; padding:0; box-sizing:border-box; }
  body {
    font-family:"Montserrat", system-ui, sans-serif; font-size:1.0625rem; line-height:1.6;
    color:#393737; min-height:100vh; display:flex; align-items:center; justify-content:center;
    padding:2.125rem 1.5rem;
    background:linear-gradient(rgba(242,235,225,.62), rgba(242,235,225,.62)), url("/assets/brand/paper-coldpress.jpg") 0 0 / 480px, #F2EBE1;
    background-blend-mode:normal, multiply;
  }
  .panel {
    position:relative; background:#FFFFFF; border:2px solid #CEC2A8; border-radius:12px;
    box-shadow:0 14px 34px -18px rgba(57,55,55,.35);
    padding:2.5rem clamp(1.5rem, 4vw, 3rem) 2.75rem; max-width:620px; width:100%; text-align:center;
  }
  .brand { display:inline-flex; align-items:center; gap:.55rem; color:#B60000; margin-bottom:1.5rem; text-decoration:none; }
  .brand img { width:34px; height:auto; display:block; }
  .brand span { font-weight:800; font-size:1.75rem; line-height:1; letter-spacing:-.01em; padding-top:.2rem; white-space:nowrap; }
  h1 { font-size:clamp(2.125rem, 1.6rem + 2.4vw, 3.25rem); font-weight:800; line-height:1.08; letter-spacing:-.015em; margin-bottom:.75rem; }
  .rule { width:64px; height:4px; border-radius:2px; background:#B60000; margin:0 auto 1.125rem; }
  .panel p { color:#544F4B; max-width:38em; margin:0 auto; }
  .contact { margin-top:1.125rem; font-weight:600; color:#393737; }
  .contact a { color:#B60000; text-decoration:none; }
  .contact a:hover { color:#8F0000; text-decoration:underline; text-underline-offset:.18em; }
`;

/* The maintenance page as a full HTML document, from the words as they stand. */
export async function maintenanceHtml() {
  const { c, text } = await maintenanceWords();
  const title = text["maintenance.title"] || "";
  const siteName = c.site?.name || "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — ${esc(siteName)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
  <main>
    <section class="panel">
      <a class="brand" href="/api/auth/start?return=%2Fstaff%2F" aria-label="${esc(text["maintenance.signIn"] || "")}"><img src="/assets/brand/bss-hand-red.png" width="301" height="440" alt=""><span>${esc(text["header.wordmark"] || "")}</span></a>
      <h1>${esc(title)}</h1>
      <div class="rule" aria-hidden="true"></div>
      <p>${esc(text["maintenance.body"] || "")}</p>
      <p class="contact">${contactHtml(text)}</p>
    </section>
  </main>
</body>
</html>
`;
}

/* The held page's answer: 503, an honest Retry-After, and no caching anywhere,
   so the page is never still being served once the site reopens. The site's own
   hardened headers ride along, as they do on a drawn page. */
export async function maintenanceResponse(req) {
  const c = serverContent();
  const base = headerPairs(c.headers || []);
  const body = await maintenanceHtml();
  return new Response(req.method === "HEAD" ? null : body, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...base,
      "cache-control": "no-store",
      "netlify-cdn-cache-control": "no-store",
      "retry-after": String(RETRY_AFTER_SECONDS),
    },
  });
}
