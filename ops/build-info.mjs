/* What a build is: the site's version, the commit it was built from, the day it was built and
 * the context it was built for (versioning convention, adopted 28 Nov 2026).
 *
 * The version is package.json's — the one place the site's version lives. The commit is
 * Netlify's COMMIT_REF when the build runs on Netlify's machines; a build on the laptop is a
 * git checkout, so its own HEAD answers instead. The context is Netlify's CONTEXT when set,
 * else the build's own kind (production, or prototype for every other build).
 *
 * ops/build.mjs stamps the record into the build's output as dist/build-info.json, carries it
 * in .build/server.json for the pages the API renders, and hands it to the renderer, whose
 * footer draws one line from it: the version and the commit.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

/* package.json's version, or null when it carries none. */
export function siteVersion(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version || null;
  } catch {
    return null;
  }
}

/* { version, commit, built, context }. `today` is the build's own day (Chicago, YYYY-MM-DD);
 * without one, the day the record is made answers. A commit that cannot be read is "unknown":
 * the record still names the version, and the footer line says so rather than guessing. */
export function buildInfo({ production = false, today = null, env = process.env, root = ROOT } = {}) {
  let commit = String(env.COMMIT_REF || "").trim().slice(0, 7);
  if (!commit) {
    try {
      commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      commit = "unknown";
    }
  }
  return {
    version: siteVersion(root),
    commit: commit || "unknown",
    built: today || new Date().toISOString().slice(0, 10),
    context: env.CONTEXT || (production ? "production" : "prototype"),
  };
}
