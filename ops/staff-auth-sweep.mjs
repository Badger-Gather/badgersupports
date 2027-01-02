/* The staff sign-in gate, swept whole: every /api/staff/* route the router defines refuses a caller with no
 * session. This is the standing check behind the owner's acceptance of 15 November 2026 (docs/DECISIONS.md,
 * "The staff console's client code is public, and that is accepted"): the console's client code and route
 * names are public by decision, so the protection is that every one of those routes refuses without a
 * sign-in — and a route added tomorrow must refuse too, which a one-time audit cannot promise.
 *
 *   node ops/staff-auth-sweep.mjs [base]
 *
 * `base` is the site to call: the live site by default, or a local build (node ops/dev-server.mjs) by its
 * address, e.g. node ops/staff-auth-sweep.mjs http://localhost:8787. The routes are read from
 * netlify/lib/router.mjs itself, never from a list kept here, so a route added to the table is swept the
 * next time this runs. Each pattern is turned into one real path under it (a form key, a page id, a version
 * number), and the catch-all is probed with a path no route defines. POSTs carry the site's own Origin so
 * they reach the sign-in gate instead of stopping at the router's earlier origin check: the gate is what
 * this sweep is about.
 *
 * Exit 0 and one line per route: every route answered 401 {"ok":false,"error":"auth.required"}.
 * Exit 1: one line per route that answered anything else. A route that does not refuse is a finding, not a
 * sweep failure to document over — it goes to the owner.
 * Exit 2: the route table cannot be read, or a pattern's shape is one this script cannot sample; a person
 * extends the sampler below rather than the sweep silently skipping a route.
 *
 * Re-run whenever staff routes change (docs/ACTIVE-RULES.md, the staff console rule).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDirect } from "./direct.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_BASE = "https://badgersupports-public.netlify.app";
const base = (process.argv[2] || DEFAULT_BASE).replace(/\/$/, "");

/* The route table's /api/staff/* entries, read out of the router's own source. The inventory is
 * built independently of the extraction, line by line, and the extraction must account for
 * every declaration the inventory counts:
 *   - a staff-API literal in any escaping (api followed by any run of "\" or "/" then staff)
 *     on a line that is not an extracted literal-pattern entry — a `new RegExp(...)` pattern
 *     in either escaping, or a pattern defined on its own line for use by name;
 *   - a route entry whose pattern is not a regex literal at all (a variable, a
 *     `new RegExp(...)`, a string), staff or not: the extractor cannot tell where it points,
 *     so it cannot be waved through as a public route either.
 * Any of those is an error the caller turns into exit 2, never a smaller sweep. */
export function staffRoutesFrom(src) {
  const found = [];
  const entry = /\{\s*name:\s*"([^"]+)",\s*method:\s*"([^"]+)",\s*pattern:\s*\/((?:\\.|[^\\/])+)\/,\s*tier:\s*"([^"]+)"/g;
  for (const m of src.matchAll(entry)) {
    const [, name, method, pattern, tier] = m;
    if (!pattern.startsWith("^\\/api\\/staff")) continue;
    found.push({ name, method, pattern, tier });
  }
  const staffLiteral = /api[\\/]+staff/;
  const literalStaffEntry = /\{\s*name:\s*"[^"]+",\s*method:\s*"[^"]+",\s*pattern:\s*\/\^\\\/api\\\/staff/;
  const routeEntry = /\{\s*name:\s*"[^"]+",\s*method:\s*"[^"]+",\s*pattern:\s*(\S)/;
  let accounted = 0;
  const unparseable = [];
  for (const line of src.split("\n")) {
    if (literalStaffEntry.test(line)) { accounted++; continue; }
    if (staffLiteral.test(line)) { unparseable.push(line.trim()); continue; }
    const e = routeEntry.exec(line);
    if (e && e[1] !== "/") unparseable.push(line.trim());
  }
  if (unparseable.length) throw new Error(`${unparseable.length} route declaration(s) use a shape the sweep cannot parse: ${unparseable[0].slice(0, 80)}`);
  if (!found.length || found.length !== accounted) {
    throw new Error(`the router names ${accounted} staff pattern(s) and the sweep extracted ${found.length}; the table's shape has changed and a person must look.`);
  }
  for (const r of found) if (r.tier !== "director") {
    throw new Error(`route ${r.name} is tier "${r.tier}", not "director"; the sweep's premise is gone and a person must look.`);
  }
  return found;
}

function staffRoutes() {
  let src;
  try { src = fs.readFileSync(path.join(root, "netlify", "lib", "router.mjs"), "utf8"); }
  catch (e) { console.error(`staff-auth-sweep: cannot read netlify/lib/router.mjs (${e.message})`); process.exit(2); }
  try { return staffRoutesFrom(src); }
  catch (e) { console.error(`staff-auth-sweep: ${e.message}`); process.exit(2); }
}

/* One real path under a route's pattern. The samples are values the pattern itself accepts — a form key, a
 * page id, a version number, an undefined subpath for the catch-all — and each is checked against the
 * pattern before it is used, so a sample that does not match is exit 2 rather than a probe of nothing. */
function samplePath(route) {
  const body = route.pattern.replace(/^\^/, "").replace(/\$$/, "");
  const sampled = body
    .replace(/\\\//g, "/")
    .replace(/\\\./g, ".")
    .replace(/\(([^()]*)\)\??/g, (_all, inner) => {
      if (inner.includes(".*")) return "/sweep-undefined";
      if (inner.startsWith("pg-")) return "pg-sweep";
      if (inner.startsWith("[1-9]")) return "1";
      if (/^[a-z0-9]+(\|[a-z0-9]+)+$/.test(inner)) return inner.split("|")[0];
      return "sweep-check";
    });
  if (!new RegExp(route.pattern).test(sampled)) {
    console.error(`staff-auth-sweep: the sample ${sampled} does not match route ${route.name}'s pattern; a person must extend the sampler.`);
    process.exit(2);
  }
  return sampled;
}

/* Every request is bounded through body completion (Q-3330): the fetch carries an
   abort deadline, and the signal stays attached while res.json() reads the body, so
   a route that answers its headers and then never finishes its body stalls at most
   REQUEST_TIMEOUT_MS instead of stalling the whole sweep forever. The bound can be
   shortened in the environment for a proof against a local server. */
const REQUEST_TIMEOUT_MS = Number(process.env.STAFF_SWEEP_TIMEOUT_MS || 10_000);

if (isDirect(import.meta.url)) {
const routes = staffRoutes();
const failures = [];
for (const route of routes) {
  const method = route.method === "*" ? "GET" : route.method;
  const pathname = samplePath(route);
  const init = { method, headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  if (method === "POST") {
    init.headers.origin = new URL(base).origin;
    init.headers["content-type"] = "application/json";
    init.body = "{}";
  }
  let status = 0, error = "", refused = false;
  try {
    const res = await fetch(base + pathname, init);
    status = res.status;
    const data = await res.json().catch(() => null);
    error = data && typeof data.error === "string" ? data.error : "";
    refused = status === 401 && !!data && data.ok === false && error === "auth.required";
    console.log(`${refused ? "refuses" : "DOES NOT REFUSE"}  ${method} ${pathname} (${route.name}) -> ${status}${error ? ` ${error}` : ""}`);
  } catch (e) {
    console.log(`UNREACHABLE  ${method} ${pathname} (${route.name}) -> ${e.message}`);
  }
  if (!refused) failures.push(`${route.name}: ${method} ${pathname} answered ${status}${error ? ` ${error}` : ""}`);
}

if (failures.length) {
  console.error(`staff-auth-sweep: ${failures.length} of ${routes.length} staff route(s) did not refuse an unauthenticated caller:`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`staff-auth-sweep: all ${routes.length} staff routes refused an unauthenticated caller at ${base}.`);
}
