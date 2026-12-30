/* Migration safety — a publish may only ADD database structure.
 *
 * The rule (owner ruling, 28 November 2026, item 5 of the GitHub practices review;
 * the full text is in docs/DECISIONS.md at the same date): a publish adds tables,
 * columns and indexes and removes nothing. A removal or a rename waits at least one
 * release — the code stops using the old shape first and ships, and a later publish
 * removes it — so every publish can be undone by redeploying the code before it,
 * against the schema it leaves behind. An applied migration is never edited.
 *
 * This module carries the dangerous-operations list from Instacart's
 * strong_migrations, ported to this repository's migration.sql files:
 *
 *   drop-table            DROP TABLE
 *   drop-column           DROP COLUMN
 *   rename-table          ALTER TABLE ... RENAME TO
 *   rename-column         RENAME COLUMN
 *   set-not-null          ALTER COLUMN ... SET NOT NULL on an existing column
 *   index-not-concurrent  CREATE INDEX or DROP INDEX without CONCURRENTLY
 *   backfill-with-alter   UPDATE of a table in the same migration that adds a
 *                         column to it (the backfill runs inside the altering
 *                         transaction and holds its locks for the whole fill)
 *
 * A dangerous operation is allowed only when the migration itself waives it, one
 * line per operation, in a comment:
 *
 *   -- migration-safety: waive drop-column — <why this is safe, and the release
 *      in which the code stopped using the column>
 *
 * The waiver is the record that the wait-a-release rule was kept; the gate cannot
 * count releases, so it demands the sentence instead.
 *
 * THE BASELINE. Every migration that existed when the rule was adopted
 * (28 November 2026) is named below and is not scanned: those migrations are
 * applied, and applied migrations are never edited, so the rule can only bind
 * migrations added after adoption. Editing a baseline migration to add a
 * dangerous operation would evade this check; it is already forbidden by the
 * never-edit rule, and it would show in the diff.
 *
 * The scan reads SQL with line comments stripped, so a waiver line or a note
 * mentioning DROP TABLE does not trip it; a dangerous operation spelled inside a
 * string literal would, and is waived the same way.
 *
 * REPORT-ONLY (owner ruling, 28 November 2026, 23:50): checks report, they
 * never block. Run directly (node ops/migration-safety.mjs) it prints its
 * findings and exits 0; the check gate imports migrationSafetyProblems() and
 * reports them the same way. Nothing here stops a landing or a publish.
 *
 * CALIBRATED 28 November 2026: no findings on the tree at adoption; a throwaway
 * planted migration carrying a DROP COLUMN was named, and the same file with
 * the waiver line reported nothing.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const BASELINE = new Set(["001_intake", "002_staff", "003_files", "004_session_check", "005_edit_history", "006_outbox_claims", "007_staff_method", "008_site_structure", "009_form_settings", "010_hiring_context", "011_outbox_stuck", "012_session_limits", "013_program_requesting"]);

export function dangerousOps(sqlRaw) {
  const waived = new Set();
  /* A waiver counts only in its documented form — "waive <op> — <reason>": a bare
     "waive <op>" with no reason after the dash waives nothing. */
  /* Whitespace in a waiver is same-line only ([ \t], never \s): a reason must
     start with a non-space character on the waiver's own line, before line end. */
  for (const m of sqlRaw.matchAll(/--[ \t]*migration-safety:[ \t]*waive[ \t]+([a-z][a-z-]*)[ \t]+—[ \t]*\S/gi)) waived.add(m[1].toLowerCase());
  const sql = sqlRaw.replace(/--[^\n]*/g, "");
  const found = [];
  const add = (op, label) => { if (!waived.has(op)) found.push({ op, label }); };
  if (/\bDROP\s+TABLE\b/i.test(sql)) add("drop-table", "removes a table (DROP TABLE)");
  if (/\bDROP\s+COLUMN\b/i.test(sql) || /\bDROP\s+(?!TABLE\b|INDEX\b|CONSTRAINT\b|COLUMN\b)["`]?\w+/i.test(sql)) add("drop-column", "removes a column (DROP COLUMN)");
  if (/\bALTER\s+TABLE\b[^;]*?\bRENAME\s+TO\b/i.test(sql)) add("rename-table", "renames a table (RENAME TO)");
  if (/\bRENAME\s+COLUMN\b/i.test(sql)) add("rename-column", "renames a column (RENAME COLUMN)");
  /* ALTER TABLE … RENAME <col> TO … (COLUMN keyword omitted) is a column rename;
     RENAME TO (table) and RENAME CONSTRAINT are not. */
  if (/\bALTER\s+TABLE\b[^;]*?\bRENAME\s+(?!TO\b|CONSTRAINT\b)["`]?\w+["`]?\s+TO\b/i.test(sql) && !found.some((f) => f.op === "rename-column")) add("rename-column", "renames a column (RENAME <column> TO)");
  if (/\bSET\s+NOT\s+NULL\b/i.test(sql)) add("set-not-null", "sets NOT NULL on an existing column");
  for (const m of sql.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?/gi)) {
    if (!m[1]) add("index-not-concurrent", "creates an index without CONCURRENTLY");
  }
  for (const m of sql.matchAll(/\bDROP\s+INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?/gi)) {
    if (!m[1]) add("index-not-concurrent", "drops an index without CONCURRENTLY");
  }
  const altered = new Set();
  for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:["`]?\w+["`]?\.)?["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?/gi)) altered.add(m[1].toLowerCase());
  const filled = new Set();
  for (const m of sql.matchAll(/\bUPDATE\s+(?:["`]?\w+["`]?\.)?["`]?(\w+)["`]?\b/gi)) if (altered.has(m[1].toLowerCase())) filled.add(m[1].toLowerCase());
  for (const t of filled) add("backfill-with-alter", `fills ${t} with UPDATE in the same migration that adds a column to it`);
  return found;
}

export function migrationSafetyProblems(root = ROOT) {
  const dir = path.join(root, "netlify", "database", "migrations");
  const problems = [];
  const dirs = fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const d of BASELINE) {
    if (!dirs.includes(d)) problems.push(`the adoption baseline names ${d}, which is not in netlify/database/migrations`);
  }
  for (const d of dirs) {
    if (BASELINE.has(d)) continue;
    const file = path.join(dir, d, "migration.sql");
    const sql = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    for (const o of dangerousOps(sql)) {
      problems.push(`${d}: ${o.label} — waive it in the migration (-- migration-safety: waive ${o.op} — <reason>) or split it across releases`);
    }
  }
  /* Flat <number>_<slug>.sql migrations are migrations too (publish-safety.mjs accepts
     both forms): a flat file is safety-scanned exactly like a directory's migration.sql. */
  const flats = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /^\d+_[a-z0-9_-]+\.sql$/i.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const f of flats) {
    if (BASELINE.has(f.replace(/\.sql$/i, ""))) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    for (const o of dangerousOps(sql)) {
      problems.push(`${f}: ${o.label} — waive it in the migration (-- migration-safety: waive ${o.op} — <reason>) or split it across releases`);
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
  const problems = migrationSafetyProblems();
  for (const p of problems) console.log(`REPORT [migrations] ${p}`);
  console.log(`migration safety: ${problems.length} problem(s) reported; the run continues`);
  /* Report-only: exit 0 whatever was found (ruling, 28 November 2026, 23:50). */
}
