/* Q-3311: four shapes escaped the migration-safety scan — a COLUMN-less DROP, a
   schema-qualified ALTER ... ADD paired with a schema-qualified UPDATE backfill, a
   flat <number>_<slug>.sql migration, and a waiver with no reason. Fixtures for each. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dangerousOps, migrationSafetyProblems } from "../ops/migration-safety.mjs";

const ops = (sql) => dangerousOps(sql).map((o) => o.op);

test("Q-3311: a COLUMN-less drop is flagged, as DROP COLUMN is", () => {
  assert.deepEqual(ops("ALTER TABLE t DROP COLUMN c;"), ["drop-column"]);
  assert.deepEqual(ops("ALTER TABLE t DROP c;"), ["drop-column"]);
  assert.deepEqual(ops("DROP TABLE t;"), ["drop-table"], "a table drop is not double-counted as a column drop");
});

test("Q-3311: a schema-qualified backfill is caught", () => {
  const sql = "ALTER TABLE public.t ADD COLUMN c int;\nUPDATE public.t SET c = 1;";
  assert.deepEqual(ops(sql), ["backfill-with-alter"]);
  assert.deepEqual(ops("ALTER TABLE t ADD COLUMN c int;\nUPDATE t SET c = 1;"), ["backfill-with-alter"], "the unqualified pair still registers");
  assert.deepEqual(ops("ALTER TABLE public.t ADD c int;\nUPDATE public.t SET c = 1;"), ["backfill-with-alter"], "ADD without COLUMN also registers");
});

test("Q-3311: a waiver needs its reason", () => {
  assert.deepEqual(ops("-- migration-safety: waive drop-column\nALTER TABLE t DROP COLUMN c;"), ["drop-column"], "a bare waiver waives nothing");
  assert.deepEqual(ops("-- migration-safety: waive drop-column — the code stopped using c in the previous release\nALTER TABLE t DROP COLUMN c;"), [], "the documented form, with a reason, waives");
});

test("Q-3311: flat migration files are scanned", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mig-safety-"));
  const dir = path.join(root, "netlify", "database", "migrations");
  fs.mkdirSync(dir, { recursive: true });
  // The baseline directories the module names must exist for a clean report.
  for (const d of ["001_intake", "002_staff", "003_files", "004_session_check", "005_edit_history", "006_outbox_claims", "007_staff_method", "008_site_structure", "009_form_settings", "010_hiring_context", "011_outbox_stuck", "012_session_limits", "013_program_requesting"]) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, "099_flat_drop.sql"), "ALTER TABLE t DROP c;\n");
  fs.mkdirSync(path.join(dir, "098_dir_drop"));
  fs.writeFileSync(path.join(dir, "098_dir_drop", "migration.sql"), "ALTER TABLE t DROP COLUMN c;\n");
  const problems = migrationSafetyProblems(root);
  assert.ok(problems.some((p) => p.startsWith("099_flat_drop.sql:")), `the flat file is reported: ${problems}`);
  assert.ok(problems.some((p) => p.startsWith("098_dir_drop:")), `the directory migration is reported: ${problems}`);
});

test("Q-3311: verdicts on the repository's own migrations are unchanged", () => {
  assert.deepEqual(migrationSafetyProblems(), [
    "014_rights: creates an index without CONCURRENTLY — waive it in the migration (-- migration-safety: waive index-not-concurrent — <reason>) or split it across releases",
  ], "the one pre-existing report stands, and no compliant migration gained a finding");
});
