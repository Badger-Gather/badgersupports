/* Q-3088 — a name used in a block before its own const/let declaration in that
   block throws a ReferenceError when the block runs (the temporal dead zone),
   before any of the statement's work happens. src/client/staff-signin.js
   carried exactly that: call() read its `body` parameter in the fetch it
   builds, and a later statement in the same try block declared
   `const body = await res.json()`, which shadows the parameter for the whole
   block — so every ask the staff page made threw before it reached the
   network, each caller caught it as a failed call, and a signed-in staff
   member was shown the load-error state with no sign-in form. Nothing in the
   API suites could see it: the fault is in the browser module alone.
 *
 * This test is the permanent check for the pattern, repo-wide over the
 * browser and shared modules (src/client, src/shared): it parses each file
 * and fails on any name that is read, in value position, in a statement of a
 * block that declares that name with const/let in a later statement of the
 * same block. Reads inside a nested function body are not counted (they run
 * when the function is called, by which time the declaration has run), and
 * neither are reads in a nested scope that binds the name itself (a block, a
 * loop head or a catch parameter) — those names are that scope's own. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Parser } from "acorn";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const FUNCTION = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const SKIP_KEYS = new Set(["type", "start", "end", "loc", "range", "raw"]);

/* Every name a binding pattern binds: an identifier, or one inside a
   destructuring or a rest. */
function patternNames(pat, out = []) {
  if (!pat || typeof pat.type !== "string") return out;
  if (pat.type === "Identifier") out.push(pat.name);
  else if (pat.type === "ArrayPattern") for (const e of pat.elements) patternNames(e, out);
  else if (pat.type === "ObjectPattern") for (const pr of pat.properties) patternNames(pr.type === "RestElement" ? pr : pr.value, out);
  else if (pat.type === "RestElement") patternNames(pat.argument, out);
  else if (pat.type === "AssignmentPattern") patternNames(pat.left, out);
  return out;
}
const patternBinds = (pat, name) => patternNames(pat).includes(name);

/* Is `name` read, in value position, under `node`? */
function referencesName(node, name, parent = null, key = null) {
  if (!node || typeof node.type !== "string") return false;
  if (FUNCTION.has(node.type)) return false;
  if (node.type === "Identifier") {
    if (node.name !== name) return false;
    if (parent?.type === "MemberExpression" && key === "property" && !parent.computed) return false;
    if (parent?.type === "Property" && key === "key" && !parent.computed) return false;
    if (parent?.type === "VariableDeclarator" && key === "id") return false;
    if (parent?.type === "LabeledStatement" && key === "label") return false;
    if (parent?.type === "BreakStatement" || parent?.type === "ContinueStatement") return false;
    return true;
  }
  if (node.type === "BlockStatement" && parent) {
    const own = node.body.some((s) => s.type === "VariableDeclaration" && s.declarations.some((d) => patternBinds(d.id, name)));
    if (own) return false;
  }
  const loopHead = node.type === "ForStatement" ? node.init : (node.type === "ForOfStatement" || node.type === "ForInStatement") ? node.left : null;
  if (loopHead && parent && loopHead.type === "VariableDeclaration" && loopHead.declarations.some((d) => patternBinds(d.id, name))) return false;
  if (node.type === "CatchClause" && parent && patternBinds(node.param, name)) return false;
  for (const [k, v] of Object.entries(node)) {
    if (SKIP_KEYS.has(k)) continue;
    if (Array.isArray(v)) { for (const c of v) if (referencesName(c, name, node, k)) return true; }
    else if (v && typeof v.type === "string" && referencesName(v, name, node, k)) return true;
  }
  return false;
}

function checkBlock(block, file, hits) {
  const stmts = block.body;
  const declared = new Map();
  stmts.forEach((s, i) => {
    if (s.type === "VariableDeclaration" && (s.kind === "const" || s.kind === "let"))
      for (const d of s.declarations) for (const name of patternNames(d.id)) declared.set(name, i);
  });
  for (const [name, j] of declared)
    for (let i = 0; i < j; i++)
      if (referencesName(stmts[i], name))
        hits.push(`${file}: '${name}' is read in statement ${i + 1} of a block that declares it with const/let in statement ${j + 1} — the read throws a ReferenceError before the statement runs`);
}

function visit(node, file, hits) {
  if (!node || typeof node.type !== "string") return;
  if (node.type === "BlockStatement" || node.type === "Program") checkBlock(node, file, hits);
  for (const [k, v] of Object.entries(node)) {
    if (SKIP_KEYS.has(k)) continue;
    if (Array.isArray(v)) for (const c of v) visit(c, file, hits);
    else if (v && typeof v.type === "string") visit(v, file, hits);
  }
}

test("Q-3088: no name is read in a block before its own const/let declaration in that block", () => {
  const hits = [];
  for (const dir of ["src/client", "src/shared"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).sort()) {
      if (!/\.(js|mjs)$/.test(f)) continue;
      const text = fs.readFileSync(path.join(ROOT, dir, f), "utf8");
      let ast;
      try { ast = Parser.parse(text, { ecmaVersion: "latest", sourceType: "module" }); }
      catch (e) { hits.push(`${dir}/${f}: does not parse: ${e.message}`); continue; }
      visit(ast, `${dir}/${f}`, hits);
    }
  }
  assert.deepEqual(hits, [],
    "a read of a name before its const/let declaration in the same block throws at run time; rename the later declaration (or the earlier read's name) so the two no longer collide");
});
