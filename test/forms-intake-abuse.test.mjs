/* Q-1500 — forms/intake abuse bounds (Deep Scan DS-03, DS-08, DS-12).
 *
 * DS-03: the records-start email precheck ran a backtracking pattern on an unbounded
 * address before the rate limiter. The check is now a length bound (254, the form
 * rules' own email maximum) plus linear index checks: an over-long address gets the
 * door's usual answer and never reaches the limiter.
 * DS-08: validateAnswers cleaned every answer before any size bound, and the long-text
 * cleanup's multiline pattern rescanned a trailing whitespace run from every position
 * in it (a 32,000-space run with no line-end match took ~2.7 s, a 128,000-space run
 * ~44 s). Cleanup is now a single pass, and a raw answer over RAW_ANSWER_MAX is
 * refused "too-long" from a bounded slice instead of being cleaned in full.
 * DS-12: a chosen _key shaped exactly like a server-derived key (d- + 40 hex) occupied
 * the derived namespace, so a later submission whose derived key the chosen key
 * predicted was discarded as a duplicate of a different submission. Chosen keys in
 * the derived shape are no longer honoured; the submission is derived its own key. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { validateAnswers, readRaw, canonicalJSON, RAW_ANSWER_MAX } from "../src/shared/forms.mjs";
import { chicagoDate } from "../src/render/context.mjs";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { one } from "../netlify/lib/db.mjs";
import { serverContent } from "../netlify/lib/content.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

const longDef = {
  schema: "bss.form/1", key: "abuse-long", version: 1, title: "Long", state: "open",
  sections: [{ id: "s", questions: [{ id: "notes", type: "long", label: "Notes" }] }],
};

test("DS-08: long-text cleanup removes trailing spaces and tabs per line, exactly as before", () => {
  const r = validateAnswers(longDef, readRaw(longDef, { notes: "first line   \nsecond\t\t\n\n  keep leading  \nlast" }));
  assert.equal(r.ok, true);
  assert.equal(r.answers.notes, "first line\nsecond\n\n  keep leading\nlast");
});

test("DS-08: a long whitespace run with no line-end match is refused too-long, fast", () => {
  const started = Date.now();
  const r = validateAnswers(longDef, readRaw(longDef, { notes: `${" ".repeat(60000)}x` }));
  const elapsed = Date.now() - started;
  assert.equal(r.errors.notes, "too-long");
  assert.ok(elapsed < 3000, `cleanup took ${elapsed} ms (the old pattern needed ~9 s at this size)`);
});

test("DS-08: a raw answer over the bound is too-long; one at the bound is cleaned normally", () => {
  const over = validateAnswers(longDef, readRaw(longDef, { notes: "x".repeat(RAW_ANSWER_MAX + 1) }));
  assert.equal(over.errors.notes, "too-long");
  const atBound = validateAnswers(longDef, readRaw(longDef, { notes: `${"y".repeat(3990)}${" ".repeat(RAW_ANSWER_MAX - 3990)}` }));
  assert.equal(atBound.ok, true);
  assert.equal(atBound.answers.notes, "y".repeat(3990));
});

test("DS-08: an oversize answer to a hidden question is dropped, not an error", () => {
  const def = {
    schema: "bss.form/1", key: "abuse-branch", version: 1, title: "Branch", state: "open",
    sections: [{ id: "s", questions: [
      { id: "branch", type: "choice", label: "Branch", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
      { id: "notes", type: "long", label: "Notes", showIf: { question: "branch", equals: "a" } },
    ] }],
  };
  const r = validateAnswers(def, readRaw(def, { branch: "b", notes: "x".repeat(RAW_ANSWER_MAX + 5000) }));
  assert.equal(r.ok, true);
  assert.equal(r.answers.notes, undefined);
});

test("DS-03: an over-long address gets the usual answer and never reaches the rate limiter", async () => {
  await freshServer();
  const longValidShape = `${"a".repeat(300)}@example.org`;
  const res = await handle(post("/api/rights/start", { email: longValidShape }), ip(21));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const dottedInvalid = `a@${"ab.".repeat(4000)}@x`;
  const res2 = await handle(post("/api/rights/start", { email: dottedInvalid }), ip(22));
  assert.equal(res2.status, 200);
  assert.equal((await one("SELECT count(*)::int AS n FROM rate_limits")).n, 0, "no limiter write behind an out-of-bounds address");
});

test("DS-03: an ordinary address still reaches the rate limiter exactly as before", async () => {
  await freshServer();
  const res = await handle(post("/api/rights/start", { email: "avery@example.org" }), ip(23));
  assert.equal(res.status, 200);
  assert.equal((await one("SELECT count(*)::int AS n FROM rate_limits")).n, 1);
});

test("DS-12: a chosen key in the derived shape cannot discard a later derived submission", async () => {
  await freshServer();
  const def = serverContent().forms["workshop-request"];
  const victimAnswers = workshopAnswers();
  const check = validateAnswers(def, readRaw(def, victimAnswers));
  assert.equal(check.ok, true);
  const derived = `d-${sha256(`${def.key}|${def.version}|${canonicalJSON(check.answers)}||${chicagoDate(new Date())}`).slice(0, 40)}`;
  assert.match(derived, /^d-[0-9a-f]{40}$/);
  const attacker = await (await handle(post("/api/forms/workshop-request/submit",
    workshopAnswers({ _key: derived, group_notes: "A different submission entirely." })), ip(31))).json();
  assert.ok(attacker.ref, "the attacker's own submission is filed");
  const victim = await (await handle(post("/api/forms/workshop-request/submit", victimAnswers), ip(32))).json();
  assert.ok(victim.ref, "the victim's submission is filed");
  assert.notEqual(victim.ref, attacker.ref, "the victim is not told they already sent the attacker's submission");
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 2, "both submissions are stored");
});

test("DS-12: an ordinary chosen key still makes a resend the same submission", async () => {
  await freshServer();
  const a = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-q1500-aaaa" })), ip(33))).json();
  const b = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-q1500-aaaa" })), ip(33))).json();
  assert.equal(a.ref, b.ref);
  assert.equal((await one("SELECT count(*)::int AS n FROM submissions")).n, 1);
});
