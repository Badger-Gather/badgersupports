import { isDirect } from "./direct.mjs";
/* The local rig: the built site from dist/ with its _headers and _redirects applied as Netlify
 * would, and /api/* dispatched straight into the real function against PGlite.
 *
 *   node ops/dev-server.mjs                 # build, then serve on PORT (default 8899)
 *   node ops/dev-server.mjs --no-build      # serve the last build
 *   node ops/dev-server.mjs --no-media      # away from the laptop: placeholders for the photos
 *   node ops/dev-server.mjs --today=2026-10-20
 *   node ops/dev-server.mjs --today=2026-10-20 --now=2026-10-20T12:00:00-05:00
 *                                          # --now pins the instant pages are drawn at, as
 *                                          # --today pins the date: a dated build alone leaves
 *                                          # event states (ended, happening) on the real clock
 *   PORT=8901 node ops/dev-server.mjs --connect=http://127.0.0.1:8903
 *                                          # sign in and send forms through a local Connect rig
 *                                          # (its `PORT=8903 node ops/dev.mjs --seed`): the shared
 *                                          # keys are its demo ones. Write 127.0.0.1, not localhost:
 *                                          # that rig dates every request as 127.0.0.1, so a page
 *                                          # opened at localhost fails its same-site check. PORT
 *                                          # 8899 or 8901, the two returns that rig accepts.
 *
 * A function's redirect carries the request's query as Netlify sends it (netlifyLocation).
 *
 * Nothing here writes off this machine: no Netlify, no email, and Connect is read-only — a form
 * drawn here may read Connect's current words, but its base is never sent to the live service
 * and a form sent here is never delivered to it. The one full-access case is --connect naming
 * a local rig, which takes that rig's demo keys only. Every page address is answered by the
 * page function (netlify/lib/pages.mjs), as on
 * Netlify, so a word saved with the edit button is published to the rig's in-memory revision and shows
 * on the next load.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

process.env.LOCAL_DB ||= "pglite";
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

/* The demo keys a local Connect rig signs with (its ops/fixtures/demo-account.json). Local values
   only: Connect's real keys live in Netlify's settings and never on this disk. */
const CONNECT_FIXTURE = path.resolve(ROOT, "../../BSS Intranet Transfer v23/ops/fixtures/demo-account.json");

export function useLocalConnect(origin) {
  const u = new URL(origin);
  if (!["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error(`--connect takes a local rig only, not ${origin}`);
  const keys = JSON.parse(fs.readFileSync(process.env.CONNECT_FIXTURE || CONNECT_FIXTURE, "utf8"));
  process.env.CONNECT_URL = u.origin;
  /* The fixture's demo keys are set outright, never filled in around inherited values:
     a credential inherited from the caller's environment belongs to another service
     and must not be used against the local rig. */
  for (const k of ["PUBLIC_SITE_SERVICE_KEY_ID", "PUBLIC_SITE_SERVICE_SECRET", "PUBLIC_SSO_SECRET"]) process.env[k] = keys[k];
}

/* Netlify keeps a request's query on a function's redirect whose Location has none of its own: a redirect that drops
   the query in the code arrives with it. The rig does as Netlify does, so a page reached by such a redirect is tested
   with the address the browser really shows. Where the query goes when the Location has a fragment
   is not known; it goes before the fragment here. */
export function netlifyLocation(search, status, location) {
  if (!search || search === "?" || status < 300 || status > 399 || !location || location.includes("?")) return location;
  const hash = location.indexOf("#");
  return hash < 0 ? location + search : location.slice(0, hash) + search + location.slice(hash);
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml", ".ics": "text/calendar; charset=utf-8",
};

function parseHeaders() {
  const file = path.join(DIST, "_headers");
  if (!fs.existsSync(file)) return [];
  const rules = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else { const i = line.indexOf(":"); rules.at(-1).headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
  }
  return rules;
}

function parseRedirects() {
  const file = path.join(DIST, "_redirects");
  if (!fs.existsSync(file)) return new Map();
  return new Map(fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => l.trim().split(/\s+/)).map(([from, to, status]) => [decodeURI(from), { to, status: Number(status) || 301 }]));
}

const matches = (pattern, p) => (pattern.endsWith("*") ? p.startsWith(pattern.slice(0, -1)) : p === pattern);

/* A served file must be the directory itself or inside it at a path boundary: a raw
   startsWith(DIST) also passes a sibling whose name merely begins with the same
   characters (a dist-evil folder), which is how the static route read files
   outside dist/. */
export function insideDir(dir, file) {
  return file === dir || file.startsWith(dir + path.sep);
}

/* The largest body the adapter will buffer for /api/: the application ceilings are
   64 KB for JSON (netlify/lib/http.mjs MAX_BODY) and 3 MB for a file upload
   (src/shared/forms.mjs), so 8 MiB covers a multipart upload with room to spare
   while still refusing an unbounded stream before routing, auth or any
   application limit runs. */
export const MAX_API_BODY = 8 * 1024 * 1024;

/* Buffer one /api/ request body with a ceiling: a declared length over the ceiling
   is refused before a byte is read. A stream that grows past the ceiling is drained
   without buffering further and refused when it ends: throwing out of the iteration
   would destroy the request stream, and the caller's 413 must be written on a live
   socket. Throws an error carrying status 413; the caller answers with that status. */
export async function collectApiBody(req, max = MAX_API_BODY) {
  const declared = Number(req.headers?.["content-length"] || 0);
  if (declared > max) { const e = new Error("request body too large"); e.status = 413; throw e; }
  const chunks = [];
  let size = 0;
  let over = false;
  for await (const c of req) {
    size += c.length;
    if (size > max) over = true;
    if (!over) chunks.push(c);
  }
  if (over) { const e = new Error("request body too large"); e.status = 413; throw e; }
  return Buffer.concat(chunks);
}

async function standIns() {
  const { default: sharp } = await import("sharp");
  const flat = () => sharp({ create: { width: 16, height: 12, channels: 3, background: { r: 200, g: 200, b: 200 } } });
  return { ".avif": await flat().avif().toBuffer(), ".webp": await flat().webp().toBuffer(), ".jpg": await flat().jpeg().toBuffer() };
}

export async function startServer({ port = Number(process.env.PORT) || 8899, today = null, now = null, media = true, localConnect = false } = {}) {
  /* A server started here is a verification server: it keeps Connect read-only (connect.mjs),
     so the live service key a machine happens to carry can be read with but never written
     with. Only an explicit local Connect rig (--connect, localConnect) gets full access. */
  const { useReadOnlyConnect } = await import("../netlify/lib/connect.mjs");
  if (!localConnect) useReadOnlyConnect(true);
  const { handle } = await import("../netlify/lib/router.mjs");
  const { useContent } = await import("../netlify/lib/content.mjs");
  const { handlePage, FUNCTION_SERVED } = await import("../netlify/lib/pages.mjs");
  const { chicagoDate } = await import("../src/render/context.mjs");
  useContent(null);
  const headerRules = parseHeaders();
  const redirects = parseRedirects();
  // Without the photos (--no-media) no variant is written: each is answered with a flat one of its format.
  const stand = media ? null : await standIns();

  const server = http.createServer(async (req, res) => {
    try {
      // Inside the try on purpose: a malformed Host header makes this URL
      // construction throw, and outside the try that rejection killed the
      // whole server process.
      const u = new URL(req.url, `http://${req.headers.host}`);
      if (u.pathname.startsWith("/api/")) {
        let body;
        try { body = await collectApiBody(req); }
        catch (e) { if (e?.status === 413) { res.writeHead(413); res.end(() => req.destroy()); return; } throw e; }
        const request = new Request(u, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
        const response = await handle(request, { ip: req.socket.remoteAddress });
        const headers = Object.fromEntries(response.headers);
        if (headers.location) headers.location = netlifyLocation(u.search, response.status, headers.location);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) headers["set-cookie"] = cookies;
        res.writeHead(response.status, headers);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const pathname = decodeURIComponent(u.pathname);
      // A page address: the page function, as Netlify sends it (netlify/functions/pages.mjs).
      if (["GET", "HEAD"].includes(req.method) && !/^\/(assets|media|calendar)\//.test(pathname) && (!path.extname(pathname) || pathname.endsWith(".html") || FUNCTION_SERVED.includes(pathname))) {
        const response = await handlePage(new Request(u, { method: req.method, headers: req.headers }), { today: today || chicagoDate(), ...(now === null ? {} : { now }) });
        const headers = Object.fromEntries(response.headers);
        if (headers.location) headers.location = netlifyLocation(u.search, response.status, headers.location);
        res.writeHead(response.status, headers);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const r = redirects.get(pathname) || redirects.get(pathname.replace(/\/$/, ""));
      if (r) { res.writeHead(r.status, { location: r.to }); res.end(); return; }
      let file = path.join(DIST, pathname);
      if (!insideDir(DIST, file)) { res.writeHead(400); res.end(); return; }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      let status = 200;
      if (!fs.existsSync(file)) {
        const asDir = path.join(DIST, pathname, "index.html");
        if (fs.existsSync(asDir)) file = asDir;
        else if (stand?.[path.extname(pathname)] && pathname.startsWith("/media/")) { res.writeHead(200, { "content-type": TYPES[path.extname(pathname)] }); res.end(stand[path.extname(pathname)]); return; }
        else { file = path.join(DIST, "404.html"); status = 404; }
      }
      const headers = { "content-type": TYPES[path.extname(file)] || "application/octet-stream" };
      for (const rule of headerRules) if (matches(rule.pattern, pathname)) for (const [k, v] of rule.headers) headers[k.toLowerCase()] = v;
      res.writeHead(status, headers);
      res.end(fs.readFileSync(file));
    } catch (e) {
      console.error(e);
      res.writeHead(500); res.end();
    }
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  return server;
}

if (isDirect(import.meta.url)) {
  const today = arg("today") || null;
  const media = !process.argv.includes("--no-media");
  if (arg("connect")) useLocalConnect(arg("connect"));
  // Without --connect the rig talks to no Connect at all (the local-only
  // guarantee in the header): an inherited CONNECT_URL from the environment
  // of the caller is cleared, never left active and reported as the Connect
  // this rig uses.
  else delete process.env.CONNECT_URL;
  if (!process.argv.includes("--no-build")) {
    const { build } = await import("./build.mjs");
    const r = await build({ today, media });
    console.log(`built ${r.pages.length} pages for ${r.today}`);
  }
  const port = Number(process.env.PORT) || 8899;
  const nowArg = arg("now");
  const now = nowArg && Number.isFinite(Date.parse(nowArg)) ? Date.parse(nowArg) : null;
  await startServer({ port, today, now, media, localConnect: !!arg("connect") });
  const connect = !process.env.CONNECT_URL ? "no Connect" : arg("connect") ? `Connect: ${process.env.CONNECT_URL} (local rig)` : `Connect: ${process.env.CONNECT_URL} (read-only)`;
  console.log(`http://localhost:${port}/  (database: PGlite in memory; ${connect}; nothing else leaves this machine)`);
}
