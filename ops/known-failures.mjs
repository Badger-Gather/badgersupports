#!/usr/bin/env node
/* The known-failures gate (Nicholas's ruling, 28 November 2026: CI adopted WITH a
 * known-failures list).
 *
 *   node ops/known-failures.mjs <check-log> [--list=<path>] [--check-exit=<n>]
 *
 * It reads a check run's log and the named, dated list at .github/known-failures.json,
 * and reports which of the run's failures the list already names and which are new.
 *
 * Amended the same evening (28 November 2026, 23:50 CST): Nicholas ruled the gate
 * REPORTS and never blocks — "I don't want anything new stopping the publish either,
 * just report so it can be fixed." This script therefore always exits 0; its output
 * is the report.
 *
 *   - A failure the list names is reported as KNOWN.
 *   - A failure the list does not name is reported as a NEW FAILURE, named as new so
 *     it can be fixed — it does not stop the landing or fail the job.
 *   - A listed failure that no longer appears is flagged STALE — it starts passing, so
 *     the entry is ready to be removed from the list. Removing one is a list edit in
 *     its own commit, never a side effect of a run.
 *   - A run that failed (its --check-exit is not 0) but named no failure at all is
 *     reported as a new failure: a run that produced no verdict did not pass.
 *
 * What counts as a failure in the log, per estate runner:
 *   - a step line:  " FAIL <label> — <n> passed, <m> failed" (Connect ops/check.mjs),
 *     including its CRASHED and DID NOT RUN forms, and a gate line "FAIL  <name>"
 *     at column 0 (Public ops/check.mjs);
 *   - a named failure under a step: a " FAIL …" line (Connect suites), an indented
 *     problem line under a Public gate line, an "ERROR [area] …" line (SPILL
 *     ops/check.mjs), a "✖ name" or "not ok N - name" line (node --test), and the
 *     SPILL runner's own verdicts ("FAILED TWICE <file>", a lane's "— FAILED: <files>").
 * A step whose named failures are all known is itself known. An entry marked
 * "coversStep": true names a whole step (its label and tally); the failures under
 * that step are covered by it, and only while the tally still matches — a step that
 * fails MORE than the list records stops matching and its failures are read again.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { finish } from "./finish.mjs";

const args = process.argv.slice(2);
const logPath = args.find((a) => !a.startsWith("--"));
const opt = (name, dflt) => {
  const a = args.find((s) => s.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const listPath = opt("list", path.join(ROOT, ".github", "known-failures.json"));
const checkExit = opt("check-exit", null);

if (!logPath) {
  console.error("usage: node ops/known-failures.mjs <check-log> [--list=<known-failures.json>] [--check-exit=<n>]");
  finish(2);
  await new Promise(() => {}); /* finish() exits once the streams drain; park here so no report is attempted first */
}

const list = JSON.parse(fs.readFileSync(listPath, "utf8"));
const entries = (list.entries || []).map((e) => ({ ...e, re: new RegExp(e.pattern) }));
const raw = fs.readFileSync(logPath, "utf8").replace(/\x1b\[[0-9;]*m/g, "");
const lines = raw.split("\n");

/* ---- extract the failures the log names ---- */
const events = []; // { text, step, block: [events], parent }
let currentStep = null;
const detail = (text) => {
  const ev = { text, step: false, parent: currentStep };
  events.push(ev);
  if (currentStep) currentStep.block.push(ev);
};
/* The test runner reports each file's failing tests as a block under the
 * file's own verdict line, and a quarantined file's failures are reported,
 * not gating (test/quarantine.json). The block state is tracked here the
 * same way the triage parser tracks it: a named failure inside a
 * quarantined file's block is that file's known, non-gating failure, never
 * a new failure for the gate. */
let fileBlock = null; // "gating" | "quarantine" | null
for (const line of lines) {
  const t = line.trim();
  let m;
  if (/^QUARANTINE (?:FAIL|TIMED OUT) test\/\S+ —/.test(t)) { fileBlock = "quarantine"; continue; }
  if (/^(?:FAIL|TIMED OUT) test\/\S+ —/.test(t)) fileBlock = "gating";
  if (/^(?:QUARANTINE )?PASS test\/\S+ —/.test(t)) fileBlock = null;
  // Connect step line (one leading space, label, tally / CRASHED / DID NOT RUN).
  // Exactly one space after FAIL: Public's gate lines carry two, and are read below.
  if ((m = /^FAIL ([^ ].*?)\s+—\s+(.*(?:passed, \d+ failed|CRASHED|DID NOT RUN).*)$/.exec(t))) {
    const ev = { text: t, step: true, block: [], parent: null };
    events.push(ev);
    currentStep = ev;
    fileBlock = null; /* a step line ends any file block above it */
    continue;
  }
  // Public gate line (column 0, two spaces): "FAIL  tests — 646 passed, 4 failed".
  // The tally is part of the step's text (Q-1460, T13-28): a coversStep entry
  // matches a step by its label AND tally, so the tally must survive into the
  // event text — a label-only pattern must not be able to cover any count.
  if ((m = /^FAIL\s{2}(.+?)\s+—\s+(\d+ passed, \d+ failed.*)$/.exec(line)) ||
      (m = /^FAIL\s{2}(.+?)(?:\s+—\s+.*)?$/.exec(line))) {
    const ev = { text: m[2] ? `FAIL ${m[1]} — ${m[2]}` : `FAIL ${m[1]}`, step: true, block: [], parent: null, publicGate: true };
    events.push(ev);
    currentStep = ev;
    fileBlock = null; /* a step line ends any file block above it */
    continue;
  }
  // SPILL ops/check.mjs finding.
  if ((m = /^ERROR\s+(\[.+)$/.exec(t))) { detail(`ERROR ${m[1]}`); continue; }
  // SPILL test runner verdicts.
  if ((m = /^FAILED TWICE\s+(\S+)/.exec(t))) { detail(`FAILED ${m[1]}`); continue; }
  if ((m = /^(?:\w+ lane|full gate):.*;?\s*FAILED: (.+)$/.exec(t))) {
    for (const f of m[1].split(/,\s*/)) detail(`FAILED ${f}`);
    continue;
  }
  // A named failure (Connect suites print " FAIL <name>"; node --test prints ✖ / not ok).
  if ((m = /^FAIL\s+(.+)$/.exec(t))) { detail(m[1]); continue; }
  if ((m = /^✖\s+(.+?)(?:\s+\(\d+(?:\.\d+)?\s*(?:ms|s)\))?$/.exec(t))) {
    if (m[1] === "failing tests:") continue; /* the runner's section heading, not a failure */
    if (fileBlock === "quarantine") continue; /* a quarantined file's failure: reported by the runner, never gating */
    detail(m[1]); continue;
  }
  if ((m = /^not ok \d+\s+-\s+(.+)$/.exec(t))) { detail(m[1]); continue; }
  // Public prints a failing gate's problems as indented lines under the gate line.
  // The "…and N more" line is check.mjs's truncation marker for the problems it
  // did not print: it stands for failures counted nowhere else, so it is kept as
  // an entry of its own — no list entry names it, so it reads as unclassified and
  // the gate cannot read as fully known while problems were omitted.
  if (currentStep && currentStep.publicGate && /^\s{4,}\S/.test(line)) {
    detail(t);
    continue;
  }
  if (t && !/^\s{2,}/.test(line)) { currentStep = null; fileBlock = null; }
}

/* A runner can name one failure twice (SPILL prints FAILED TWICE and then lists the
 * file again in its lane summary). One failure, one event: later duplicates go —
 * but only duplicates under the SAME parent step (Q-1460, T13-27): the same text
 * named under a different parent step is a separate event, and parentless events
 * collapse only with parentless ones. */
for (let i = events.length - 1; i >= 0; i--) {
  if (events.slice(0, i).some((e) => e.text === events[i].text && e.parent === events[i].parent)) {
    if (events[i].parent) events[i].parent.block = events[i].parent.block.filter((d) => d !== events[i]);
    events.splice(i, 1);
  }
}

/* ---- compare against the list ---- */
const matched = new Map(); // entry id -> count
const note = (ev, entry) => {
  ev.knownBy = entry.id;
  matched.set(entry.id, (matched.get(entry.id) || 0) + 1);
};
for (const ev of events) {
  const hit = entries.find((e) => e.re.test(ev.text));
  if (hit) note(ev, hit);
}
// A coversStep entry covers the named failures under its step. The truncation
// marker is never covered: it stands for problems nobody has seen, so no list
// entry can have named them.
for (const ev of events) {
  if (ev.step || ev.knownBy || !ev.parent || !ev.parent.knownBy) continue;
  if (/^…/.test(ev.text)) continue;
  const entry = entries.find((e) => e.id === ev.parent.knownBy);
  if (entry && entry.coversStep) ev.knownBy = entry.id;
}
// A step is known when it matched an entry, or when every failure under it is known.
for (const ev of events) {
  if (!ev.step || ev.knownBy) continue;
  if (ev.block.length && ev.block.every((d) => d.knownBy)) ev.knownBy = "(its named failures)";
}
const unknown = events.filter((ev) => !ev.knownBy);
const stale = entries.filter((e) => !matched.has(e.id));

for (const ev of events) if (ev.knownBy && ev.knownBy !== "(its named failures)")
  console.log(`KNOWN [${ev.knownBy}] ${ev.text}`);
for (const ev of unknown) console.log(`NEW FAILURE: ${ev.text}`);
for (const e of stale)
  console.log(`STALE [${e.id}] — no longer failing; remove this entry from ${path.relative(ROOT, listPath)}`);

let newCount = unknown.length;
if (checkExit !== null && Number(checkExit) !== 0 && events.length === 0) {
  console.log(`NEW FAILURE: the check run exited ${checkExit} but named no failure — a run with no verdict did not pass.`);
  newCount++;
}
console.log(`known-failures report: ${events.length} failure(s) named, ${newCount} new, ${stale.length} stale entr${stale.length === 1 ? "y" : "ies"} — reported only; this report never fails the job`);
/* End through finish() (Q-1460, DS-30): the report is long and its summary line
 * is the verdict other gates read; a bare process.exit() can drop whatever a
 * pipe has not yet taken, the summary included. */
finish(0);
