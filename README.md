<picture><source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg"><img alt="Badger Supports — the hand-with-heart brand mark, with a badger sitting nearby" src="assets/header-light.svg" width="100%"></picture>

The public website of **Badger Supports**, a student-run peer support organisation at UW–Madison, live at **[badgersupports.org](https://badgersupports.org)** — the pages a visitor reads, the forms they can send, and the small API behind the forms.

**Public repository.** Keep credentials, form responses and private student information out of its files; the fixtures here use fictional people only. One caution: `www.badgersupports.org` still shows the older Google Sites site — the owner will say when it moves, and nothing in this repository changes that address by itself.

Taking this over? Read [docs/README.md](docs/README.md) for the commands and what each check does, then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), then [docs/DESIGN.md](docs/DESIGN.md) before changing how a page looks.

## Run it

Node 22 or later, from the repository root:

```
npm ci
npm run build     # build the site into dist/
npm run dev       # build, then serve it locally (default port 8899)
npm test          # every suite in test/
npm run check     # the gates in order, ending in a one-line verdict
```

A gate's result is its printed line, not its exit code. Read the output.

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/trail-dark.svg"><img alt="" src="assets/trail-light.svg" width="100%"></picture>

## What is in the repo

| Folder or file | What it is |
| --- | --- |
| `content/` | Everything a visitor reads: one JSON file per page, the form definitions, site settings, interface text |
| `src/` | The page builder, the browser code, and the styles |
| `netlify/` | The API function, its library, and the numbered database migrations |
| `media/` | Photo metadata only — the photos themselves are never in this repository |
| `assets/` | Fonts and brand marks |
| `ops/` | The build, the development server, the checks, screenshots |
| `test/` | The test suites |
| `docs/` | The written record: development guide, architecture, design, decisions |
| `WORK.md` | Where the work stands and what is left, in order |

## How a change reaches badgersupports.org

1. Work happens on a branch, never directly on `main`.
2. Finished branches are gathered into one set on `main`. A small change runs only the tests for what it touched, plus the quick check; the full check set runs once on the assembled set.
3. The set is rehearsed once in a clean copy — fresh install, the real build, a test deploy that does not go live — and screenshots of every visual change go to the owner before it ships.
4. The check gates **report** every failure so it can be fixed; a failure is listed, never silently passed over, and no failure stops the set from landing.
5. Nicholas runs the publisher file on his laptop (`PUBLISH-WEBSITE-2026-10-23.command`). That run is the step that puts the change live.
6. The live site is checked after every publish, and the publish is recorded in [PUBLISHES.md](PUBLISHES.md).

**A push to GitHub does not publish this site.** A local build or a passing check does not show what is live either; the published set is the only proof.

## Running this site

For the operator who is not the owner — a future maintainer, or an agent working for one. This
section is kept current by the close-out rule in `AGENTS.md`; the check suite reports when it
has fallen behind the machinery it describes (ops/instruction-drift.mjs).

1. **What this is.** The public website of Badger Supports, the student-run peer support
   organisation at UW–Madison, live at badgersupports.org. It belongs to Badger Supports alone:
   Connect is the members' site and Badger SPILL is a separate, confidential service, and the
   three identities are never mixed. This site never receives SPILL case content.
2. **How it publishes.** Only from the owner's laptop, by the publisher file
   `PUBLISH-WEBSITE-2026-10-23.command` in the folder above this repository: it rehearses the
   set in a clean copy, builds on the laptop (which holds the photo originals), deploys through
   Netlify's command line, and applies the database migrations. A push to GitHub never
   publishes — `netlify.toml`'s build ignore sets aside every build a push starts — and a
   merge does not publish either, whoever made it. Screenshots of every visual change go to
   the owner before a set ships. Publishes are recorded in [PUBLISHES.md](PUBLISHES.md).
3. **How it is checked.** `npm run check` runs the gates and `npm test` the suites; a gate's
   result is its printed line, not its exit code. The owner's own work is report-never-block
   (owner ruling, 28 November 2026): failures are named so they can be fixed, and no failure
   stops a landing or a publish. A contributor's pull request is the one exception — it merges
   only when the contributor gate reports no new failures (see
   [CONTRIBUTING.md](CONTRIBUTING.md)). The test step's standing
   failures are registered and triaged rather than re-proved at each publish, and a publish
   set branch runs the same gate sharded in CI, reporting only — the machinery is written up
   in [docs/VERIFICATION-RHYTHM.md](docs/VERIFICATION-RHYTHM.md).
4. **Where things live.** The repository is `Badger-Gather/badgersupports` on GitHub. The
   Netlify site is the one linked in `.netlify/state.json`; the database is that site's
   Netlify Database, its structure in `netlify/database/migrations/`. Photo originals live in
   the Badger Supports Shared Drive, the organisation's media library; only their metadata
   (`media/manifest.json`) is in this repository. Form responses are backed up to the
   organisation's backup workbook in Google Sheets, and Connect owns staff identities,
   permissions and approved form and content definitions. Questions about joining, staff and
   volunteer roles go to hiring@badgersupports.org. Credentials live only in the owner's
   GitHub and Netlify accounts and on the owner's laptop — this section names where things
   live, never their values.
5. **When something goes wrong.** Every error the site shows carries a two-part reference —
   an E-number naming the kind and an incident code naming the one occurrence (for example
   `Reference: E301 · 21KQ-PG14`) — after its message and anything it offers to do. The same
   reference is in the function's log line for that error, so a reference a person quotes can
   be found in the Netlify function logs. The kinds live in `src/shared/error-reference.mjs`,
   an append-only registry: a new kind takes the next free number in its class, and a number
   is never reused. An error the browser meets with no answer from the server shows the
   E-number alone, and there is no log line for it. A notice that is part of the normal flow
   (a sign-in that has ended) is not an error and carries no reference.
6. **Maintenance mode.** The whole site can be held behind a Down for maintenance page
   (`netlify/lib/maintenance.mjs`). The state is one record — `{ level, setBy, setAt }`, level
   `off`, `standard` or `locked` — in the site's Netlify Blobs store (`published`, key
   `notes/maintenance`), never in the database, so reading it costs no database time. While a
   hold stands, the page function answers every visitor with that page (HTTP 503), the public
   API answers 503 before any handler runs, and the outbox timer returns at once — a held
   request makes no database statements at all, except the one session lookup for a request
   that presents a staff cookie (that lookup is the bypass being checked). A stored value
   that is not a record reads as held, never as off; a store outage reads as off, under the
   site's standing rule that an outage never takes the site down. Sign-in and the health
   check stay open, and a
   live staff session bypasses the page; the brand row on the page is the door to sign-in.
   Anyone who can publish (`site.publish`) switches a standard hold on and off in the staff
   console's Maintenance section; a locked hold is lifted only by the owner — the person the
   Netlify environment setting `PUBLIC_OWNER_SUB` names (a Connect person id), and with that
   setting unset nobody can lift one. The shared control script
   (`~/workspace/scripts/maintenance.mjs`) reads and writes the same record for agents.
7. **Handing over.** A departing operator updates this section and the open items in
   [WORK.md](WORK.md), and records any decision they settled in
   [docs/DECISIONS.md](docs/DECISIONS.md), before they leave. A handover does not count as
   complete while the check suite's instruction-drift report is warning that this section is
   stale.

## Design rules

- **Everything sits in a container.** No section rests flat on the page background; a container has a real visible boundary — a white panel on the cream with its edge line. Changing the background colour is not a container.
- **Look E: plain panels, colour in the outlines.** The panel itself stays plain; its outline carries the colour — peer support groups green, craft nights purple, workshops navy, and the brand red for the header, footer and announcements.
- **A photo is used once** across the whole site. Directions photos of the same destination are the one exception.
- **Every word a visitor sees lives in `content/`.** Code never prints its own wording; the `editable` check enforces this and its answer must be zero.
- **Underlines are only for links**, and real names never go into `content/`, the fixtures, the tests or the docs — the team shown on the site comes from Connect at runtime.

## Where the records live

- [WORK.md](WORK.md) — where the work stands and what is left, in order: the queue
- [docs/README.md](docs/README.md) — the development guide: commands, layout, and what each check does
- [docs/DESIGN.md](docs/DESIGN.md) — how the site looks, and why
- [docs/ACTIVE-RULES.md](docs/ACTIVE-RULES.md) — the current rule index
- [docs/DECISIONS.md](docs/DECISIONS.md) — the settled decisions for this site
- [PUBLISHES.md](PUBLISHES.md) — one line per publish

## The other two sites

Connect (`bss-intranet`) is the members' site at home.badgersupports.org. Badger SPILL (`badger-spill`) is the confidential peer support service at badgerspill.org. The three are separate repositories and separate identities, and this site never receives SPILL case content. Badger Supports is run by its student leaders — the Board Alumni Advisor advises; decisions stay with the student leaders, the Board, and university offices.
