/* One command for "does this work": every gate and every suite, ending in a verdict line.
 *
 *   node ops/check.mjs              # source gates, build, tests, and the accessibility gate in Chromium (no network)
 *   node ops/check.mjs --browser    # …and the other browser suites: screenshots, menus, forms and uploads
 *   node ops/check.mjs --version-history # include the local history review for a release candidate
 *   node ops/check.mjs --no-media   # away from the laptop: placeholders for the photos. Not a publish's gate
 *   node ops/check.mjs --fast       # the quick check: the source gates and the build, no suites.
 *   node ops/check.mjs --set-changes=<branch-or-card,...> | --set-size=<n>
 *                                   # a publish/set run: print the set size and the 1-3 rule at
 *                                   # the start (report only - never changes a verdict or an exit
 *                                   # code). SET_CHANGES / SET_SIZE in the environment do the same.
 *   node ops/check.mjs --set-report # print that set-size line and nothing else, and exit 0.
 *                                   # A small build's run (docs/VERIFICATION-RHYTHM.md): the full set
 *                                   # runs on the assembled set before a publish, and nightly.
 *
 * Nothing here deploys, pushes or contacts anyone. The verdict says whether the work is ready to
 * show; publishing is the owner's decision (WORK.md, owner actions).
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import net from "node:net";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { deliveredProblems, build } from "./build.mjs";
import { editableReport } from "./editable.mjs";
import { SUITES, runSuite, judgeSuite } from "./suites.mjs";
import { finish } from "./finish.mjs";
import { createGateRun, missingVerdicts } from "./gate-env.mjs";
import { listTestFiles } from "./test-files.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

/* SET SIZE, REPORT ONLY (7 December 2026 - docs/VERIFICATION-RHYTHM.md). A set carries 1-3
   changes (one change = one board card / one branch); at 4 or more the set is split before it
   is assembled. When a run is given its set context it prints the count and the rule here, at
   the start. The count never changes a verdict or an exit code: the gates report, they never
   block (Nicholas, 28 November 2026). */
const setFlagValue = (name) => {
  const a = process.argv.slice(2).find((s) => s.startsWith(`--${name}=`));
  return a == null ? null : a.slice(name.length + 3);
};
const SET_LIST = (setFlagValue("set-changes") || process.env.SET_CHANGES || "")
  .split(",").map((s) => s.trim()).filter(Boolean);
const SET_SIZE_RAW = setFlagValue("set-size") ?? process.env.SET_SIZE;
const SET_N = SET_LIST.length || (SET_SIZE_RAW != null && Number.isFinite(Number(SET_SIZE_RAW)) ? Number(SET_SIZE_RAW) : 0);
if (SET_N > 0) {
  console.log(`SET SIZE (report only): ${SET_N} change(s) in this set - ${SET_N <= 3 ? "within the 1-3 rule" : "OVER the 1-3 rule: split the set before publishing (report only; this run is not stopped)"}. A set carries 1-3 changes (one change = one board card / one branch); the full check set runs on the assembled result before any publish, and that combined run is the run that counts.`);
  if (SET_LIST.length) console.log(`  changes: ${SET_LIST.join(", ")}`);
}
if (process.argv.includes("--set-report")) {
  if (!SET_N) console.log("SET SIZE (report only): no set context given - pass --set-changes=<a,b,c> or --set-size=<n> (or set SET_CHANGES / SET_SIZE).");
  /* The report is the whole run on this path, and a report ends through finish() (ops/finish.mjs):
     it sets the exit status, then exits once the lines above have drained, so a pipe takes them
     whole. The await holds the module here until finish() ends the process - nothing below runs. */
  finish(0);
  await new Promise(() => {});
}
const media = !process.argv.includes("--no-media");
const fast = process.argv.includes("--fast");

/* GATE-ENV: the pinned environment (ops/gate-env.json) is verified and printed
   before anything runs, and the run's verdict is recorded against the tree
   manifest, the suite version and the pin (ops/gate-env.mjs). --reuse prints
   the recorded verdict for the current key and stops — it never starts a
   silent run; with no reusable record it says why and exits 2. */
const gateRun = createGateRun(ROOT, {
  mode: fast ? "fast" : (process.argv.includes("--browser") ? "browser" : "full"),
  record: true,
});
gateRun.printPreflight();
const gateMissing = [];
if (process.argv.includes("--reuse")) {
  gateRun.reuseOrExit((code) => finish(code));
  await new Promise(() => {});
}

const results = [];
const gate = (name, problems, note = "") => {
  results.push({ name, ok: problems.length === 0, problems, note });
  console.log(`${problems.length ? "FAIL" : " ok "}  ${name}${note ? ` — ${note}` : ""}`);
  for (const p of problems.slice(0, 25)) console.log(`        ${p}`);
  if (problems.length > 25) console.log(`        …and ${problems.length - 25} more`);
};

function walk(dir, skip = []) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.includes(e.name) || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, skip));
    else out.push(p);
  }
  return out;
}
/* _work holds other checkouts of this same site (builders' worktrees). Git excludes it
   too (.git/info/exclude), so it is not part of this repository and the scan skips it. */
const REPO_SKIP = ["node_modules", "dist", "local", "_work"];
const repoFiles = walk(ROOT, REPO_SKIP).filter((f) => /\.(mjs|js|json|css|md|sql|toml|html|txt)$/.test(f));
const rel = (f) => path.relative(ROOT, f);

if (process.argv.includes("--version-history")) {
  const review = spawnSync("python3", [".version-history/version_history.py", "check", "--committed"], {
    cwd: ROOT, encoding: "utf8"
  });
  const issue = review.error?.message || review.stderr?.trim() || review.stdout?.trim() || "History check failed";
  gate("version history review", review.status === 0 ? [] : [issue]);
}

/* 1. The words: every one editable. */
{
  const r = editableReport();
  gate("every word is editable", r.problems, `${r.keys} text keys over ${r.files} source files${r.unused.length ? `; unused: ${r.unused.join(", ")}` : ""}`);
}

/* 1b. The Connect editor contract says what the code enforces. */
{
  const { contract } = await import("./contract.mjs");
  const file = path.join(ROOT, "docs", "CONNECT-EDITOR-CONTRACT.md");
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  gate("the Connect editor contract is current", current === contract() ? [] : ["docs/CONNECT-EDITOR-CONTRACT.md differs from the code: run node ops/contract.mjs"]);
}

/* 2. Colours live in tokens.css only (the generated media and mood rules are written by the build). */
{
  const problems = [];
  for (const f of walk(path.join(ROOT, "src"))) {
    if (f.endsWith("tokens.css")) continue;
    const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/g)) {
      // A fragment link (href="#e-…") is not a colour.
      if (/^#[0-9a-f]{3,8}$/i.test(m[0]) && /["'`]#/.test(text.slice(m.index - 1, m.index + 1))) continue;
      problems.push(`${rel(f)}: ${m[0]}`);
    }
  }
  gate("colours come from tokens.css", problems);
}

/* 3. The type floor: nothing a person reads below 14px. */
{
  const problems = [];
  for (const f of walk(path.join(ROOT, "src/styles"))) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/font(?:-size)?:\s*(?:\d{3}\s+)?([0-9.]+)(rem|px|em)\b/g)) {
      const px = m[2] === "px" ? Number(m[1]) : Number(m[1]) * 16;
      if (px < 14) problems.push(`${rel(f)}: ${m[0]} (${px}px)`);
    }
  }
  gate("no text under 14px", problems);
}

/* 4. Nothing private in the repository: no addresses but the organisation's and examples, no
   phone numbers but the crisis lines, no credentials, no staff profile paths (names stay out of
   this public repo). The resource list is Connect's directory of public services: every address
   and number in it is a service's own public line, so only the credential scan reads it. The
   email list's subscribe address is the organisation's own, printed on its Join Our Email List form.
   The scan itself lives in ops/personal-data.mjs; a finding names the file and line only,
   never the matched value. */
{
  const { personalDataProblems } = await import("./personal-data.mjs");
  gate("nothing private in the repository", personalDataProblems(ROOT, repoFiles), `${repoFiles.length} files read`);
}

/* 5. WORK.md stays short enough to read. */
{
  const f = path.join(ROOT, "WORK.md");
  const n = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").length : 0;
  gate("WORK.md under 180 lines", !fs.existsSync(f) ? ["WORK.md is missing"] : n >= 180 ? [`${n} lines`] : [], `${n} lines`);
}

/* 5b. Publish safety: the two faults Netlify refuses before it builds anything — a
   netlify.toml that does not parse, and two migrations sharing a number. Both are
   SPILL's lost day, 21–22 Nov 2026; the owner's ruling of 22 Nov 2026 made the checks
   permanent on all three sites. ops/publish-safety.mjs reads both the way Netlify
   reads them, so the refusal happens here, where it costs nothing. */
{
  const { publishSafetyProblems } = await import("./publish-safety.mjs");
  gate("publish safety: netlify.toml parses, migration numbers unique, no self-referential node_modules link", publishSafetyProblems(ROOT), "netlify.toml parsed whole; netlify/database/migrations scanned by number; node_modules/node_modules checked for a self-referential link");
}

/* 5c. Version currency (versioning convention, 28 Nov 2026): package.json's version and the
   newest versioned heading in docs/VERSION-HISTORY.md must agree, so the site's version is
   never two different facts in two places. ops/version-check.mjs reads both. */
{
  const { versionProblems } = await import("./version-check.mjs");
  gate("the version agrees: package.json and the version history", versionProblems(ROOT), "package.json version against the newest ## [X.Y.Z] heading in docs/VERSION-HISTORY.md");
}

/* 5d. Migration safety, reported: a publish may only add database structure (owner
   ruling, 28 November 2026, item 5 of the GitHub practices review). Migrations added
   since the ruling are scanned for the strong_migrations dangerous operations, and
   each one without its waiver written in the migration itself is named here
   (ops/migration-safety.mjs). Report-only, under the owner's 23:50 ruling the same
   day: checks report, they never block, so the findings print and the gate passes. */
{
  const { migrationSafetyProblems } = await import("./migration-safety.mjs");
  const found = migrationSafetyProblems(ROOT);
  for (const p of found) console.log(`        report: ${p}`);
  gate("migrations add only: dangerous operations are reported", [], `${found.length} reported; migrations added since 28 November 2026, against the strong_migrations list`);
}

/* 5e. The feature-switch register, reported: every switch owned, none past its date
   (item 7 of the same review; ops/switch-register.mjs reads
   docs/FEATURE-SWITCHES.md). Report-only under the same 23:50 ruling: a switch that
   is unowned or past its date is named here and the gate passes. */
{
  const { switchRegisterProblems } = await import("./switch-register.mjs");
  const found = switchRegisterProblems(ROOT);
  for (const p of found) console.log(`        report: ${p}`);
  gate("every switch is registered, owned and in date — reported", [], `${found.length} reported; docs/FEATURE-SWITCHES.md`);
}

/* 5f. Stylesheet brace balance: a closing brace lost from blocks.css put every rule
   after it behind a desktop-only gate — all of forms.css included — and shipped
   twice (repaired by hand once, 9f70e7c; found again by the spacing audit,
   3 Dec 2026). The minifier closes a lost brace silently at the bundle's end, so
   the balance is read in each source stylesheet, where the loss can be named
   (ops/css-balance.mjs). */
{
  const { cssBalanceProblems } = await import("./css-balance.mjs");
  gate("every stylesheet's braces balance", cssBalanceProblems(ROOT), "src/styles read file by file, braces counted outside comments and strings");
}

/* 5g. Split action rows, reported: the owner's ruling of 3 December 2026 — action
   buttons that belong to one row sit on ONE line. Two stacked action rows, or an
   action row standing apart from a control that draws its own row (the form card's
   switch, the fault he photographed that day), are named here
   (ops/check-button-rows.mjs). Report-only under the same ruling as 5d and 5e:
   findings print and the gate passes; the rendered probe is the second layer, for
   what a source scan cannot see. */
{
  const { buttonRowFindings } = await import("./check-button-rows.mjs");
  const found = buttonRowFindings(ROOT);
  for (const p of found) console.log(`        report: ${p}`);
  gate("action rows are not split — reported", [], `${found.length} reported; src/client read for stacked action rows and rows standing apart from a control that draws its own`);
}

/* 5h. Section spacing, reported: the two shapes the spacing pass of 3 December
   2026 found in the similar-improvements batch — a text block carrying both a
   frame and boxed (the boxed shorthand moved its wrap's padding off the frame's
   steps), and a page mixing framed and unframed boxed text sections (their
   junctions follow two different rhythms unless the page carries its own
   junction rules). ops/check-spacing.mjs reads the content and the stylesheet.
   Report-only, under the owner's ruling of 28 November 2026: checks report,
   they never block, so the findings print and the gate passes. */
{
  const { spacingProblems } = await import("./check-spacing.mjs");
  const found = spacingProblems(ROOT);
  for (const p of found) console.log(`        report: ${p}`);
  gate("section spacing shapes are reported", [], `${found.length} reported; framed-and-boxed text blocks and mixed-rhythm text runs, from content/pages and src/styles/blocks.css`);
}

/* 5i. Instruction drift, reported: the operator instructions ("Running this site" in
   README.md, with AGENTS.md, CLAUDE.md and CONTRIBUTING.md) must not fall behind the
   publishing and checking machinery (ops/instruction-drift.mjs; contributor model,
   6 December 2026). Report-only under the owner's ruling of 28 November 2026: the
   warning prints and the gate passes. */
{
  const { instructionDrift } = await import("./instruction-drift.mjs");
  const { findings, note } = instructionDrift(ROOT);
  for (const p of findings) console.log(`        report: ${p}`);
  gate("operator instructions are current — reported", [], `${findings.length} reported; ${note}`);
}

/* 6. The build: content checked, pages written. */
let report = null;
{
  const problems = [];
  try {
    report = await build({ today: process.argv.find((a) => a.startsWith("--today="))?.split("=")[1] || null, media });
  } catch (e) {
    problems.push(...(e.problems || [e.message]));
  }
  if (report) {
    for (const p of report.pages) {
      const file = p.path.endsWith(".html") ? path.join(ROOT, "dist", p.path) : path.join(ROOT, "dist", p.path, "index.html");
      const html = fs.readFileSync(file, "utf8");
      if (/href="#"/.test(html)) problems.push(`${p.path}: href="#"`);
      if (/\sstyle="/.test(html)) problems.push(`${p.path}: style attribute`);
      if ((html.match(/<h1[\s>]/g) || []).length !== 1) problems.push(`${p.path}: needs exactly one h1`);
    }
  }
  gate("the build", problems, report ? `${report.pages.length} pages for ${report.today}, ${report.media.variants} image variants, ${report.pendingLinks.length} links still to the live site, ${report.redirectsWaiting.length} redirects waiting` : "");
}

/* 6b. What browsers are sent: only the files on the list, no notes, no maps (X2). The build refuses these too;
   this reads the output again and says how much it read. */
if (report) {
  const dist = path.join(ROOT, "dist");
  const problems = await deliveredProblems(dist);
  const n = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
  gate("delivered files are clean", problems, `${n} files, each on the list, no comment, map or source note`);
  /* 6c. The publication gate (permanent directive, 28 Dec 2026): the same
     assembled artifact examined control by control — allowlist, internal
     artifacts, suspected credentials, customer documents, development
     isolation, source protection, deployment configuration. Fail closed: a
     missing artifact or a check that cannot run blocks like a finding. */
  const { publicationGateProblems } = await import("./publication-gate.mjs");
  gate("publication gate: the assembled artifact may publish", await publicationGateProblems(dist, { root: ROOT }),
    "dist examined as the exact tree that would be uploaded; netlify.toml publish directory verified");
}

/* 7. Every suite, each on its own fresh database. A fast run skips this gate: the suites are
   the assembled set's proof, run before a publish, and the nightly's. Bounded twice
   (28 November 2026, testing strategy, round-2 proposal 7): --test-timeout gives one test
   case two minutes (the slowest measured case on a loaded laptop is ~17 seconds), and the
   spawn itself is killed at 45 minutes, so a hang anywhere in the serial run fails this
   gate in minutes with the case or the step named, instead of parking the check until
   somebody gives up on it — the shape of SPILL's 51-minute hang of 24 November 2026.
   The quarantine lane (the same date, the same proposal): the files registered in
   test/quarantine.json — nondeterminism evidenced, failure record attached — run after the
   gating files, reported under their own heading, and do not fail this gate. The lane is
   file-grained; where only one case in a file flakes, the register names the case. A file
   leaves quarantine only under the register's exit rule; the register is the record.
   One spawn per file (7 December 2026, the publish-streamlining build): the step itself
   lives in ops/test-runner.mjs, which this gate spawns whole. Each file runs alone, so a
   failure names its file as well as its test, each file is killed at its own bound
   (test/time-budgets.json; the 45-minute kill above now bounds the runner, as a backstop),
   and each file's duration is measured for the shard plan (ops/gate-shards.mjs). The
   runner's output is printed whole — its per-file verdict lines are the step's record —
   and its JSON summary carries the counts this gate's line is made from. When the step
   fails, the publish triage (ops/known-failure-triage.mjs) runs over the step's output
   and is printed under the gate: a failure the register at test/known-failures.json names
   is known and needs no pristine re-run; a new one gets the pristine check. The triage
   reports only; this gate's verdict is unchanged by it. */
if (!fast) {
  const stepDir = fs.mkdtempSync(path.join(os.tmpdir(), "check-tests-"));
  const summaryFile = path.join(stepDir, "summary.json");
  const r = spawnSync(process.execPath, [path.join(ROOT, "ops", "test-runner.mjs"), `--summary=${summaryFile}`], {
    cwd: ROOT, encoding: "utf8", timeout: 45 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, LOCAL_DB: "pglite", ...(media ? {} : { NO_MEDIA: "1" }) },
  });
  const out = (r.stdout || "") + (r.stderr || "") + (r.error && r.error.code === "ETIMEDOUT" ? "\nTIMED OUT — the test step was killed at 45 minutes (a run still going at the bound is hung, not slow)\n" : "");
  process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
  let summary = null;
  try { summary = JSON.parse(fs.readFileSync(summaryFile, "utf8")); } catch { /* no summary: the runner did not complete; the gate reads its output the old way */ }
  if (summary) {
    const g = summary.gating, q = summary.quarantine;
    const names = [...new Set(g.files.flatMap((f) => f.failing))];
    gate("tests", r.status === 0 ? [] : names.length ? names : [`the test step failed without a readable failing test (exit ${r.status}); its output is above`],
      `${g.pass} passed, ${g.fail} failed${g.skipped ? `, ${g.skipped} skipped` : ""}${q.files.length ? `; ${q.files.length} file(s) run in the quarantine lane` : ""}`);
    if (q.failedFiles.length) {
      console.log(`QUARANTINE  ${q.failedFiles.join(", ")} — ${q.pass} passed, ${q.fail} failed (registered in test/quarantine.json; reported, not gating — each pass counts toward the register's exit rule)`);
      const qNames = [...new Set(q.files.flatMap((f) => f.failing))];
      for (const name of qNames.slice(0, 10)) console.log(`        quarantined failure: ${name}`);
    }
    if (g.failedFiles.length) {
      const logFile = path.join(stepDir, "test-step.log");
      fs.writeFileSync(logFile, out);
      const t = spawnSync(process.execPath, [path.join(ROOT, "ops", "known-failure-triage.mjs"), logFile], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      process.stdout.write(((t.stdout || "") + (t.stderr || "")).replace(/\s+$/, "") + "\n");
    }
    /* GATE-ENV completeness: every enumerated test file must appear in the
       runner's summary, gating and quarantine lanes alike. A file with no
       entry returned no verdict, and the run names it instead of letting the
       counts average it away. */
    const expectedFiles = listTestFiles(ROOT);
    const verdictedFiles = new Set([...g.files, ...q.files].map((f) => f.file));
    const noVerdictFiles = missingVerdicts(expectedFiles, verdictedFiles);
    if (noVerdictFiles.length) {
      gateMissing.push(...noVerdictFiles);
      gate("verdict completeness — tests", noVerdictFiles.map((f) => `${f} returned no verdict`), `${expectedFiles.length} test files enumerated; this run is INCOMPLETE, not partial`);
    }
  } else {
    const failedFiles = [...out.matchAll(/^(?:FAIL|TIMED OUT) (test\/\S+) —/gm)].map((m) => m[1]);
    gate("tests", [r.error ? `the test step could not run (${r.error.message})` : `the test runner did not complete (exit ${r.status}); the files it failed are named in its output above`, ...failedFiles],
      "the runner's summary did not arrive, so no counts are claimed; its output is above");
  }
}

/* 8. In a browser, against a local server on a free port (never one somebody else is using).
   The accessibility suite (ops/a11y.mjs — axe over every built page, the keyboard checks and
   the real forms) is a standing gate, not an option: it runs on every check, and any failure
   it reports fails the run, serious and critical axe violations included (WCAG 2.1 AA pass,
   28 Nov 2026). --browser adds the remaining suites.
   A fast run skips the browser step whole: the quick check is the source gates and the build
   (bundled-proof rule, 28 Nov 2026). */
if (!fast) {
  const suites = process.argv.includes("--browser") ? SUITES : SUITES.filter((s) => s.script === "ops/a11y.mjs");
  const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
  process.env.LOCAL_DB = "pglite";
  const { startServer } = await import("./dev-server.mjs");
  /* One day for the whole run: the server draws its pages for the build's day, and the suites are told it as TODAY. */
  const server = await startServer({ port, media, today: report?.today || null, now: report?.today ? Date.parse(`${report.today}T12:00:00Z`) : null });
  const env = { ...process.env, BASE: `http://127.0.0.1:${port}`, ...(report ? { TODAY: report.today } : {}) };
  for (const suite of suites) {
    const { problems, note } = judgeSuite(suite, await runSuite(suite.script, { cwd: ROOT, env }));
    gate(suite.name, problems, note);
  }
  /* GATE-ENV completeness: every selected suite must have reported through
     gate() above. judgeSuite always returns a verdict for a suite that ran;
     this diff is what catches a suite that never ran at all. */
  const noVerdictSuites = missingVerdicts(suites.map((s) => s.name), new Set(results.map((r) => r.name)));
  if (noVerdictSuites.length) {
    gateMissing.push(...noVerdictSuites);
    gate("verdict completeness — browser suites", noVerdictSuites.map((n) => `${n} returned no verdict`), "this run is INCOMPLETE, not partial");
  }
  server.close();
}

/* 9. The standing secrets scan: gitleaks over the history reachable from
   HEAD, run locally by ops/gitleaks.mjs. Report only — it never joins
   `results`, so it cannot change the verdict: a finding is a claim to verify
   (a real secret, a test fixture, or a documented example), and the scan is
   a local binary over the local history whose output is redacted, so a
   finding names a file, a line and a rule, never a value. A scan that did
   not run says so, out loud: it is never a clean scan. */
{
  const { gitleaksLines } = await import("./gitleaks.mjs");
  console.log("");
  for (const line of gitleaksLines(ROOT)) console.log(line);
}

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `verdict: ${failed.length} gate(s) failed (${failed.map((r) => r.name).join(", ")}) — not ready to show.`
  : fast
    ? `verdict: the quick check passed — the source gates and the build. The suites were not run: they run on the assembled set before a publish, and nightly. Nothing was deployed.`
  : !media
    ? `verdict: everything passed without the photos (--no-media)${process.argv.includes("--browser") ? ", in the browser too" : ", accessibility gate included"}. A publish runs these gates with them, on the laptop. Nothing was deployed.`
    : `verdict: everything passed${process.argv.includes("--browser") ? ", in the browser too" : " (accessibility gate included; the other browser checks were not run: add --browser)"} — ready for Nicholas to review. Nothing was deployed; publishing stays the owner's decision.`);
/* GATE-ENV: record the verdict (a tree changed mid-run invalidates the record,
   never this run's printed result; a completeness shortfall records the run
   INCOMPLETE and it is not reusable). */
gateRun.finish({ pass: failed.length === 0, missing: gateMissing, summary: `${results.length - failed.length} of ${results.length} gates ok` });
finish(failed.length ? 1 : 0);
