/* Q-3271: staff forms stay editable during a save and the redraw on success can
   discard what was typed. The shared send helpers now lock their form inert
   for the flight (the public form's Q-3264 mechanism) and restore it when the
   request settles. The lock helper is exercised directly against a fake
   element; the send helpers are pinned by source shape, in the style of
   test/q3288-notes-conflict.test.mjs, because staff.js runs against the
   staff page's DOM at import. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const staff = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");
const occurrences = (s, needle) => s.split(needle).length - 1;

test("Q-3271: lockFlight makes a container inert and busy, and its undo restores both", () => {
  const fn = staff.match(/function lockFlight\(container\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(fn, "the lockFlight helper stands in staff.js");
  const lockFlight = vm.runInNewContext(`${fn}; lockFlight`, {});
  const el = {
    inert: false,
    attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, v); },
    removeAttribute(k) { this.attrs.delete(k); },
  };
  const unlock = lockFlight(el);
  assert.equal(el.inert, true, "the container is inert during the flight");
  assert.equal(el.attrs.get("aria-busy"), "true", "the container is marked busy during the flight");
  unlock();
  assert.equal(el.inert, false, "the container is editable again after the flight");
  assert.equal(el.attrs.has("aria-busy"), false, "the busy mark is removed after the flight");
  assert.doesNotThrow(() => lockFlight(null)(), "a missing container locks and restores as a no-op");
});

test("Q-3271: every form-bearing staff send locks its form and restores it when the request settles", () => {
  assert.equal(occurrences(staff, "const unlock = lockFlight("), 8, "eight send sites take the lock");
  for (const site of ["lockFlight(form)", "lockFlight(box)", "lockFlight(section)", "lockFlight(settingsForm)", "lockFlight(moodForm)"]) {
    assert.ok(staff.includes(site), `a send locks its ${site}`);
  }
  /* The restore rides with the busy undo, which every one of these sends calls
     as its request settles — before any success redraw or failure handling. */
  assert.equal(occurrences(staff, "undo(); unlock();"), 7, "seven sends restore with their busy undo");
  assert.equal(occurrences(staff, "done(); unlock();"), 1, "the form-settings send restores with its busy done");
  assert.ok(!/lockFlight\([^)]*\)(?!;)/.test(staff.replace("function lockFlight(container)", "")), "no stray lock call shape");
});

test("Q-3271: the double-press guard and the conflict flows are untouched", () => {
  assert.match(staff, /const isBusy = \(button\) => button\.getAttribute\("aria-busy"\) === "true";/, "isBusy stands as it was");
  assert.ok(occurrences(staff, 'r.status === 409') >= 3, "the 409 conflict flows stand");
});
