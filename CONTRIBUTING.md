# Contributing to the public website

This repository is public so the site's source can be read. Work reaches it by two routes: the
maintainer route, which is the owner's own process, and the contributor route, for people the
owner has added under the contributor model (adopted 6 December 2026; docs/DECISIONS.md). The
two routes are deliberately different: the owner's checks report and never block his own work,
while a contributor's pull request merges only when its check report is green. Nothing in the
contributor route adds a step, an approval or a wait to the maintainer route.

## The maintainer route

1. Work on a branch off `main`.
2. Run the checks before you call anything finished:
   - `npm run check` — the gates in order, ending in a one-line verdict.
   - `npm test` — every suite in `test/`.
   A gate's result is its printed line, not its exit code. Read the output.
3. Screenshots of every visual change go to the owner before the set ships.
4. Finished branches are gathered into one set on `main`, rehearsed once in a clean copy
   (fresh install, the real build, a test deploy that does not go live), and published by the
   owner's publisher file. A local build or a passing check does not show what is live; the
   published set is the only proof.

## The contributor route

### How a contributor is added

Contributors join the Badger Gather organisation on GitHub first. The owner then adds the
person to the team that holds this repository, with Write access. That team grant is the whole
access: no other repository, no Netlify, no database and no mailbox comes with it — access to
this repository is all a contributor ever holds. The owner names the engagement in `WORK.md`
in one line: who, what they are here to do, from when. Only the owner adds or removes
contributors.

### Before the first task

Read, in order: this file (the route); the "Contributors and their agents" section of
`AGENTS.md` (the rules — they bind an AI agent working for a contributor exactly as they bind
the contributor); and the `WORK.md` item you were given (the task, and what done means).

### Working

- One branch per task, named `contributor/<your-handle>/<short-task>`. The prefix makes whose
  work it is visible in every branch list at a glance.
- One pull request per task, against `main`, kept small and single-purpose. The pull request
  template asks for what changed, why, the printed check output, and what the change does
  not do.
- Commits follow Rule 3 in `AGENTS.md`.
- Never push to `main` and never merge. Never edit the guardrail files named in `AGENTS.md`
  (the workflows, the known-failures list, the instruction files, the publish files, migration
  numbering) except in a pull request whose stated purpose is exactly that.

### Landing

The owner reviews every contributor pull request. A contributor pull request merges only when
the contributor gate (`.github/workflows/pr-gate.yml`) reports no new failures against
`.github/known-failures.json`, and the owner merges it himself, as a squash merge, so each
landed change is one commit carrying the pull request number and the branch name. The branch
is deleted on merge. Merging does not publish this site: publishing stays the owner's
publisher file, exactly as on the maintainer route.

### Reversing a contributor's work

Open the merged pull request and press Revert; the owner merges the revert pull request. One
action undoes the whole change, because the change was one pull request and one squash commit,
and the history keeps both the change and its reversal. Revert promptly: a revert can conflict
once later work builds on the same lines, and then the one squash commit is reverted by hand
instead — still bounded to the one change.

### When the engagement ends

The owner removes the person from the team. Their merged pull requests and the `WORK.md` line
remain as the record of what they did; their unmerged branches are deleted. Removal does not
take back a local clone — accepted, because this repository holds code, not data or
credentials. A returning contributor is re-added the same way.

## Rules that bind every change

- Every word a visitor sees lives in `content/`. Code never prints its own wording; the
  `editable` check enforces this and its answer must be zero.
- A photo is used once across the site. Directions photos of the same destination are the one
  exception.
- Underlines are only for links.
- Real names never go into `content/`, the fixtures, the tests or the docs. Fixtures use
  fictional people only. Credentials and form responses never go into this repository.
- Retired documents go to `docs/archive/` with a line in its index. Nothing is deleted.
- Settled decisions for this site are in `docs/DECISIONS.md`; the standing work record is
  `WORK.md`.

## Who decides

Badger Supports is run by its student leaders. The Board Alumni Advisor advises; decisions stay
with the student leaders, the Board, and university offices.
