/* Q-3320: the phone pattern required a separator after the area code and
 * before the last four digits, so a bare 10-digit number was never matched —
 * even though OK_PHONE carries the separator-less form of the allowed number.
 * All numbers here are invented fixtures, assembled from parts so this file's
 * own text carries no scannable copy of them. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { scanPersonalData } from "../ops/personal-data.mjs";

const BARE_PLANTED = ["608", "555", "0142"].join("");
const SEPARATED_PLANTED = ["608", "555", "0142"].join("-");
const BARE_ALLOWED = ["608", "265", "5600"].join("");
const SEPARATED_ALLOWED = ["608", "265", "5600"].join("-");

test("Q-3320: a separator-less 10-digit number is detected", () => {
  const problems = scanPersonalData("x.txt", `call ${BARE_PLANTED} today`);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^x\.txt:1: phone$/);
  assert.ok(!problems[0].includes(BARE_PLANTED), "the finding names file and line, never the value");
});

test("Q-3320: the separated form is still detected", () => {
  assert.equal(scanPersonalData("x.txt", `call ${SEPARATED_PLANTED} today`).length, 1);
});

test("Q-3320: the allowlisted number passes in both forms", () => {
  assert.deepEqual(scanPersonalData("x.txt", `call ${BARE_ALLOWED} today`), []);
  assert.deepEqual(scanPersonalData("x.txt", `call ${SEPARATED_ALLOWED} today`), []);
});

test("Q-3320: shorter and longer digit runs are not phone findings", () => {
  assert.deepEqual(scanPersonalData("x.txt", `ticket ${["608", "555", "014"].join("")} closed`), [], "nine digits is not a phone number");
  assert.deepEqual(scanPersonalData("x.txt", `order ${["608", "555", "0142", "998877"].join("")} shipped`), [], "a longer digit run does not match in part");
  assert.deepEqual(scanPersonalData("x.txt", `at ${["179", "440", "5600"].join("")} unix`), [], "a 1-leading timestamp-shaped string is not NANP-shaped");
});
