/* Stylesheet brace balance: every stylesheet in src/styles must close every block it opens.
 *
 * A closing brace lost from blocks.css put every rule after it inside a desktop-only
 * @media block it was never meant to join. The build joins the stylesheets into one
 * bundle in a fixed order (ops/build.mjs), so all of forms.css and motion.css answered
 * only at desktop widths: on phones the forms fell back to the browser's own spacing,
 * stepped forms showed every step at once, and the "Leave this empty" trap field stood
 * visible. The fault shipped twice — repaired by hand once (commit 9f70e7c, "restore
 * five closing braces") and found again by the spacing audit of 3 December 2026.
 *
 * The minifier is no guard: it closes a lost brace silently at the end of the bundle,
 * so the built stylesheet balances while the fault is live in it. The balance is
 * therefore read here, in each source stylesheet, where a lost brace can still be
 * seen and the file named. Braces inside comments and strings are not blocks and
 * are not counted.
 */

import fs from "node:fs";
import path from "node:path";

/* One pass over a stylesheet's text, outside comments and strings: the net brace
 * balance, and the lowest the depth ever stands. Zero and zero is a sound file; a
 * negative low means a closing brace closed a block that was not open. */
export function braceScan(text) {
  let depth = 0;
  let lowest = 0;
  let state = "code"; // code | comment | string
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1] || "";
    if (state === "comment") {
      if (c === "*" && n === "/") { state = "code"; i++; }
    } else if (state === "string") {
      if (c === "\\") i++;
      else if (c === quote) state = "code";
    } else if (c === "/" && n === "*") { state = "comment"; i++; }
    else if (c === '"' || c === "'") { state = "string"; quote = c; }
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth < lowest) lowest = depth; }
  }
  return { balance: depth, lowest };
}

/* The net brace balance of a stylesheet's text: "{" minus "}", read outside comments
 * and strings. Zero is balanced; anything else names a lost or stray brace. */
export function braceBalance(text) {
  return braceScan(text).balance;
}

/* Every stylesheet under a folder, as paths. */
function cssFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...cssFiles(p));
    else if (e.name.endsWith(".css")) out.push(p);
  }
  return out.sort();
}

/* Problems, as sentences; an empty list is a pass. */
export function cssBalanceProblems(root) {
  const problems = [];
  const dir = path.join(root, "src", "styles");
  for (const f of cssFiles(dir)) {
    const { balance, lowest } = braceScan(fs.readFileSync(f, "utf8"));
    const rel = path.relative(root, f);
    if (lowest < 0) problems.push(`${rel}: a closing brace closes a block that is not open — every rule after it is read outside the block it belongs in`);
    else if (balance > 0) problems.push(`${rel}: ${balance} opening brace${balance === 1 ? "" : "s"} never closed — every rule after it is read as inside that block`);
    else if (balance < 0) problems.push(`${rel}: ${-balance} more closing braces than opening ones`);
  }
  return problems;
}
