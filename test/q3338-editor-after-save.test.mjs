import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
test("Q-3338: a completed save does not replace another event's active editor", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/client/staff.js"), "utf8");
  const send = src.slice(src.indexOf("started = read();"), src.indexOf("form.addEventListener(\"submit\"", src.indexOf("started = read();")));
  assert.match(send, /const editorAtSend = open;/, "send captures the editor open at send time");
  assert.match(send, /if \(open !== editorAtSend\) return;/, "after load, a different open editor is left alone");
  assert.ok(send.indexOf("if (open !== editorAtSend) return;") < send.indexOf("if (fresh) { open = eventForm(fresh); draw(); }"), "guard precedes the save-completion reopening (the earlier eventForm call is the conflict box's deliberate use-the-newer-version choice, not the save path)");
});
