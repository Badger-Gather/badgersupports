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
