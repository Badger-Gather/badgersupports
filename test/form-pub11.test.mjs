/* PUB-11 regression: a state watch that has started but not yet answered must
   still gate Send. Arming (first keystroke, or the visibility-return arm on a
   draft-restored form) sets watchStarted before its first checkState() settles;
   Send previously awaited a check only when the watch had never armed, so a
   send inside that first flight left on unchecked state. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../ops/build.mjs";

const src = fs.readFileSync(path.join(ROOT, "src/client/form.js"), "utf8");

test("the watch's first check is held as a promise Send can await (PUB-11)", () => {
  assert.match(src, /let watchFirstCheck = null;/, "the first check has a held handle");
  const at = src.indexOf("const startStateWatch = ");
  assert.ok(at >= 0, "startStateWatch is present");
  const seg = src.slice(at, at + 700);
  assert.match(seg, /watchFirstCheck = checkState\(\);/, "arming captures the first check itself");
  assert.match(seg, /initialAnswer: watchFirstCheck/, "the idle rhythm still receives that same first answer — the safeguard is unchanged, only awaited");
  assert.ok(seg.indexOf("watchFirstCheck = checkState();") < seg.indexOf("createIdlePoll({"), "the capture happens at arm time, before the rhythm runs");
});

test("Send cannot pass until an armed watch's first check has settled (PUB-11)", () => {
  const at = src.indexOf('form.addEventListener("submit"');
  assert.ok(at >= 0, "the submit handler is present");
  const seg = src.slice(at, src.indexOf("const submitted", at));
  assert.match(seg, /if \(!watchStarted\) \{ await checkState\(\); if \(closed\) \{ sending = false; unlock\(\); return; \} \}/, "the never-armed pre-Send check stands, and a close it delivers still stops the send, releasing the claim taken before the await");
  assert.match(seg, /else if \(watchFirstCheck\) \{ await watchFirstCheck; if \(closed\) \{ sending = false; unlock\(\); return; \} \}/, "a started-but-unanswered check is awaited, and a close it delivers still stops the send, releasing the claim taken before the await");
  assert.ok(seg.indexOf("sending = true;") > -1 && seg.indexOf("sending = true;") < seg.indexOf("await checkState()"), "the send is claimed before the state check is awaited, so no second press can enter during the wait");
  assert.ok(seg.indexOf("await watchFirstCheck") < seg.length, "the await sits inside the pre-send segment, before the answers are snapshotted");
});
