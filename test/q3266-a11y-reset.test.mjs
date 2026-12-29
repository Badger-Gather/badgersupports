/* Q-3266: the Accessibility panel's Reset must verify the stored choices were
   removed. The module is run in a vm against a stub panel and a stub store:
   one store whose removeItem silently keeps the record (the read-back still
   returns it), and one that removes normally. On the failing store the status
   must carry the could-not-be-removed line, never the reset line. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(ROOT, "src/client/accessibility.js"), "utf8")
  .replace(/^import .*$/m, "")
  .replace("export function applyA11y", "function applyA11y");

function runPanel(store) {
  const status = { textContent: "" };
  const reset = { handler: null, addEventListener: (_e, fn) => { reset.handler = fn; } };
  const panel = {
    open: false,
    showModal() {},
    close() {},
    addEventListener() {},
    querySelector: (sel) => (sel === "[data-a11y-status]" ? status : sel === "[data-a11y-reset]" ? reset : null),
    querySelectorAll: () => [],
  };
  const opener = { addEventListener() {}, focus() {} };
  const rootEl = {
    classList: { add() {}, remove() {}, toggle() {} },
    dataset: {},
    removeAttribute() {},
    setAttribute() {},
    offsetWidth: 0,
  };
  const sandbox = {
    localStorage: store,
    document: {
      documentElement: rootEl,
      querySelector: (sel) => (sel === "[data-a11y-panel]" ? panel : null),
      querySelectorAll: (sel) => (sel === "[data-a11y-open]" ? [opener] : []),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn) => fn(),
    window: { addEventListener() {} },
    t: (key) => key,
    console,
  };
  vm.runInNewContext(source, sandbox, { filename: "accessibility.js" });
  assert.ok(reset.handler, "the Reset handler is installed");
  reset.handler();
  return status.textContent;
}

const stored = JSON.stringify({ text: 125, theme: "dark", contrast: true, motion: "system", spacing: false, underline: false, focus: false });

test("Q-3266: a store that silently keeps the record gets the could-not-be-removed line", () => {
  let value = stored;
  const store = {
    getItem: () => value,
    setItem: (_k, v) => { value = v; },
    removeItem: () => { /* silently refuses: the record stays */ },
  };
  assert.equal(runPanel(store), "a11y.statusResetFailed");
});

test("Q-3266: a store that removes the record gets the reset line", () => {
  let value = stored;
  const store = {
    getItem: () => value,
    setItem: (_k, v) => { value = v; },
    removeItem: () => { value = null; },
  };
  assert.equal(runPanel(store), "a11y.statusReset");
});

test("Q-3266: the failure line is a real copy key, shipped to accessibility.js", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));
  assert.ok(registry.text["a11y.statusResetFailed"]?.text, "content/text.json carries a11y.statusResetFailed");
  const shared = fs.readFileSync(path.join(ROOT, "src/shared/text.mjs"), "utf8");
  assert.match(shared, /"accessibility\.js": \[[^\]]*"a11y\.statusResetFailed"/, "the key is in accessibility.js's client text table");
});
