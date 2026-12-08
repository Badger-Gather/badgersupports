# The verification rhythm

Added 13 November 2026 (proposal C-40 of the 12 November 2026 audit). The full check is the
publish gate and runs before a publish. This page records the rest of the rhythm: the runs
that used to happen only when a person remembered them, in one command —

```bash
npm run scheduled              # the full gate with the browser, then the production-data accessibility run
node ops/scheduled.mjs --list  # the stages, named, running nothing
```

- **A small build proves only what it touched** (Nicholas's ruling, 28 November 2026: proof
  matches the size of the change). Run the test files for the areas changed —
  `node --test test/<area>.test.mjs` — plus the quick check, `npm run check:fast` (the source
  gates and the build, no suites). The full check set runs once, on the assembled set, before
  a publish, and nightly (the GitHub nightly workflow; the scheduled run below is the local
  form of the same rhythm). No small branch runs the full set on its own.
- **Set size: 1-3 changes, and the run that counts** (7 December 2026). A **set** is the group
  of changes assembled together for one publish; a **change** is one board card, built on one
  branch. **A set carries 1-3 changes.** At 4 or more changes, the set is split into smaller
  sets of 1-3 before it is assembled; the oldest changes, and any flagged `next_set_auto` on
  the board, form the first set (the weekly slot in the board's README). The full check set -
  `node ops/check.mjs` in full, not `--fast`, with `--browser` for the publish gate, exactly as
  the laptop publish file runs it - runs once on the **assembled result**, the tree that will
  actually publish with every change in the set merged in, before any publish. **That
  combined-result run is the run that counts**: a green run on an individual branch does not
  count toward a publish, and where the gate is run in shards, the shards together are that
  one run - a single shard on its own does not count. The machinery reports the set size; it
  does not enforce it: a check run given its set context (`--set-changes=<branch-or-card,...>`,
  `--set-size=<n>`, or `SET_CHANGES` / `SET_SIZE` in the environment) prints the count and
  this rule at the start, and `--set-report` with the same context prints that line alone. No
  run fails, and no landing or publish stops, for set size alone: the gates report, never
  block (Nicholas, 28 November 2026).
- **When:** after every merge pass, before the publish that follows it; and weekly whether
  or not anything merged. `node ops/scheduled.mjs --print-plist` prints a launchd entry for
  the weekly run (Saturday 09:30 local); installing it is the owner's one step, and until it
  is installed the weekly run is a command a person runs, not a timer.
- **Stage 1 is the full gate with the browser** (`ops/check.mjs --browser`): every source
  gate, the build, the unit tests, screenshots, the accessibility pass, and the twelve
  interact groups.
- **The behaviour suite is twelve files.** `ops/interact.mjs` never completed a run — it
  stalled idle three times and printed nothing until the end (audit item P1, register R24).
  Its part-groups are now `ops/interact-*.mjs` over the shared `ops/interact-harness.mjs`,
  each printing its results as they happen and tallying under its own name in
  `ops/suites.mjs`. A group that stalls fails under its own name and leaves the other
  groups' reports standing.
- **Stage 2 is the production-data accessibility run — UNVERIFIED.** The axe pass has only
  ever run against the demonstration build (hand-typed fixture events and resources;
  register R7, finding F-ACC-1). This stage builds with Connect's live public lists
  (`node ops/build.mjs --connect`), serves that build locally, and runs `ops/a11y.mjs`
  against it; the forms it sends answer to the local server's fresh database, so nothing
  reaches the live site. It needs `CONNECT_URL`, `PUBLIC_SITE_SERVICE_KEY_ID` and
  `PUBLIC_SITE_SERVICE_SECRET` in the environment — the same three Netlify's production
  build uses. They are not set on this machine, so the stage currently reports DID NOT RUN
  with the reason, in its own line, on every run. **It has never yet run.** The first run
  that has the configuration runs it; a pass then, and only then, closes R7's open half.
- **A stage's failure stops nothing.** Each stage is reported under its own name with its
  duration; a stage that could not run says DID NOT RUN; the run's verdict names every
  failure and repeats the production-data stage's UNVERIFIED state until it has run. Every
  stage's full output is one log in `local/scheduled-runs/` on the machine that ran it.
- **The standing `tabindex="0"` red is decided.** It was the editability scan reading an
  attribute as a word: `cards.mjs` renders a nested template that is only the attribute
  `tabindex="0"`, and a bare fragment has no tag for the scan to strip. The scan now strips
  attribute assignments from a template's text as a category — an attribute is not a word —
  while an attribute a person hears (aria-label, alt, title, placeholder) is still judged.
  The calibration in `test/text.test.mjs` proves both directions, and
  `node ops/editable.mjs` reports 0 words not editable. No permanent red stands.

- **The test step runs one file per spawn, and a publish triages instead of re-proving**
  (7 December 2026, the publish-streamlining build, on the SPILL pattern of the same week).
  `ops/test-runner.mjs` runs each test file alone: a failure names its file as well as its
  test, each file is killed at its own bound (`test/time-budgets.json` — seeded empty, since
  no Public test file has a recorded hang; a file enters only on two recorded hangs, with its
  measured duration in its entry), and each file's duration is recorded
  (`ops/test-timings.json`) for the shard plan. `test/known-failures.json` is the step's
  standing-failure register, read by the publish triage (`ops/known-failure-triage.mjs`;
  `npm run gate-triage -- <log>`, and check.mjs runs it over its own step whenever the step
  fails): a failure the register names is known and needs no pristine re-run at a publish; a
  new one gets the pristine check. The register was seeded empty on measurement — the plain
  check on pristine `582434c` passed every test in the 6 December publish and again the
  night the register was made — and it changes no exit code: the gate's verdict is what it
  was, and a standing failure stays red in it. When a publish set branch
  (`public-publish-set*`) is pushed, `.github/workflows/publish-gate.yml` runs the fast gates
  and the sharded test step in CI beside the assembly and its review, and its report job
  renders the same triage over the joined logs; it reports and never blocks, and it is not a
  required check. The browser suites keep their homes: the accessibility gate in every
  check, the rest in the nightly.
