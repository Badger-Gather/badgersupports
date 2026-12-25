import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { copyText } from "../src/client/email.js";
const src = fs.readFileSync(new URL("../src/client/email.js", import.meta.url), "utf8");
test("Q-3315: place() re-runs hoverSync after changing geometry", () => {
  const place = src.slice(src.indexOf("function place("));
  assert.match(place.slice(0, place.indexOf("\n}")), /hoverSync\(\)/);
});
test("Q-3315: legacy copy textarea is appended inside an open modal dialog", async () => {
  let hostUsed = null;
  const dialog = { append: (n) => { hostUsed = "dialog"; } };
  const doc = {
    body: { append: () => { hostUsed = "body"; } },
    querySelector: (s) => (s === "dialog[open]" ? dialog : null),
    createElement: () => ({ value: "", style: {}, setAttribute() {}, select() {}, remove() {} }),
    execCommand: () => true,
  };
  assert.equal(await copyText("a@example.org", { clipboard: undefined, doc }), true);
  assert.equal(hostUsed, "dialog");
});
