# Review tools

The outside review tools adopted for this repository, what each one is
configured to do, and what its first run found. The adoption record is
`~/workspace/CODE-REVIEW-TOOLS-RESEARCH-2026-12-15.md` on the owner's
machine; this file is the per-repository record. Every tool here is on a
free tier; no paid plan was started, and no repository's visibility or
production setting was changed to set any of this up.

## gitleaks — secrets in history (wired into the check suite)

- Config: `.gitleaks.toml` at the repository root, extending the built-in
  default ruleset with no allowlist of its own.
- Wiring: `ops/gitleaks.mjs` runs inside `npm run check` on every run and
  prints its findings under its own heading, report only — checks report,
  they never block. Standalone, `npm run check:secrets` keeps gitleaks' own
  verdict and exits 1 on a finding.
- The scan is a local binary over the local history reachable from HEAD;
  its output is redacted, so a finding names a file, a line and a rule,
  never a value. A finding is a claim to verify — a real secret, a test
  fixture, or a documented example — in that order of urgency.
- The binary is not an npm dependency. Verified against gitleaks 8.30.1
  (release binary from https://github.com/gitleaks/gitleaks/releases;
  `brew install gitleaks` also works). When the binary is absent the check
  says so out loud; a scan that did not run is never a clean scan.

## Semgrep — static analysis (local CLI run done; platform is a consent step)

- Local rules: `.semgrep/rules.yml` (three house rules: no `eval()`, no
  `Function` constructor, no non-literal `innerHTML` assignment).
- The standing local scan is
  `npm run scan:semgrep`
  (`semgrep scan --config p/default --config .semgrep/rules.yml --metrics=off .`).
  It runs with the Semgrep Community Edition CLI (verified with 1.190.0),
  entirely on the local machine: `--metrics=off` sends no telemetry, the
  `p/default` ruleset is downloaded rule text applied locally, and no code
  leaves the machine.
- The Semgrep platform (app.semgrep.dev — PR comments, cross-file dataflow,
  the dashboard) is **not** connected: connecting it means installing the
  Semgrep GitHub App, which is the owner's account-holder step. See
  "Remaining owner steps" below.

## Greptile — AI pull-request review (configured; connection is a consent step)

- Config: `.greptile/config.json` and `.greptile/rules.md` at the repository
  root — strictness 2, reviews pinned to the Base tier (the free Starter
  plan's 50 credits a month go furthest there), auto-approve off, and three
  house rules (checks never block; nothing idle touches the database; no
  secrets or real people in fixtures).
- Greptile has not reviewed anything yet: it runs only after the owner
  connects it. See "Remaining owner steps" below.

## CodeQL — this repository only (configured; first run done locally)

- Config: `.github/workflows/codeql.yml` — advanced setup, analysing
  JavaScript/TypeScript with the `security-extended` query suite,
  build-mode none, on every push to `main` and every pull request against
  `main`. Deliberately no scheduled trigger. Results upload to the
  repository's Security tab once the workflow reaches `main`; if CodeQL
  "default setup" is ever enabled in the repository settings it must be
  disabled first, because GitHub rejects workflow SARIF uploads while
  default setup is on.
- CodeQL is free here because this repository is public. Connect and SPILL
  are private and would need GitHub Code Security at $30 per active
  committer per month, so they use Semgrep instead.

## First runs (22 December 2026)

- gitleaks 8.30.1 over the history reachable from HEAD: 3 findings, all
  `generic-api-key` — `test/team-photo-removal.test.mjs:18` (a test fixture
  config with invented values) and `content/transit/schedule.json:1` in two
  commits (a long identifier string inside the published Metro Transit
  schedule data). Each was checked against the file: no real secret.
- Semgrep 1.190.0, `p/default` plus the three house rules: 54 findings across 9 rules (6 scan errors). Largest classes: GitHub Actions mutable action tags 25, unknown value in a script tag 13, non-literal RegExp 7. The house rules produced 1 finding (`badger-no-innerhtml-assignment`); no `eval()` or `Function`-constructor findings. Full JSON: the run's output file (`semgrep-public.json`, kept with the build record).
- CodeQL 2.27.7 (CLI bundle), JavaScript/TypeScript, security-extended
  suite, run locally against this tree: 48 results across 12 rules over 375 JavaScript/TypeScript files and 5 GitHub Actions files (SARIF exported; CodeQL CLI 2.27.7, database created with build-mode none, analysis at --ram=4096 after a first attempt at --ram=2048 ran out of Java heap on this shared VM — the hosted workflow is not subject to that limit). Largest classes: incomplete URL substring sanitisation 14, path injection 6, missing RegExp anchor 5, file access to HTTP 5. Each result is a claim to verify against the code, in the usual order. SARIF: the run's output file (`codeql-public.sarif`, kept with the build record).

## Remaining owner steps

1. **Greptile (Connect and Public):** sign up at app.greptile.com on the
   free Starter plan, then Code Providers → Connect → GitHub Cloud, install
   the **Greptile Apps** GitHub App on the Badger-Gather organisation with
   "Only select repositories" (this repository and the Connect repository),
   link the organisation, and enable both repositories for review. The
   `.greptile/` config in this repository takes effect on the first pull
   request after that. Before enabling, set the account's AI-training /
   data-retention opt-out.
2. **Semgrep platform (optional, all three sites):** at app.semgrep.dev,
   add this repository via the Semgrep GitHub App installation. The local
   CLI scan above already covers the repository; the platform adds PR
   comments and the dashboard.
3. **CodeQL:** nothing to consent to — the workflow in this branch starts
   scanning when the branch is assembled and lands on `main` through the
   normal publish round. No settings change is needed.
