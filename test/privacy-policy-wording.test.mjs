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
  assert.ok(fallback.includes("with one exception: long forms keep a draft of your text answers in your browser's local storage, on your own device, so you do not lose them if the page reloads."));
});
