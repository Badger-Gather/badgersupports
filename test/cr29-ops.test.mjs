/* CR29 cluster F (ops tooling, docs, contract, form definitions): the unit
   tests the verdict sketches name for P27-6, P27-8, P27-54, P27-55, P27-60,
   P27-61, P27-62 and P29-23. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { switchRegisterProblems } from "../ops/switch-register.mjs";
import { dangerousOps } from "../ops/migration-safety.mjs";
import { sourceProblems } from "../ops/editable.mjs";
import { buttonRowFindings } from "../ops/check-button-rows.mjs";
import { staffRoutesFrom } from "../ops/staff-auth-sweep.mjs";
import { definitionProblems } from "../src/shared/forms.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cr29-ops-"));

test("P27-6: an unreadable register is a named problem, not a throw", () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, "docs", "FEATURE-SWITCHES.md"), { recursive: true });
  const problems = switchRegisterProblems(root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /FEATURE-SWITCHES\.md cannot be read/);
  assert.deepEqual(switchRegisterProblems(tmp()), ["docs/FEATURE-SWITCHES.md does not exist"], "a missing register keeps its existing problem");
});

test("P27-8: both applications offer a 0 semesters option, existing ids unchanged", () => {
  for (const name of ["staff-application", "volunteer-application"]) {
    const def = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "forms", `${name}.json`), "utf8"));
    const q = def.sections.flatMap((s) => s.questions || []).find((x) => x.id === "semesters");
    assert.equal(q.required, true);
    assert.deepEqual(q.options.map((o) => o.id), ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8_plus"]);
    assert.equal(q.options[0].label, "0");
    assert.deepEqual(definitionProblems(def).filter((p) => p.at.includes("semesters")), []);
  }
});

test("P27-54: a multiline literal before a finding does not shift its line", () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, "src", "client"), { recursive: true });
  fs.mkdirSync(path.join(root, "content"), { recursive: true });
  fs.writeFileSync(path.join(root, "content", "text.json"), JSON.stringify({ text: {} }));
  const row = (label) => `el("div", { className: "staff-actions" }, el("button", {}, "${label}"))`;
  const source = [
    "const note = `one",
    "two",
    "three`;",
    `const view = el("div", {},`,
    `  ${row("Save")},`,
    `  ${row("Delete")});`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(root, "src", "client", "fixture.js"), source);
  const found = buttonRowFindings(root);
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /fixture\.js:5 —/, "the first row stands on line 5 of the original source");
});

test("P27-55: a single-quoted hard-coded aria-label is flagged", () => {
  const src = "export const x = () => html`<button aria-label='Close the panel'>x</button>`;";
  const problems = sourceProblems("fixture.mjs", src);
  assert.ok(problems.some((p) => p.includes("aria-label")), `single-quoted value is reported: ${problems}`);
  const dq = "export const x = () => html`<button aria-label=\"Close the panel\">x</button>`;";
  assert.ok(sourceProblems("fixture.mjs", dq).some((p) => p.includes("aria-label")), "the double-quoted form still reports");
});

test("P27-60: a waiver reason must start on the waiver's own line", () => {
  const ops = (sql) => dangerousOps(sql).map((o) => o.op);
  assert.deepEqual(ops("-- migration-safety: waive drop-table —\nDROP TABLE t;"), ["drop-table"], "code on the next line is not a reason");
  assert.deepEqual(ops("-- migration-safety: waive drop-table — the code stopped using t in the previous release\nDROP TABLE t;"), [], "a reason on the same line waives");
});

test("P27-61: ALTER TABLE RENAME <col> TO is a column rename; table and constraint renames are not", () => {
  const ops = (sql) => dangerousOps(sql).map((o) => o.op);
  assert.deepEqual(ops("ALTER TABLE t RENAME old_col TO new_col;"), ["rename-column"]);
  assert.deepEqual(ops("ALTER TABLE t RENAME COLUMN old_col TO new_col;"), ["rename-column"], "the COLUMN form reports once");
  assert.deepEqual(ops("ALTER TABLE t RENAME TO t2;"), ["rename-table"]);
  assert.deepEqual(ops("ALTER TABLE t RENAME CONSTRAINT old_c TO new_c;"), []);
});

test("P27-62: a staff route declared with new RegExp is rejected, not swept past", () => {
  const literal = `{ name: "staffMe", method: "GET", pattern: /^\\/api\\/staff\\/me$/, tier: "director", run: staffMe },`;
  assert.equal(staffRoutesFrom(literal).length, 1);
  const regexp = `{ name: "staffX", method: "GET", pattern: new RegExp("^/api/staff/x$"), tier: "director", run: staffX },`;
  assert.throws(() => staffRoutesFrom(`${literal}\n${regexp}`), /cannot parse/);
  const router = fs.readFileSync(path.join(ROOT, "netlify", "lib", "router.mjs"), "utf8");
  /* 36: the 34 standing routes plus Q-1237's two maintenance routes
     (staffMaintenance, maintenanceSetRoute), both parsing like the rest. */
  assert.equal(staffRoutesFrom(router).length, 36, "the real router's staff routes all parse");
});

test("P27-62: an escaped-slash RegExp string staff route is rejected, not invisible", () => {
  const literal = String.raw`{ name: "staffMe", method: "GET", pattern: /^\/api\/staff\/me$/, tier: "director", run: staffMe },`;
  assert.equal(staffRoutesFrom(literal).length, 1);
  // As it appears in source text, the string carries double backslashes.
  const escaped = String.raw`{ name: "staffX", method: "GET", pattern: new RegExp("^\\/api\\/staff\\/x$"), tier: "director", run: staffX },`;
  assert.throws(() => staffRoutesFrom(`${literal}\n${escaped}`), /cannot parse/, "the double-backslash form is counted as a declaration the extractor cannot parse");
});

test("P27-62: a staff route held in a variable is rejected, not invisible", () => {
  const literal = String.raw`{ name: "staffMe", method: "GET", pattern: /^\/api\/staff\/me$/, tier: "director", run: staffMe },`;
  const defined = String.raw`const P = /^\/api\/staff\/x$/;`;
  const used = `{ name: "staffY", method: "GET", pattern: P, tier: "director", run: staffY },`;
  assert.throws(() => staffRoutesFrom(`${literal}\n${defined}\n${used}`), /cannot parse/, "the definition line carries the staff literal in a shape the extractor cannot parse");
  assert.throws(() => staffRoutesFrom(`${literal}\n${used}`), /cannot parse/, "a pattern entry naming a variable is unaccountable even with no literal in sight");
});

test("P29-23: a maxLength override above the type maximum is a definition problem", () => {
  const base = (q) => ({
    schema: "bss.form/1", key: "test-form", version: 1, title: "Test", state: "closed", closedMessage: "Closed.",
    sections: [{ id: "main", title: "Main", questions: [q] }],
  });
  for (const [type, over, atMax] of [["short", 201, 200], ["long", 5000, 4000], ["email", 255, 254], ["tel", 41, 40]]) {
    const overDef = base({ id: "q1", type, label: "Q", maxLength: over });
    assert.ok(definitionProblems(overDef).some((p) => p.code === "max-length-above-type-max"), `${type} at ${over} is refused`);
    const okDef = base({ id: "q1", type, label: "Q", maxLength: atMax });
    assert.ok(!definitionProblems(okDef).some((p) => p.code === "max-length-above-type-max"), `${type} at its maximum stands`);
  }
});
