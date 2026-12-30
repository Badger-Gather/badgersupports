/* Publication gate (permanent directive, 28 December 2026): the mandatory
 * release gate over the ACTUAL assembled artifact — the exact tree that would
 * be uploaded (dist/, per netlify.toml's publish directory) plus the deployment
 * configuration that selects it. Restrictive by default: a file ships only if
 * the allowlist (SHIPS in ops/build.mjs, the one list) names its shape, and
 * each control below names its own class of prohibited content so a failure
 * says which protection fired. Fail closed: a missing artifact, an unreadable
 * file, or a gate that cannot run is itself a problem and blocks publication.
 * No check here touches the database or the network. */

import fs from "node:fs";
import path from "node:path";
import { SHIPS, deliveredProblems } from "./build.mjs";

const TEXT_EXT = /\.(?:html|css|js|mjs|json|svg|txt|xml|ics)$|^_headers$|^_redirects$/;

/* Internal artifacts: repository furniture that must never be web-served. */
const INTERNAL = [
  [/(^|\/)(?:AGENTS|CLAUDE|README|CONTRIBUTING|CHANGELOG|WORK|PUBLISHES)(?:\.[a-z0-9]+)?$/i, "a repository document"],
  [/\.(?:md|markdown|toml|ya?ml|lock)$/i, "a document or configuration file"],
  [/(^|\/)(?:docs?|ops|test|tests|__tests__|spec|scripts|migrations|node_modules|\.git|\.github)\//i, "an internal directory"],
  [/\.(?:test|spec)\.[a-z]+$/i, "a test file"],
  [/(^|\/)\.env[^/]*$/i, "an environment file"],
  [/\.(?:bak|orig|tmp|swp|log|sql|pem|key|p12|pfx)$/i, "a backup, log, database or key file"],
  [/(^|\/)\.DS_Store$/, "a filesystem metadata file"],
];

/* Suspected credentials: patterns only, never values beyond a short prefix. */
const CREDENTIALS = [
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, "a private key block"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key id"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, "a GitHub token"],
  [/\bsk-(?:live|proj)-[A-Za-z0-9_-]{16,}\b/, "a secret API key"],
  [/\bpostgres(?:ql)?:\/\/[^:\s/]+:[^@\s/]{4,}@/, "a database URL carrying a password"],
  [/\b(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["'][A-Za-z0-9+/=_-]{20,}["']/i, "a credential assignment"],
  [/\b(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*[A-Za-z0-9+/=_-]{24,}\b/i, "an unquoted credential assignment"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, "a JSON Web Token"],
  [/\bxox[bpa]-[A-Za-z0-9-]{10,}\b/, "a Slack token"],
];

/* Customer documents: records-shaped files that are never public assets. */
const CUSTOMER_DOC = [
  [/\.(?:pdf|docx?|xlsx?|csv|tsv)$/i, "a document or spreadsheet file"],
  [/(?:roster|applicants?|applications?|submissions?|signups?|member[-_ ]?list|records?)[^/]*\.[a-z0-9]+$/i, "a records-shaped filename"],
];

/* Internal material in shipped data files: the record's own working
 * material, read from the CONTENTS of an allowlisted data file. The other
 * controls ask what a file is or catch a named shape; this one reads what a
 * data file says — a note key, an internal document's name, a path on the
 * build machine, a review record's prose. A data file is fetchable with no
 * session, so none of it may stand in one. (The Gather escape: allowlisted
 * configuration files shipped carrying exactly this class, because every
 * gate checked membership and shape and none read the contents.) Calibrated
 * against production 804f841's shipped data files: no marker matches any of
 * them. A bare finding number is deliberately not a marker — shipped
 * content carries legitimate ones; the identifier is internal only in its
 * record-prose shape, beside its tier. */
const INTERNAL_MATERIAL = [
  [/"_(?:comment|note|why|todo|about)"/, "a documentation key"],
  [/\b(?:BACKEND\.md|RUN-RECORD\.md|BUILD-STATE\.md|WORK\.md)\b/, "a reference to an internal working document"],
  [/\/home\/hatch\/|~\/workspace\/|\/Users\/nicholassinn\//, "a path on the machine that built the site"],
  [/\bRECORD CORRECTION\b/, "an internal review record's correction prose"],
  [/\bTier\s?\d+\s*(?:,|\()\s*F-\d+\b/, "an internal review record's finding identifier"],
];

/* Development isolation: fixtures, mocks and local endpoints stay out. */
const DEV = [
  [/(^|\/)(?:fixtures?|mocks?|__mocks__|dev|demo|sample|seed)(?:\/|[-_.])/i, "a fixture or development path"],
  [/\b(?:localhost|127\.0\.0\.1)(?::\d+)?\b/, "a local endpoint reference"],
  [/\bPLAYWRIGHT|data-testid\b/, "a test-interface marker"],
];

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) out.push(...walk(p, base));
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

/* Anything in the artifact that is not a regular file — a symlink above all —
 * is named here: the build writes regular files only, and a link could serve
 * content the gate never read. */
function nonFileProblems(artifactDir, files) {
  const problems = [];
  for (const f of files) {
    const st = fs.lstatSync(path.join(artifactDir, f));
    if (st.isSymbolicLink()) problems.push(`allowlist: ${f}: a symbolic link — only regular files ship, and a link's target is content the gate has not examined`);
    else if (!st.isFile()) problems.push(`allowlist: ${f}: not a regular file — the gate cannot verify it, so it blocks`);
  }
  return problems;
}

/* The deployment configuration control: the publish directory must be the
 * dedicated build output, and redirects/headers shipped in the artifact must
 * not expose internal paths. */
export function deploymentConfigProblems(root, files, readText) {
  const problems = [];
  let toml = "";
  try { toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8"); }
  catch { return ["deployment: netlify.toml cannot be read — the gate cannot verify the publish directory"]; }
  const publish = toml.match(/^\s*publish\s*=\s*"([^"]*)"/m)?.[1];
  if (publish !== "dist") problems.push(`deployment: netlify.toml publish directory is ${JSON.stringify(publish ?? null)}, not the dedicated build directory "dist"`);
  const functions = toml.match(/^\s*functions\s*=\s*"([^"]*)"/m)?.[1];
  if (functions !== "netlify/functions") problems.push(`deployment: netlify.toml functions directory is ${JSON.stringify(functions ?? null)}, not "netlify/functions"`);
  for (const f of files.filter((x) => x === "_redirects" || x === "_headers")) {
    const text = readText(f);
    if (text == null) continue;
    for (const line of text.split("\n")) {
      if (/\/(?:\.env|\.git\/|netlify\/|ops\/|docs\/|test\/|migrations\/)/i.test(line) || /(?:AGENTS|CLAUDE|README|CONTRIBUTING|WORK|PUBLISHES)\.(?:md|txt)\b/i.test(line)) problems.push(`deployment: ${f} exposes an internal path: ${line.trim().slice(0, 60)}`);
    }
  }
  return problems;
}

/* publicationGateProblems(artifactDir, { root }) -> array of problem strings,
 * each prefixed with its control. An empty array is the only pass. */
export async function publicationGateProblems(artifactDir, { root = path.resolve(artifactDir, "..") } = {}) {
  const problems = [];
  if (!artifactDir || !fs.existsSync(artifactDir) || !fs.statSync(artifactDir).isDirectory()) {
    return [`allowlist: the assembled artifact ${JSON.stringify(artifactDir)} does not exist — nothing may publish without the artifact the gate examines`];
  }
  let files;
  try { files = walk(artifactDir); }
  catch (e) { return [`allowlist: the artifact cannot be listed (${e.message}) — the gate cannot run, so publication is blocked`]; }
  if (!files.length) problems.push("allowlist: the artifact is empty — a build that produced nothing must not publish");
  const readText = (f) => {
    try { return fs.readFileSync(path.join(artifactDir, f), "utf8"); }
    catch { problems.push(`source: ${f}: cannot be read — the gate cannot verify it, so it blocks`); return null; }
  };

  /* Control 1 — the allowlist itself, plus the delivered-files cleanliness
   * checks (comments, source-map references) that already guard the artifact. */
  try { problems.push(...nonFileProblems(artifactDir, files)); }
  catch (e) { problems.push(`allowlist: an artifact entry cannot be examined (${e.message}) — the gate cannot run, so publication is blocked`); }
  for (const f of files) if (!SHIPS.some((re) => re.test(f))) problems.push(`allowlist: ${f}: not on the list of what ships`);
  try { for (const p of await deliveredProblems(artifactDir)) problems.push(`source: ${p}`); }
  catch (e) { problems.push(`source: the delivered-files check could not run (${e.message}) — a malfunctioning check blocks publication`); }

  for (const f of files) {
    /* Control 2 — internal artifacts. */
    for (const [re, what] of INTERNAL) if (re.test(f)) { problems.push(`internal: ${f}: ${what}`); break; }
    /* Control 4 — customer documents. Document extensions are caught anywhere;
     * the records-shaped filename pattern applies only to data/text files — a
     * public photo whose name mentions a signup is a photo, not a record. */
    if (CUSTOMER_DOC[0][0].test(f)) problems.push(`customer-documents: ${f}: ${CUSTOMER_DOC[0][1]}`);
    else if (/\.(?:json|txt|xml|html|js|mjs|ics|svg)$/i.test(f) && CUSTOMER_DOC[1][0].test(f)) problems.push(`customer-documents: ${f}: ${CUSTOMER_DOC[1][1]}`);
    /* Control 6a — source protection: no source-map files ship at all. */
    if (/\.map$/i.test(f)) { problems.push(`source: ${f}: a source map file`); continue; }
    if (!TEXT_EXT.test(f)) continue;
    const text = readText(f);
    if (text == null) continue;
    /* Control 3 — suspected credentials. */
    for (const [re, what] of CREDENTIALS) if (re.test(text)) problems.push(`credentials: ${f}: contains ${what} — suspected credentials block pending verification`);
    /* Control 5 — development isolation (content markers). */
    for (const [re, what] of DEV.slice(1)) if (re.test(text)) problems.push(`development: ${f}: contains ${what}`);
    /* Control 6b — source protection: no source-map references in shipped text. */
    if (/sourceMappingURL=/.test(text)) problems.push(`source: ${f}: a source map reference`);
    /* Control 8 — internal material in shipped data files (contents, not
     * shape: see INTERNAL_MATERIAL above). */
    if (/\.(?:json|txt)$/i.test(f)) for (const [re, what] of INTERNAL_MATERIAL) if (re.test(text)) problems.push(`internal-material: ${f}: contains ${what} — the record's working material stands in the record, not in a file a browser may fetch`);
  }
  /* Control 5 (paths) — fixture/development directories in the tree. */
  for (const f of files) if (DEV[0][0].test(f)) problems.push(`development: ${f}: ${DEV[0][1]}`);
  /* Control 7 — deployment configuration. */
  try { problems.push(...deploymentConfigProblems(root, files, readText)); }
  catch (e) { problems.push(`deployment: the deployment-configuration check could not run (${e.message}) — a malfunctioning check blocks publication`); }
  return problems;
}
