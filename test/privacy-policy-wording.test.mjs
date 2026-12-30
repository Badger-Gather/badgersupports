import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = JSON.parse(readFileSync(new URL("../content/pages/privacy-policy.json", import.meta.url), "utf8"));
const fallback = page.blocks.find((b) => b.type === "legal").fallback;

test("privacy policy carries no stale email-list condition (Q-3232)", () => {
  assert.ok(!fallback.includes("(once it opens)"));
  assert.ok(fallback.includes("The email list is a Google Group. Sending the email-list form only tells us you asked. It does not add you to the list, and the site sends you no email."));
});

test("privacy policy discloses on-device form drafts (Q-3232)", () => {
  assert.ok(fallback.includes("long forms keep a draft of your text answers in your browser's local storage, on your own device, so you do not lose them if the page reloads"));
});

test("privacy policy discloses the mood check-in's session storage", () => {
  assert.ok(fallback.includes("with two exceptions: long forms keep a draft"));
  assert.ok(fallback.includes("the mood check-in keeps a one-time code and the mood you tapped in session storage, so a tap whose answer was lost in transit is not counted twice. Session storage is cleared when you close the tab."));
});

test("privacy policy says Connect receives the file itself, not only its name and fingerprint", () => {
  assert.ok(fallback.includes("the form's questions, your answers, and any file you sent with the form"));
  assert.ok(fallback.includes("The file itself is passed to Connect with your answers"));
  assert.ok(!fallback.includes("not the file itself"));
});

test("privacy policy states the file retention periods the code keeps", () => {
  assert.ok(fallback.includes("the file is deleted once it is seven days old, the next time anyone uploads a file"));
  assert.ok(!fallback.includes("deleted once it is a day old"));
  assert.ok(fallback.includes("30 days after that, the file's contents are deleted from this site's database"));
  assert.ok(fallback.includes("A file sent with a form: its contents are deleted from this site's database 30 days after Connect confirms it received the file"));
  assert.ok(!fallback.includes("A file sent with a form: kept indefinitely."));
});
