/* Record a publish in PUBLISHES.md: one line per publish, in the fixed form
 *
 *   2026-11-28 · Public v1.0.0 · commit f2f4888 · Netlify deploy 6b056645
 *
 * (versioning convention, adopted 28 Nov 2026). Publishing stays the owner's, from the laptop
 * publish file; this is the step that follows it, run from the site folder once the new deploy
 * is the one answering:
 *
 *   node ops/record-publish.mjs --deploy <the new deploy's id>
 *
 * The version is package.json's, the commit the checkout's HEAD and the date today in Chicago,
 * unless named: --commit, --date, --version each override one. The deploy id is the one Netlify
 * names for the publish (the publish file's window and log carry it). A publish already
 * recorded — same commit, same deploy — is not written twice. This writes one line to one
 * file; it deploys, pushes and contacts nothing.
 *
 * One step stays manual, and this script names it when it runs: the version's heading in
 * docs/VERSION-HISTORY.md takes the publish date (## [1.0.0] - 2026-11-28), so the history
 * records the release the publish made.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { execFileSync } from "node:child_process";
import { isDirect } from "./direct.mjs";
import { siteVersion } from "./build-info.mjs";
import { chicagoDate } from "../src/render/context.mjs";
import { finish } from "./finish.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
export const PUBLISHES_FILE = path.join(ROOT, "PUBLISHES.md");

/* The fixed form. A publish from before the convention carries no version: (pre-versioning). */
export function publishLine({ date, version, commit, deploy }) {
  return `${date} · Public ${version ? `v${version}` : "(pre-versioning)"} · commit ${commit} · Netlify deploy ${deploy}`;
}

/* One named argument, in either documented form: `--name value` or `--name=value`.
 * A flag with no value, or followed by another flag, counts as not named. */
export function parseArg(argv, name) {
  const flag = `--${name}`;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === flag) {
      const v = argv[i + 1];
      return v && !v.startsWith("--") ? v : null;
    }
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1) || null;
  }
  return null;
}

/* The same commit can be named by its short SHA or its full SHA: the identities
 * match when one, lower-cased, is a prefix of the other (never for a stub under
 * four characters, which could stand for many commits). */
export function sameCommit(a, b) {
  const x = String(a ?? "").trim().toLowerCase();
  const y = String(b ?? "").trim().toLowerCase();
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short);
}

/* Append the line at the head of PUBLISHES.md's ## Publishes list (newest first).
 * Returns true when the line was written, false when it already stood there. */
export function appendPublish(entry, file = PUBLISHES_FILE) {
  const line = publishLine(entry);
  const text = fs.readFileSync(file, "utf8");
  const dupe = text.split("\n").some((l) => {
    const m = l.match(/· commit (\S+) · Netlify deploy (\S+)\s*$/);
    return m !== null && sameCommit(m[1], entry.commit) && m[2] === entry.deploy;
  });
  if (dupe) return false;
  const lines = text.split("\n");
  const head = lines.findIndex((l) => l.trim() === "## Publishes");
  if (head < 0) throw new Error("PUBLISHES.md carries no ## Publishes section to write under");
  let at = head + 1;
  while (at < lines.length && lines[at].trim() === "") at++;
  lines.splice(at, 0, line);
  fs.writeFileSync(file, lines.join("\n"));
  return true;
}

if (isDirect(import.meta.url)) {
  const arg = (name) => parseArg(process.argv, name);
  try {
    const deploy = arg("deploy");
    if (!deploy) throw new Error("name the publish's deploy: node ops/record-publish.mjs --deploy <deploy id>");
    let commit = arg("commit");
    if (!commit) commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    const entry = { date: arg("date") || chicagoDate(), version: arg("version") || siteVersion(ROOT), commit, deploy };
    const added = appendPublish(entry);
    console.log(added ? `Recorded in PUBLISHES.md: ${publishLine(entry)}` : `Already recorded in PUBLISHES.md: ${publishLine(entry)}`);
    if (entry.version) console.log(`One step stays manual: give the version's heading in docs/VERSION-HISTORY.md its date — ## [${entry.version}] - ${entry.date}.`);
    finish(0);
  } catch (e) {
    console.error(e.message);
    finish(1);
  }
}
