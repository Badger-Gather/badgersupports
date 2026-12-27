/* The feature-switch register — every switch owned, and none past its date.
 *
 * The rule (owner ruling, 28 November 2026, item 7 of the GitHub practices
 * review; the full text is in docs/DECISIONS.md at the same date): every switch
 * that can turn behaviour on or off is entered in docs/FEATURE-SWITCHES.md with
 * an owner. A RELEASE switch — one that hides unfinished work — also carries a
 * removal date, and is deleted by it. The standing kinds (ops and permissioning
 * switches, long-lived by design) carry a review date instead, six months out,
 * and are looked at again by it. A switch past its date is a defect, so the
 * gate reports it by name. REPORT-ONLY (owner ruling, 28 November 2026,
 * 23:50): checks report, they never block — the findings are named in the
 * output and the run continues.
 *
 * The register is a Markdown table on purpose: it is read by people in the
 * docs, and this module reads the same table, so the two cannot drift. A row
 * that does not parse is a problem — the register must stay readable by its
 * own gate.
 *
 * Run directly (node ops/switch-register.mjs) it prints its problems and exits
 * 0 whatever it found; the check gate imports switchRegisterProblems() instead.
 *
 * CALIBRATED 28 November 2026: no problems on the register as adopted; a
 * throwaway release row dated 2026-01-01 was named.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

/* Round-tripped through its components: Date.parse alone normalizes a date that does
   not exist (2026-02-30 parses as 2026-03-02), so the parsed date must give back the
   same year, month and day the register wrote. */
export const isDate = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

export function switchRegisterProblems(root = ROOT) {
  const file = path.join(root, "docs", "FEATURE-SWITCHES.md");
  const problems = [];
  if (!fs.existsSync(file)) return ["docs/FEATURE-SWITCHES.md does not exist"];
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  /* A path that exists but cannot be read (a directory, an unreadable file) is a
     named problem, not a throw out of this report-only function. */
  let lines;
  try { lines = fs.readFileSync(file, "utf8").split("\n"); }
  catch (e) { return [`docs/FEATURE-SWITCHES.md cannot be read (${e.message})`]; }
  for (const [i, line] of lines.entries()) {
    const t = line.trim();
    if (!t.startsWith("|")) continue;
    const cells = t.split("|").slice(1, -1).map((c) => c.trim());
    if (cells[0] === "Switch" || cells.every((c) => /^-+$/.test(c.replace(/[: ]/g, "")))) continue;
    if (cells.length !== 6) { problems.push(`register line ${i + 1}: ${cells.length} columns, the register's table has 6`); continue; }
    rows.push({ name: cells[0], kind: cells[1].toLowerCase(), owner: cells[2], removeBy: cells[3], reviewBy: cells[4] });
  }
  if (!rows.length) problems.push("the register's table holds no switches");
  const KINDS = ["release", "ops", "permissioning"];
  for (const r of rows) {
    if (!KINDS.includes(r.kind)) problems.push(`${r.name}: kind "${r.kind}" is not release, ops or permissioning`);
    if (!r.owner || r.owner === "—" || r.owner === "-") problems.push(`${r.name}: no owner named`);
    if (r.kind === "release") {
      if (!isDate(r.removeBy)) problems.push(`${r.name}: a release switch needs a removal date, the register says "${r.removeBy}"`);
      else if (r.removeBy < today) problems.push(`${r.name}: past its removal date ${r.removeBy} — remove the switch`);
    } else if (KINDS.includes(r.kind)) {
      if (r.removeBy.toLowerCase() !== "standing" || !isDate(r.reviewBy)) {
        problems.push(`${r.name}: a standing switch needs "standing" and a review date, the register says "${r.removeBy}" / "${r.reviewBy}"`);
      } else if (r.reviewBy < today) {
        problems.push(`${r.name}: past its review date ${r.reviewBy} — review the switch or set a new date`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
  const problems = switchRegisterProblems();
  for (const p of problems) console.log(`REPORT [switches] ${p}`);
  console.log(`switch register: ${problems.length} problem(s) reported; the run continues`);
  /* Report-only: exit 0 whatever was found (ruling, 28 November 2026, 23:50). */
}
