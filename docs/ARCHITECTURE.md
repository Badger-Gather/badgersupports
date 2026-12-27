# Architecture

How the site is built and served, what the API does, where data lives, and what is not built yet. Every claim
names the file that makes it true. **The site runs deployed in production.** The Netlify project `badgersupports-public` exists (20 Oct 2026,
renamed the same day) and serves production: `VERSION-HISTORY.md` records production deployments from
23 October 2026 onward, and its latest production record is a Netlify production deployment for this project.
What that record does not verify is the public-domain cutover, so statements about `www.badgersupports.org`
pointing at this project describe the switch plan in `SWITCH.md`, not a verified cutover.

## The pieces

| Piece | File | What it is |
|---|---|---|
| The build | `ops/build.mjs` | turns `content/` into static pages in `dist/`, plus `.build/server.json` (what the API needs) and `.build/report.json` (what was built) |
| The API | `netlify/functions/api.mjs` → `netlify/lib/router.mjs` | one function, served at `/api/*` on the same origin as the pages |
| The database | `netlify/lib/db.mjs`, `netlify/database/migrations/` | Postgres: PGlite on a laptop, Netlify Database when deployed |
| Connect | `netlify/lib/connect.mjs`, `staff.mjs`, `deliver.mjs`, `edits.mjs` | the only code that talks to Badger Supports Connect: staff sign-in, handing each submission to Connect, and the words staff change with the edit button |
| The local rig | `ops/dev-server.mjs` | serves `dist/` with `_headers` and `_redirects` applied as Netlify would, and sends `/api/*` into the real function. It talks to no network |
| The gates | `ops/check.mjs` | `npm run check`; ends in a one-line verdict (`README.md`). A browser suite passes only with its tally line, counted against the results that arrived (`ops/suites.mjs`); every command that prints a report ends through `ops/finish.mjs` |
| Installed packages | `ops/deps-match.mjs` | whether `node_modules` holds what `package-lock.json` requires, at its versions; exit 0 matches, 1 lists each difference, 2 cannot read |

`netlify.toml` asks for `node ops/build.mjs --production --fetch-media` in the production context and the
**prototype** build (fixtures in, every page `noindex`) everywhere else. It publishes `dist/`, bundles functions with
esbuild, includes `.build/server.json` and the migrations in the function, and keeps PGlite, Playwright, axe-core and
sharp out of the bundle (`!node_modules/@electric-sql/**`). The owner's publish file runs it on the laptop through
the Netlify CLI; the repository is never linked to Netlify. The publish file copies the laptop's `node_modules` into
the deploy, so before its checks it runs `ops/deps-match.mjs`, installs with `npm ci` when anything differs, and reads
the result back; a dependency change reaches the deploy with no step by hand. Since 23 Oct 2026 the production build reads Connect's
public events and resources when it runs (`ops/connect-feed.mjs`). Netlify gives a build run on a laptop only a short
stand-in for a secret, so the publish file passes the key from the owner's keys file as `PUBLISH_SERVICE_SECRET`, a
name Netlify does not hold; the address and key id come from the project. If Connect cannot be read, nothing is built and the deploy online stays. An event whose type `content/connect-feed.json` does not name is shown as Other, or as its series when its title names one, and every production build names each such type with its events (`unnamedLines` in `ops/build.mjs`), whether or not `--verbose` is given.

## The build

### What it refuses

`loadContent()` checks everything before anything is written, and the build stops on the first list of
problems. It checks:

- every page: schema `bss.page/1`, an id matching `pg-…` and unique, a path made of lower-case segments ending
  in `/` and unique, a title;
- every block against its declaration in `src/render/registry.mjs` (ids `b-…`, required fields, field types);
- every photo slot with `photoProblems()` (`DESIGN.md`, "Photos"), every icon name, every text key;
- every room against `src/render/places.mjs`, and every directions block against a published room;
- every form against `src/shared/forms.mjs` (question ids `q-…`), and every form or door that names a form;
- events, the team and its groups, and that room and people pages do not collide with a page's path.

`--production` reads Connect's public event and resource lists as it builds (`ops/connect-feed.mjs`) and
refuses a hand-typed fixture for either; if Connect cannot be read, nothing is built. Two sources have no
export in Connect yet, so a production build shows neither sample:

- the Wall of Support renders nothing until Connect sends approved notes (`publicWallNotes`, Exchange
  `PUBLIC-WALL-OF-SUPPORT-2026-10-30`);
- the team page shows its words without people until Connect's public profile export exists (`publicTeam`,
  Exchange `PUBLIC-TEAM-PROFILES-2026-10-30`).

The site's reader for both is built and tested against a fake Connect (`mapTeam` and `mapWall` in
`ops/connect-feed.mjs`): a person appears only from a profile Connect marks published, carrying its public
fields and nothing else, and a note carries its words only. Each is read only once `exports` in
`content/connect-feed.json` turns it on, which waits until Connect answers that action live.

It then refuses, after rendering, anything that still leans on the live site (`cutoverProblems()`): a live
address in `content/routes.json` with no page here and no alias to one, and a link to a page this site does not
build. The new site takes over the live site's own address, so either would answer "not found" after the switch.
The prototype only lists them (`.build/report.json`; `research/ROUTES.md`).

`netlify.toml` names `--production` as the build, so the owner's `../PUBLISH-WEBSITE-2026-10-23.command`
runs it on the laptop. Nothing in this repository runs it, and Claude never runs that file.

### What it writes

| Output | Notes |
|---|---|
| `dist/<path>/index.html` | one per page, room (`/directions/<id>/`) and public profile |
| `dist/assets/css/site.<hash>.css` | tokens, base, layout, blocks, forms, motion, then generated focal-point and mood rules |
| `dist/assets/js/<hash>/` | the client modules, under one hash of all of them; a page loads only what its blocks declare |
| `dist/media/` | photo variants (`ops/media.mjs`) |
| `dist/calendar/<event>.ics` | one per upcoming dated event |
| `dist/_headers`, `dist/_redirects`, `dist/robots.txt` | below |
| `.build/server.json` | schema `bss.server/1`: site, routes, built paths, forms, mood options, media, text, form pages, and the event blocks the API renders again ("Events between publishes") |
| `.build/report.json` | the date, each page, the calendar files, CSS, script and photo sizes, linked photos, pending links, waiting redirects |

`--text-edits=FILE` lays published text edits (`{ key: text }`) over `content/text.json`, as Connect's publish
would. `--today=` pins the date that decides which events are upcoming.

`robots.txt` disallows everything in the prototype. In production it disallows `/staff/` and `/api/` and points
at a `sitemap.xml` of every page that is not `noindex`.

### Headers

From `headersFile()` in `ops/build.mjs`, on every path:

- **Content-Security-Policy**: `default-src 'self'`; scripts from `'self'` plus the hash of the one inline script;
  styles, images (and `data:`), fonts and `connect-src` from `'self'`; `frame-src 'self' https://www.instagram.com` (the
  reel, which loads only after Play, and the staff page's preview of this site's own pages); `form-action 'self'`; `frame-ancestors 'none'`; `base-uri 'none'`;
  `object-src 'none'`. No inline style, so focal points are classes, not `style` attributes.
- `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin`; a `Permissions-Policy`
  turning off camera, microphone, geolocation, payment and USB; `Cross-Origin-Opener-Policy: same-origin`.
- In the prototype, `X-Robots-Tag: noindex`.

Hashed CSS, JS and media are cached for a year as immutable; fonts and brand marks for a week; calendar files for
an hour, as `text/calendar`.

### Redirects and pending links

An old address gets a 301 **only once its new page is built**. Until then it is reported as waiting, and links to
it go to the live page:

- `redirectsFile()` writes a redirect for each route in `content/routes.json` marked `redirect` (or `replace`
  with a new path) whose target exists in `dist/`. Old `/resources/*` pages map to `/resources/?topic=…`. Page
  aliases follow, then the team's, so a member's own old address wins.
- The page function answers these lines itself (`redirectFor()`, `netlify/lib/pages.mjs`), because it claims every
  page address and Netlify does not document whether `_redirects` runs before it. It matches as Netlify's own matcher
  does: a line with or without its final `/`, and a `/*` line for its folder and everything below it. Case counts.
- `resolveLink()` (`src/render/context.mjs`) sends a link to an unbuilt internal page to the same path on the
  live site, marked `data-pending`. No link is ever `#`.

The build of 20 Oct 2026 wrote 17 redirects, held none back and left no pending pages (`research/ROUTES.md`).

## The API

### Routes and tiers

Every route declares a tier, and `router.mjs` throws at load if one does not. A forgotten wrapper cannot ship a
private read in public, because there are no wrappers (the `netlify-backend-local-first` skill).

| Route | Method | Path | Tier |
|---|---|---|---|
| health | GET | `/api/health` | public |
| formState | GET | `/api/forms/<key>/state` | public |
| formSubmit | POST | `/api/forms/<key>/submit` | public |
| formFile | POST | `/api/forms/<key>/files?q=<question>` | public |
| eventsPage | GET | `/api/events/<page id>` | public |
| eventCalendar | GET | `/api/calendar/<event>.ics` | public |
| moodRead | GET | `/api/mood` | public |
| moodTap | POST | `/api/mood` | public |
| authStart | GET | `/api/auth/start` | public |
| authCallback | GET, POST | `/api/auth/callback` | public |
| authSignOut | POST | `/api/auth/signout` | public |
| authStatus | GET | `/api/auth/status` | public |
| signinQuotes | GET | `/api/signin-quotes` | public |
| staffMe | GET | `/api/staff/me` | director |
| staffForms | GET | `/api/staff/forms` | director |
| staffSubmissions | GET | `/api/staff/forms/<key>/submissions` | director |
| formSwitch | POST | `/api/staff/forms/<key>/switch` | director |
| formSettings | POST | `/api/staff/forms/<key>/settings` | director |
| staffRetry | POST | `/api/staff/outbox/retry` | director |
| editSource | GET | `/api/staff/edit/source` | director |
| editHistory | GET | `/api/staff/edit/history?target=<target>` | director |
| editSave | POST | `/api/staff/edit/save` | director |
| editsFile | GET | `/api/staff/edits` | director |
| refresh | POST | `/api/staff/refresh` | director |
| pages | GET | `/api/staff/pages` | director |
| pagesChange | POST | `/api/staff/pages` | director |
| preview | GET | `/api/staff/preview/<page id>` | director |
| sections | GET | `/api/staff/sections/<page id>` | director |
| versions | GET | `/api/staff/versions` | director |
| restore | POST | `/api/staff/versions/<n>/restore` | director |
| staffAny | any | `/api/staff/…` | director |

- **public**: anyone. A POST must come from this site, and is rate-limited. Sign-in is public because it is how a
  session starts; its routes share a limit of 30 an hour per connection. `/api/auth/status` always answers 200, so
  the staff page can ask whether anyone is signed in without the browser logging a refusal for every visitor.
- **director**: someone signed in through Connect ("Staff sign-in", below). The tier proves a session; each route
  then checks its scope: `forms.read:<key>` (or `forms.read:*`) to read a form's answers, `forms.switch:<key>` (or
  `forms.switch:*`) to open and close a form, `site.edit` to change words, `site.publish` to download saved changes
  for a publish. Pages ("Pages: drafts, preview, restore", below) take `site.edit` for drafts and words and
  `site.publish` for anything that changes what visitors can reach. A super admin sets which tiers carry which scope in
  Connect (Admin > Website Forms, `adminSetPublicSitePermissions`); a super admin always has all of them. Without a session, `requireDirector()` answers 401 with `configured`, which tells `/staff/` whether
  signing in can work on this copy at all.

### What every request goes through

1. No path matches: 404 `not.found`. A path matches with the wrong method: 405.
2. A POST whose `Sec-Fetch-Site` is not `same-origin` or `none`, or whose `Origin` is another site: 403
   `origin.refused`. A request with neither header passes, and still meets the rate limit and validation.
3. The director tier: 401 without a session; 403 `staff.forbidden` without the route's scope.
4. Bodies: at most 64 KiB (413), JSON or URL-encoded only (415), valid JSON (400).
5. Errors: a known error answers with its own status and code; a missing database or salt answers 503
   `config.missing`; anything else 500 `server.error`. A request that wants JSON, or any `/api/staff` path, gets
   JSON; a browser form post gets an HTML page.

Every API response is `Cache-Control: no-store` with `nosniff`. API pages are `noindex` and carry no analytics.

### Form settings on the card

`/staff/` \u2192 **Website Forms**: each form's card is the only editor for its seven settings and its
Open/Close switch (the step-by-step Setup wizard retired on 3 December 2026; the card was already the
full editor, and the wizard wrote the same store). The card's Form Settings fold also carries what the
wizard showed around the fields: the caution for the form's kind, the receiving line (listed team and
destination), the note on what saving does not do, and a link to the form itself. A short guide above
the list, **Setting Up a Form for the First Time**, names the order the card's controls are used in; it
edits nothing. Settings save through `POST /api/staff/forms/:key/settings` and the switch through
`POST /api/staff/forms/:key/switch`, with the permission split the wizard enforced: dates and the Google
Form link and wording need `forms.switch:<key>`, and opening asks for the form key as its
confirmation. Shared `writeFormSettings` and `writeFormSwitch` operations commit each change on its own.
A stale settings version rejects a save as a conflict, and the fold reloads the current settings in
place, keeping typed entries. Cache clearing follows the commit; a purge failure reports saved data plus
the existing delay notice.

The wizard reads no submission answers and grants no permissions. Its receiving-team label comes from the source
workflow metadata and requires confirmation in Connect; it does not assign people. Receipts, backups and retry schedules
remain separate setup, not decorative controls in this wizard. Questions, historical definitions and eligibility rules
are unchanged. The public website uses its own small guided component, not the separate Connect app's runtime.

### Forms without JavaScript

A form posts as a plain HTML form, and every answer is a page:

| Outcome | Status | The person sees |
|---|---|---|
| Received | 200 | a thank-you with their reference |
| Closed while they were filling it in | 409 | the closed message, with their answers given back to keep |
| An answer is invalid | 422 | the form again with their answers and the errors; if the questions changed meanwhile, a notice saying so |
| Too many tries | 429 | the form again with their answers |

With JavaScript, `src/client/form.js` posts JSON and shows the same outcomes in place.

### Events between publishes

The initial page response and private preview read the current Connect event list for pages with refreshing blocks, so JavaScript is not required for schedule freshness. Resources and Wall retain their existing last-good behavior. An event read is held in a warm function for one minute; the API CDN holds it five minutes, browser zero. On failure the last successful public list is used, otherwise the build's list. A page containing stale source data is not cached; the event API failure answer is held thirty seconds.

The renderer and browser share the end-time classifier. At an explicit end instant, an event leaves upcoming cards and calendar lookup and can appear in recent events. Happening Now is editable. A missing end stays unknown; no duration is invented. Browser labels update every thirty seconds while visible, and Connect event blocks refresh every five minutes. Changes that would remove a focused action wait until focus leaves its row or section. Dates remain in America/Chicago. The existing day-based offset conversion still needs dedicated pre-transition/repeated-hour DST handling; ordinary afternoon dates and recess exclusions are covered.

### Current team profiles and alumni history

Connect team recognition is runtime-only. Production builds validate the export but serialize no people into HTML, sitemap, media copies or the server snapshot. Relevant page draws read the signed current export; when a read fails or does not answer in time, the draw serves the last-good roster kept in the publication store for up to 24 hours from its last successful read, presented as the roster with no out-of-date notice. A profile withdrawn in Connect can therefore remain visible during an outage, until the next successful read or the end of that 24-hour bound. Past the bound, or when no roster has ever been received, unavailable team data returns 503/no-store, including private preview. Current canonical profile routes win over aliases and legacy group catch-alls. Compatibility aliases accept only public team paths; one current eligible person must own an alias, and an ambiguous alias answers 404. A revision failure also returns a team 503 rather than publishing a partial revision. Preview composition/render failures preserve private no-store/noindex headers. The same-origin photo proxy accepts only the configured source origin and matching identity path, optional source version, no redirects, four approved raster types with magic bytes and a 4 MiB header/stream limit. Browser caching is zero; CDN caching is bounded at five minutes. An older version query may return the producer's current eligible upload; it is not a historical-photo guarantee. The unavailable team section offers Try Again. `test/team-live.test.mjs` is self-contained by default: synthetic complete and unfinished profiles have distinct identities separate from later runtime additions. It ignores files beside the repository. An explicitly set `CONNECT_TEAM_FIXTURE` selects a fresh actual-handler fictional export; an unreadable or malformed explicit file fails rather than silently replacing integration coverage. A paired integration run must provide that export and verify zero skipped cross-repository cases. A standalone clone keeps only that producer-specific case explicitly skipped.

Opening collages in Home, pagehead, eventhero and page-heading involve blocks expose all their photo sources immediately. Loading and fetch priority are independent: all opening photos are eager, with only the leading photo given high priority. Ordinary secondary blocks retain lazy loading. Existing srcsets, sizes, formats, focal rules and image bodies are unchanged. Home’s three circles share an entrance schedule; their separate drift durations/directions, Pause and reduced-motion behavior remain.

Directory and related portraits use normal browser priority. The current, non-stale directory response adds request-local preload hints for its actual opening group: two card positions on phones and four above the two-column breakpoint. Missing photos occupy positions; later groups never fill their vacancies. Hints use the same bounded ID/version URLs, are absent from production snapshots and unavailable/prototype responses, and never alter saved page objects. One observer activates every portrait in the viewport independently; speculative rows do not compete for the visible group’s bandwidth. Keyboard focus starts its destination immediately. No portrait waits for another request to succeed, fail or reach a deadline. Unsupported IntersectionObserver retains native lazy loading, and no-script SVG output stays unchanged. The main profile portrait remains eager/high. Completed photos reveal independently, with unchanged reserved geometry and clean initials on failure. A photo response carries an ETag over its validated content type and binary bytes. Conditional GET/HEAD can reuse browser-held bytes only after the current source and all validation succeed; changed bytes get a new tag, and missing/revoked/invalid sources keep their current no-store failure. Browser freshness remains zero and CDN freshness remains five minutes. This does not add a roster or source-photo cache. Local conditional-response checks do not establish Netlify CDN behavior.

Alumni history is disabled in `content/alumni-history.json` until an approved display subset is installed in the existing private publication store note `public-alumni-history`. There is no public Sheet endpoint or new Connect action. `ops/alumni-history.mjs <review.json> [--out=<private-file>]` validates/prepares a local subset, filters confirmed former/display-approved/non-current records, writes with mode 600 without overwrite, and refuses output in a Git tree (including through symlinks). It never uploads. The runtime validates that exact envelope again and projects names, approximate periods, titles and BSS/BSN provenance into native disclosure groups; private contact/research/status data are excluded. Production has no fixture roster or last-good history fallback. Approval and current-status checks are existing content requirements, not inferred from file names.

## Intake

`netlify/lib/intake.mjs`.

**Form Settings.** Each form card on `/staff/` offers start time, displayed deadline and stop time to its existing
`forms.switch:<key>` holder. Those switch fields are the only fields saved to `form_settings` here, with an
expected version and append-only `form_settings_history` in the same transaction. Title, introduction and
closed message are not saved to `form_settings`: they save to Connect through `saveStaffWords`
(`form-wording.mjs`), under Connect's own check of the form's `forms.switch:<key>` line, and are read back
through Connect's wording. An editor gains no submission counts, answers, retry or intake control. Settings
save immediately without a rebuild. A conflicting save returns 409 and keeps the browser's entries. Question
IDs, requiredness and policy sections are not changed by these controls. Presentation settings do not
renumber question definitions or replace historical answers.

Times are entered in America/Chicago and resolved with `chicagoInstant`: impossible wall times are rejected and a
repeated hour uses its earlier occurrence. Start is inclusive, stop exclusive. Manual Close always wins; manual Open
enables only the configured window. Blank bounds leave intake manual. The displayed deadline is informational:
the staff application labels it Priority Deadline and preserves rolling intake afterwards. The recommendation form
has its own displayed deadline, referenced by the staff instructions and required acknowledgment. A hard cutoff is
set independently with Stops Accepting. No current cycle dates are invented or opened by shipping this feature.
`currentForm()` applies settings to GET, submit, file upload, state and staff summaries. Dated pages (including form
badges) and state replies are no-store so an automatic transition cannot outlive a cached state. Saves/switches also
purge the existing form/page tags; a failed purge retains the existing visible lag warning.

**Which definition.** The shipped definition in `content/forms/` — the one source of a form's questions
since the December 2026 combine (`docs/FORM-SOURCE-RECONCILIATION-2026-12-03.md`). `form_versions` is the
archive of the versions a form has had, read only so a submission can be read against the questions it
answered (`definitionFor`); it no longer decides the live form. A definition that fails
`definitionProblems()` answers 503 `form.broken` rather than guess.

**Open or closed.** The switch row in `form_state` wins over the definition's own `state`. A form with no questions
is closed. The closed message comes from the switch row, else from the definition. Once a row exists, the launch
build's link to the Google Form (`elsewhere`, `launchForms()`) is dropped: a form a director closed says it is closed.

**The switch.** Open and Close on `/staff/`, for `forms.switch:<key>` (`formSwitch`, `POST /api/staff/forms/<key>/switch`,
JSON from this site only). Open must carry the form's key again as `confirm`, which the page sends only after its
second question; a form with no questions is refused (`switch.empty`). The row records the Connect id of whoever set
it. The page function draws every form a page shows (a `form` block, an `involve` door) from `currentForm()`, so the
switch is on the page with no deploy once the switch clears the CDN tags `page:<id>` of those pages and `form:<key>` of
`/api/forms/<key>/state`. If clearing fails, the server still goes by the switch at once and the reply says the pages
may lag up to 30 minutes. A review page's preview is drawn as built. Both applications ship
open, with a dated closure in each definition's intake window (`closesAt: 2026-12-18T23:59`); saved form
settings and the form switch take precedence over that shipped window and state. A prototype build gives each a preview page at `/forms/<key>/preview/` that checks
answers and sends nothing.

**A submission**, in order:

1. Closed: refused with `form.closed`.
2. The hidden `_website` field filled: a thank-you, and nothing stored.
3. Answers checked by `validateAnswers()`, the same code the browser runs. A file answer must name an upload
   for that question, not yet claimed, or it is refused as `file-missing`.
4. An idempotency key: the client's `_key`, or else a hash of the form, version, answers and the Chicago date.
   The same answers sent twice in a day are one submission.
5. One transaction:
   - the submission, with a reference like `WR-7K2M-QX9D` (a prefix, then eight characters of Crockford-style
     base32);
   - a `received` event;
   - its uploads claimed, and each file answer turned into its name, size and SHA-256 (never its bytes);
   - outbox rows `connect.ingest` and `sheets.backup`;
   - a `mail.receipt` row, **held** as `sender-unverified`, only when the form is not anonymous, its receipt is
     `on` and the person gave an email. No form has its receipt `on`.

A second identical submission returns the first one's reference.

**Files** (`netlify/lib/files.mjs`). A file question takes one PDF of at most 3 MB. The browser sends it to
`/api/forms/<key>/files` as soon as it is chosen, so a refusal is said at once: the form closed (409), not a file
question (404), not a PDF by type or by its first bytes (415), too big (413). All but the last two are decided
before a byte is read. The reply is an id; Send carries only that. Nothing serves a file back: there is no route out.
An upload nobody claimed is deleted after a day. Twenty uploads an hour per form per connection.

Delivery first requires Connect to acknowledge every saved file descriptor. The outbox then sends the claimed
upload bytes through signed `publicFormFilePiece` calls, at most 512 KiB per piece. A retry uses the same answer
and file ids, probes piece zero, and sends only the receiver's still-wanted pieces. No inner restart loop runs;
a refused/reset or interrupted file remains failed for the existing bounded retry. The receiver verifies the
assembled size, SHA-256 and PDF signature before confirming completion. Only after every attachment completes
does a claim-guarded transaction mark `connect.ingest` sent, stamp `uploads.delivered_at`, and record delivery.
Local bytes stay in their existing upload rows; this change adds no deletion or retention policy.

A delivery invocation shares a forty-second sending budget and caps each signed call to the remaining time.
Unstarted claimed rows are released for a later run. Historical answer-only sent rows with unstamped uploads
count as pending; an explicit Try again requeues only incomplete PDFs on forms that reader may retry. A form
read alone never retries them. Missing historical definitions fail rather than substituting another version's
questions. Receipts, backup, schedules, form switches and recruitment decisions remain separate activation steps.

**Rate limits.** Forms: 40 an hour per form per connection (`FORM_PER_HOUR`, `netlify/lib/router.mjs`). Mood: 30 an hour. Files: 20 an hour. The connection is an HMAC of the
address with `RATE_SALT`, cut to 32 characters. It is kept only in `rate_limits`, and windows older than a day are cleared at the next write. **No address is stored
with a submission.**

**Mood.** `netlify/lib/mood.mjs` adds one to a count for the day and the mood. Nothing records who tapped, and
nothing is sent to analytics.

## Staff sign-in and Connect

**Owner revision · 30 October 2026 — built and published the same day (`a78d13e`, WORK item 20).** What
this site does is in "This site's half" at the end of this section; the rules it follows are these. Connect GOOGLE-SIGNIN and `docs/signin-rebuild/SPEC.md`/`DECISIONS.md` queue common behavior for its
ordinary sign-in and credential-entry `public-sso.html`/`spill-sso.html` doors, sharing `sso-door.js`: one email field
plus Sign In launches Google when enabled, with hints for exact `wisc.edu`/`badgersupports.org`. An accessible logo
control reveals the ordinary password route for this visit; refresh/new visit resets it. Google off/missing
configuration restores passwords. This applies to sign-in logos, not this website's header or invitation/setup pages.

Connect verifies the signed identity, permitted hd/domain, email, audience, expiry and nonce; the entered and returned
addresses may differ only as approved addresses already attached to the same active existing person. Multiple
verified Google subjects may bind to that person, never another person. No new account, role or automatic alias.
Google-derived sessions skip password-only setup/change gates, including Connect public authorize/token/status
checks, while terms, current status and grants remain. Public still verifies state, nonce, signature, audience,
expiry, PKCE, allowed return and scopes on the server; authenticated provider/availability metadata prevents a
disabled Google route from being reused. Preserve existing freshness, scope narrowing and revocation boundaries.

Google authentication belongs on Connect: add no Google SDK/client or account/password store to this public site,
and keep its restrictive CSP. Queue removal of ordinary `/staff/` About Signing In help and the matching Connect
warning/help; consume the same optional quote list/switch owned in Connect Settings, never a local writable copy.
Bulk plain-text entries, safe rendering, one selection per page load stable while typing; off/empty/unavailable means
no quote/help and never blocks sign-in. No approved starter quotes. Future consumer anchors: `content/pages/staff.json`,
`src/render/blocks/staff.mjs`, `netlify/lib/staff.mjs`, `netlify/lib/connect.mjs` and `test/staff.test.mjs`.
The password-seeded rig below is password-flow evidence, not a Google test. The tests are stand-ins for Connect; Nicholas
reported a real Google round trip before Connect's Google switch went on (30 Oct 2026).

**This site's half (built 30 Oct 2026, local).** The help under the button is gone from `content/pages/staff.json` and
`blocks/staff.mjs` (its two fields with it). `GET /api/signin-quotes` (router, public, `no-store`) returns Connect's
`publicSigninQuotes` list, read by `signinQuotes()` in `connect.mjs` at most every five minutes and `[]` on any
failure; `staff.js` picks one per page load into `[data-staff-quote]` and shows it only beside the Sign in button.
`verifyAssertion()` returns the signed note's `method` (`password` when absent); `finishSignIn()` keeps it in
`staff_sessions.method` (migration 007); `sessionFrom()` sends it with each status check, so a Google-opened session
ends here once Connect's Google route is off. With `CONNECT_SESSION_STATUS` off nothing asks, and a Google-opened
session lasts its normal life: switching Google off in Connect does not reach this site until the flag is on.
Tests: `test/staff.test.mjs`, two tests named for Google and quotes.

**Signing in** (`netlify/lib/staff.mjs`). This site keeps no accounts, passwords or roster. `/api/auth/start` sets a
random state in a ten-minute cookie, keeps a PKCE verifier and nonce in `auth_starts`, and sends the browser to
Connect's `public-sso.html` with the state and the verifier's hash in the fragment. The director signs in there as
they always do. Connect's door sends them back to `/api/auth/callback` by a form POST carrying a one-time code and
the state in the body (a GET return with both in the query is still accepted); the state must match the cookie
and a start not yet used, and the code is traded server to server for a note Connect signs with `PUBLIC_SSO_SECRET`
(`connect.mjs`, `verifyAssertion()`). The note gives Connect's own id for the person, their first name (empty when
Connect's setting says not to share first names) and their scopes. A row in `staff_sessions`, keyed by a hash of the cookie, keeps it for **eight hours**. The callback then
redirects to the page Sign in was pressed on. On a GET return, Netlify puts the callback's query on that redirect, because it has none of its own
(read on the live site 2 Nov 2026; the local rig does the same, `ops/dev-server.mjs`, `netlifyLocation()`), so the page's inline
script takes `code` and `state` off the address in a browser that has just signed in, and leaves the rest. A POST return
carries no query, so nothing reaches the address. The cookies are
HttpOnly and `__Host-` on https; the session and hint cookies are `SameSite=Lax`, and the short state cookie is
`SameSite=None` on https, so it is sent on Connect's cross-site form POST return (H-C3). A third cookie, `bss_staff_hint`, says only that someone signed
in on this browser, so pages know to load the edit button; every staff call checks the real session. Signing out
ends this site's session only. **Reading answers lasts an hour from signing in** (built 24 Oct 2026); after that
the staff page asks for a fresh sign-in, while editing and publishing words last the eight hours. Someone switched
off in Connect cannot sign in again, and so loses the answers within the hour. "Staying signed in", below, has the
check that makes a session follow Connect within minutes once `CONNECT_SESSION_STATUS` is `on`.

**Handing a submission to Connect** (`deliver.mjs`). After a submission is saved and the reply sent, the function
sends due `connect.ingest` rows to Connect's Website Forms queue, signed with `PUBLIC_SITE_SERVICE_SECRET`. Since 25
Oct 2026 (built locally): a worker claims its rows in one statement (`006_outbox_claims`), so two instances never
send one row; a failed row waits 2, 4, 8, then 15 minutes at most; `runOutbox()` is called every 15 minutes by
the scheduled function in `netlify/functions/outbox.mjs` (schedule `*/15 * * * *`), so a due retry happens
within 30, and it reads when work is next due from a note outside the database, so an idle run never wakes it. Opening
`/staff/` only reads; it sends nothing (owner ruling, 24 Oct 2026). A failure backs off and is retried by the next
submission. **Send waiting answers now** on the staff page sends at once, and only the forms that reader may read, checked on the
server (`staffRetry()`, `router.mjs`): every form for `forms.read:*`, otherwise the forms named. Someone else's
waiting answers stay where they are. An anonymous form carries only what it asked, flagged anonymous (`ingestPayload()`). A form with files
adds a `files` list (question, id, name, size, SHA-256), and a column holding a confidential answer is marked
`confidential`. Each answer is sent as words ("1. Programs"); one chosen from options also comes in `optionIds`,
because labels can be edited. Connect's ingest drops all three extras today (Exchange `APPLICATION-FILES-HANDOVER`). `runOutbox()` sends
the kinds that are set up: `connect.ingest`, `mail.receipt`, `mail.notify`, rights mail and `sheets.backup`.

**The staff page** (`answers.mjs`) leaves out every question marked `confidential` (work study, commitments): the
form rules send those to Connect only, where who may read them is set.

**The edit button** (`edits.mjs`, `src/client/edit.js`). A signed-in person with `site.edit` sees **Edit text** at
the bottom right of any page. A change is a row in `content_edits`, the latest per place, with the words it
replaced. The shipped files stay the floor. Since 25 Oct 2026 (built locally, not deployed) a save publishes:
"Publishing a save", above. `/api/staff/edits?download=1` is the same words as a file a build can lay over the
files (`content/edits.json`); it needs `site.publish`. The file also records the floor each word
was saved against; a build that finds the files have changed the same word since refuses and names
both, rather than laying the saved word over the file change and losing it without a word.

**Trying it on a laptop.** `PORT=8901 node ops/dev-server.mjs --connect=http://127.0.0.1:8903` signs in and
delivers through a local Connect rig (`PORT=8903 node ops/dev.mjs --seed` in the intranet folder), with that rig's
demo keys. Three things the rig needs: open it at `127.0.0.1`, never `localhost`, or its same-site check fails;
the site must be on 8899 or 8901, the two returns it accepts; and its seeded account must change its password
before it may sign in anywhere else. A script calling the rig's `/api` must send an `Origin` header, or it is
refused. `../PUBLIC-SITE-SETUP-2026-10-20/` file 5 does all of this on a copy of Connect outside the synced
folder. **This is a local rig with demo keys and in-memory databases, not a live connection.**

### Staying signed in

**Source check, 30 Oct 2026: Connect's `publicSsoStatus` is in its production source (`860a37f`), not called live.** Its action is in
Connect's `netlify/actions/publicsite.mjs`; SIGNIN-PARITY progress records the 25 Oct implementation and fixture
checks. This site's half was built 24 Oct and stays off until `CONNECT_SESSION_STATUS=on`: `sessionFrom()` in
`staff.mjs`, `sessionStatus()` in `connect.mjs`, tests in `test/staff.test.mjs`. Published availability was not checked
here; the owner must verify Connect's live action before switching on this existing freshness feature (WORK item 20).

*History, 24 Oct:* this paragraph formerly said Connect had no action yet and its half was not written. That was
the then-current dependency, not a present claim. The protocol and flag-off behavior below remain; queued Google
provider changes are not implemented and do not prove production freshness.

**What this site sends.** Ten minutes after Connect last vouched for a session (`checked_at`), the next staff
request makes one call, signed as every other: `{ action: "publicSsoStatus", client: "badgersupports-public", sub,
nonce, method }`, where `sub` is Connect's id from the sign-in note, `method` is how that note's Connect session was
opened (30 Oct) and `nonce` is new for that call. It waits four seconds
at most, because a staff request is waiting on it.

**What Connect would answer.** `{ assertion, sig }`, as `publicSsoToken` does: a note signed with
`PUBLIC_SSO_SECRET`, with `v: 1`, `aud: "badgersupports-public"`, the same `sub`, the same `nonce`, an `exp` still
ahead, an `iat` no more than a minute ahead, a `name`, a `scopes` list and `active`. Unlike a sign-in note,
`active: false` is a good answer: it means switched off.

**What this site does with it.**
- Active: the session keeps only what both notes allow. A check can take a scope away and never adds one; a new
  scope needs a new sign-in. `scopes`, `name` and `checked_at` are written back.
- Switched off, or nothing left: the session row is deleted and the request is answered as signed out.
- No answer, or one that does not check out (signature, `sub`, nonce, audience, time): the session stays as it was
  until 30 minutes after Connect's last good answer. After that every staff call is answered as signed out, until
  Connect answers again. Nothing is let through on a guess.
- Flag off (today): no call. `forms.read:` scopes lapse an hour after sign-in; the router answers `auth.again` and
  the staff page offers a fresh sign-in. `site.edit` and `site.publish` last the eight hours.

**What this does not solve.** Until Connect ships the action and the owner sets the flag, someone switched off in
Connect keeps reading answers here for up to an hour, and editing and publishing words for up to eight. With the
flag on and no action in Connect, every session stops working half an hour after sign-in, so the flag goes on only
after Connect's half is published.

## Publishing a save (proposed, 25 Oct 2026; built locally in slices)

The owner's ruling of 24 Oct ("The platform", `DECISIONS.md`): a permitted save publishes; visitors see it within 30
minutes, in the HTML and in the feeds; editors get Refresh now; no deploy loop. The run of 24 Oct costed three ways
(`OVERNIGHT-RUN-2026-10-24.md`, "The editor") and proposed the second. This is that way, built on what is here.

**The published revision.** A save that passes its checks writes the word to `content_edits` and its history, as now,
in one transaction. Then the full set of saved words becomes the next **published revision**: one numbered JSON
document `{ n, at, edits }` in a small store outside the database (`netlify/lib/published.mjs`). Deployed, the store
is Netlify Blobs; locally and in the tests it is memory. A save never grants `site.publish` and approves no form
decision or bulk message. If the store cannot be written, the save is kept, the editor is told it is not on the site
yet, and Refresh now tries again.

**Pages.** A page function (`netlify/functions/pages.mjs`) answers every page address. It renders the page with the
build's own renderer from what the build wrote (`.build/server.json`, now carrying every page's blocks and data) with
the current revision laid over it, exactly as a build lays `content/edits.json`. With no saved words it gives the
build's page byte for byte. It never reads the database. If the revision or the render fails, it answers the
build's own file, held one minute, so a fault is never cached for long.

**Every cache, at most 30 minutes.**

| Layer | Holds | Bound |
|---|---|---|
| The page function's copy of the revision | none: read from the store at every draw | 0 |
| Netlify's CDN, page HTML | `Netlify-CDN-Cache-Control: public, durable, s-maxage=1500, stale-while-revalidate=300` | 30 min |
| The browser, page HTML | `Cache-Control: public, max-age=0, must-revalidate` | 0 |
| `/api/events/<page>` | five minutes, ten more while it refetches; the browser none (`max-age=0, must-revalidate`) | 15 min |
| `/api/calendar/<event>.ics` | the same | 15 min |
| Private and sign-in answers (`/api/staff/*`, `/api/auth/*`, forms) | `no-store` | never cached |

The cache key ignores every query string but `topic` and `return` (`Netlify-Vary: query=topic|return`) and no
cookie or header, so a visitor cannot ask past the cache. Each page is tagged `page` and `page:<id>`, and each page's
event answer `events` and `events:<id>`. A save of a word on one page clears `page:<id>` and `events:<id>` together,
because the page's script swaps its event blocks in from that answer, words and all; a shared word clears `page` and
`events`. No running copy of the function holds the revision between draws, so whichever copy draws a cleared page
draws it from the revision the store holds then. A copy that read the revision just before a publish can still answer
after the clearing; so every publish (a save, a pages change, a restore, Refresh now) clears the same tags again five
seconds later, after the reply (`clearTags` and `SECOND_CLEAR_MS` in `router.mjs`, through Netlify's `waitUntil`). A
draw that took longer than that pause is not covered. With no `waitUntil` (a local server, which has no CDN) there is no
second clearing. A form's switch clears once.

**Refresh now** (`POST /api/staff/refresh`): for a signed-in person holding `site.edit` or `site.publish`, checked on
the server; JSON only and same-origin, so a page elsewhere cannot send it; at most six an hour per person and one a
minute for the site. It publishes the revision again if the last write failed, makes every running copy drop the
Connect list it holds, and purges the tags `page` and `events`, twice as above. Each running copy holds Connect's list
up to a minute; Refresh now writes a new token beside the revision (`notes/events-forgotten`), and a copy whose list was
asked for under another token asks Connect again (`forgetEventsEverywhere` in `live-events.mjs`). When the token cannot
be read, a copy uses the list it holds. Deployed, the purge is Netlify's (`purgeCache` in `@netlify/functions`); locally
it is recorded, nothing more.

**What the editor sees.** The staff page says changes may take up to 30 minutes, and when the site last updated
(the revision's time), or that the last update failed and why. New text keys; the wording is a proposal.

**The feeds.** `/api/events` and `/api/calendar` render with the same revision's words.

**Every field.** A saved value need not be a word: links, library photos, icons, layout choices, on/off, numbers,
dates and the video are targets too, each checked by its kind (`src/shared/edits.mjs`, `valueProblem`) on save and
again when laid over a page. What stays out, and why: `research/EDITABLE-INVENTORY-2026-10-25.md`.

**Cost, modelled.** No database read on a page view. A page renders on a CDN miss: at most one per page per 25
minutes from the durable cache, about 58 × 58 = 3,400 a day, under 5 credits a month at 50 ms and 1 GB. Blobs is
listed in every plan, and Netlify's page on how credits work (read 31 Oct 2026) names no meter for it: the six are
production deploys, compute, AI inference, bandwidth, web requests and Forms. Reading the revision at every draw adds
that read's wait to the function's run time, which compute bills, on a CDN miss only. After a deploy, tagged pages may stay up to 30 minutes old, which is inside the bound.

**What it needs from the owner.** Two packages, exact-pinned (`@netlify/blobs`, `@netlify/functions`), the page
function's lines in `netlify.toml`, and one deploy. Until then a deployed save behaves as today: kept, not
published, and said so.

## Pages: drafts, preview, restore (item 16, 31 Oct 2026)

The owner's answer of 31 Oct: a draft is a **new page only**. A page made or copied on the staff page is hidden from
visitors until someone with `site.publish` puts it on; an edit to a live page still publishes on save. The rest of
this section is how that is built (`DECISIONS.md`, 31 Oct, has the routine calls and how to reverse each).

**One document, every version kept.** The page structure is one JSON document (`src/shared/structure.mjs`): each
page's state (`draft`, `live`, `retired`), a made page's whole JSON, a moved page's address and old addresses, a
retired page's destination, and the menu by entry id. Every change writes a new row of `site_structure` (migration
008); rows are never changed or deleted, and the newest is the structure now. A change names the version its tab
started from and is refused (409, with the version now) when another landed first.

**Published like a word.** A structure change publishes the next revision, which now carries the structure beside
the words (`sstamp`, `structure`; `published.mjs`). The page function lays it over the build's pages after the saved
words (`composeSite`), so a made page's words save with the edit button like any other, and nothing is read from the
database on a page view. Each change clears the tags `page` and `events`: the menu is on every page, and an address
that answered the 404 page may now be a page.

**Addresses.** A new address is one to four lower-case folders ending in `/`, in no reserved folder (`api`, `assets`,
`media`, `calendar`, `staff`, `forms`, …), and held by no page, old address or redirect line. A moved page's old
addresses answer a 301 to its new one in one step, with or without the final `/`, tagged `page` so the next change
clears them. A retired page's addresses answer a 301 to the page the publisher named, or the 404 page. An id is never
given twice: a retired page keeps its record. The home page, the 404 page, the staff page, and pages made from their
own records (rooms, people, form previews) cannot be copied, moved or retired here.

**The menu.** Stored by entry id, so a saved menu word follows its entry when the order changes. An entry the build
adds later and the document does not name keeps its place from the build. An entry whose page is a draft or retired
leaves the menu; one whose page moved follows it. An entry taken off stays listed under Off the Menu (the pages list's
`offMenu`, worked out when the structure is laid) until Put Back returns it to the end of its own group: the build's
group, or the group a made entry was put on the site in (`entries[id].group`, recorded from 31 Oct; one without it
goes to the top). A group taken off comes back with its entries that are off. An entry whose page is a draft, retired
or gone is not offered. Put Back changes the list in the browser; Save the Menu publishes it, as Take Off does.

**Preview.** `GET /api/staff/preview/<page id>` draws a page as it will be once published, drafts included, from the
saved words and the structure now: `no-store`, `noindex`, and framed only by this site (`frame-ancestors 'self'`). The
staff page shows it in a frame at 1280 and 390 px, scaled to fit.

**Restore.** `GET /api/staff/versions` lists the newest 50 published revisions (all are kept in the store) and a token
naming the structure version and newest saved word. `POST /api/staff/versions/<n>/restore` (`site.publish`) saves each
place whose words differ again, with its history row, and writes the revision's structure as the newest, in one
transaction; a page made since that revision is retired, not dropped. It is refused when the token is stale.

**Put Back.** A retired page's card offers Put Back (`putBack`), which changes that page's state and nothing else, so
every change made since it was retired stays; Restore brings back a whole revision and undoes them. The page returns to
the state it was retired from (`retiredFrom`, recorded by Retire). A record that does not say, because it was retired
before Put Back existed or by a restore, returns a build page live and a page made here as a draft. Its addresses were
held while it was retired, so no other page can have taken them; they show it again, its retired destination
(`retiredTo`) is dropped, and its menu entry, which was left in the stored menu, is drawn again. Back on the site is a
publisher's; back as a draft, an editor's. The list gives each retired page's `back`, so the card offers the button only
to someone who may press it, and asks first, as Retire does.

**Limits.** Found in the code, not seen live: a page made here is not in `sitemap.xml` until the next build, and a
retired one stays there until then. A made page's event sections are drawn when the page is drawn, not refreshed
between draws (`/api/events/<page>` knows the build's pages only). If the revision cannot be read, a made page's
address answers the 404 page, because the build's fallback files do not hold it. A structure change shares item 8's
window: a copy of the page function still holding the old revision for its minute can draw the old structure into
the cache after the purge.

### Sections within a page (item 15, first slice, 31 Oct 2026)

A page's sections are part of the same structure document: its record holds the sections made here (`made`), the full
order with retired ones in it (`order`), and the retired ones (`retired`). Changes go through `POST /api/staff/pages`
with the actions `sectionAdd`, `sectionCopy`, `sectionOrder`, `sectionRetire` and `sectionBack`, so each one names the
version its tab started from, writes a new row of `site_structure`, publishes the next revision and clears `page` and
`events`, as a page change does. `GET /api/staff/sections/<page id>` lists a page's sections in order and its retired ones.

**The rules** (`src/shared/structure.mjs`): a copy goes right after its original, with new ids for itself and for every
id inside it and no anchor carried over, so no id appears on the page twice; only a section drawn from its own words
alone (a block declaring no data source and no script) is copied. A new section is a Text section, its heading and
words checked as a saved word is; it goes after the section chosen, never before the page's opening. The opening (a
page head, hero or event hero) keeps its place and is not copied or retired. A section a link on the site lands on
(its anchor, or an id inside it, from the same page or another) is not retired while that link stands. A retired
section keeps its record and its place: Put back returns it after the section it followed when it went. A block the
build adds later keeps its place from the build. The 404 page and the staff page keep their sections.

**Words.** Made sections join the page before the saved words are laid (`composeSite`), so their words save with the
edit button; the order and retiring come after the words, so a retired section's saved words stay valid and come back
with it. The edit button's list for a page (`editSource`) leaves out a retired section's words, and Put back returns
them to it. Restoring a published revision brings its sections back as they were; a section made since stays listed as
retired, so its id and history are never given to another.

**Who.** `site.edit` adds, copies, reorders and puts back; retiring a section from a live page takes `site.publish`,
as retiring the page does; on a draft, `site.edit` retires.

**On a phone.** Under 40rem a section's name takes its own line and its buttons share the line below, each at least
44 px wide, no label broken.

**Limits.** A save already open on a retired section's words is still taken, and shows when the section is put back.
The edits file a build downloads leaves out made sections' words, as it leaves out made pages'. A section change shares
item 8's one-minute window, as a page change does.

### Site settings (item 15, third slice, 31 Oct 2026)

The site's **name**, **search description** and **accessibility email** change live on the staff page, under Site
Settings, for someone with `site.publish` (draft or not; the server is the gate, and the part is drawn only for them).
The addresses (`origin`, `liveOrigin`, `connectOrigin`) and the language (`lang`) stay a change in `content/site.json`;
any other field is refused (422 `settings.field`). The routine calls and how to reverse each: `DECISIONS.md`, 31 Oct,
"the site's settings".

**Stored and published like a page change.** The settings are part of the structure document (`settings: { name,
description, accessibilityEmail }`, only the keys a publisher saved; one left out keeps the file's value). The three
are saved as one change, the action `settings` through `POST /api/staff/pages`: it names the version its tab started
from (409 when stale), writes a new row of `site_structure`, publishes the next revision and clears `page` and
`events`, since every page's title and footer change. Restoring a published revision brings back its settings, and
one from before any setting brings back the file's. `composeSite` lays them over the build's site (`laySettings`),
keeping the build's own name and address as `site.built` for the two rules below; the pages the API draws itself (a
no-script form reply, the mood reply, a sign-in failure, the error page) lay them from the published revision, or
draw the file's when it cannot be read.

**A stale tab.** A settings change refused as stale (409) carries the version now and the three settings as saved at
it (`site`). The staff page keeps what was typed, shows under each field whose saved value differs from what the fields
started with "Saved since you opened this page: …" ("(none)" for an empty one), and says someone saved settings
since; only then does the part's own token move to that version, so Save Settings again replaces theirs knowingly and,
landing, clears the lines. The part's token is its own, beside the pages part's: a list drawn again moves it only when
its settings are the ones the token stands for, and a 409 with nothing new to show (another part's change) is sent
again once.

**Checks** (`src/shared/structure.mjs`): the name as a page title is checked, at most 60 characters and without "—",
the dash that joins it to a title (`settings.name`); the description as a page's (`settings.description`; it may be
empty, and the home page then draws none); the email one address shaped like `name@example.org`, lower-cased, at most 254
characters (`settings.email`). A saved value is checked again when it is laid; one that fails keeps the file's.

**How each takes effect.** A page's title is stored without the name, in its file, in a page made on the staff page
and in the text keys that build titles (rooms, people, form previews). `pageTitle()` (`src/render/layout.mjs`) adds the
name when the page is drawn: first on the home page ("Badger Supports — peer support at UW–Madison"), last on every
other ("Our Team — Badger Supports"). A title that still carries " — " and the build's name or the current one (a page
made on the staff page before this, or a title line saved with the edit button) has it taken off first, so the name is
drawn once. The home page draws the site's description, not one of its own; a page made on the staff page starts with
it. The footer's accessibility line draws its words with the build's address (or the current one) replaced by the
setting's, linked; words holding neither are drawn with the address linked after them.

**Limits.** Found in the code, not seen live. The header's wordmark ("badger supports") and every other line that names
the site (`footer.socialLabel`, `hero.photosLabel`, `team.pageDescription`, `media.linkAlt`, the support line and the
footer's affiliation line, page words) stay words for the edit button; a calendar file's `PRODID` names the site as
written. Five page files hold the accessibility address in their own words or links; those stay words and links too. A
change of name is in a page's title once the page is drawn again, so a page the CDN holds keeps the old title up to
30 minutes; a settings change shares item 8's one-minute window, as a page change does. Search engines read a new
description when they next crawl the home page. The edits file a build downloads does not carry the settings (they live
in the published revision, as made pages do), so when the revision cannot be read a page is the build's own file, with
the file's name, description and address.

### Rooms (item 15, fourth slice, 31 Oct 2026)

A publisher (`site.publish`) changes each room's **words and photos** on the staff page, under Rooms: its name, short
name, building, where in the building, address and note, and each step's words and photo. Adding or taking down a
room, its id, aliases, published flag, links, kind, its own photo and arrival photo, and the number and order of its
steps stay a change in `content/places/`. The routine calls and how to reverse each: `DECISIONS.md`, 31 Oct, "rooms'
words and photos".

**Stored and published like a page change.** The structure document holds `rooms: { "<room id>": { name?, short?,
building?, where?, address?, note?, steps?: { "<step id>": { text?, photo? } } } }`, only what was saved. A change is the
action `room` through `POST /api/staff/pages`, carrying the room, the fields that differ from the room as last known
saved, and the version its tab started from: refused 409 when stale, with the room as saved at the version now
(`room`), shown on the staff page under each field that differs from what the form opened with ("Saved since you opened
this page: …"), as Site Settings does; otherwise a new row of `site_structure`, the next revision published, and `page`
and `events` cleared, since a room's words show on its page, on the list of rooms and on every event held there.
Restoring a published revision brings back its rooms' words. `GET /api/staff/rooms` lists every room as drawn now, the
version, the library photos a step may show (each with a small picture) and each word's limit.

**Checks** (`src/shared/structure.mjs`): each word as a saved page word is (not empty, no markup, not a link), the name
and the building at most 80 characters, the short name 60, where in the building 120, the address 200, the note and a
step's words 600; a step's photo a library photo (the edit button's photo check) or none. A room the files do not hold
(`room.unknown`), a step it does not have (`room.step`) and any other field, a step order among them (`room.field`), are
refused 422. A saved value is checked again when it is laid; one that fails keeps the file's.

**Who reads a room, and how each gets the saved words.** `layRooms()` lays them over the room records before anything
draws a room. The page function (`composeSite`) lays them for the room pages' titles and descriptions
(`placePages`), the blocks that draw a room (`data.places`: a room's page, the list of rooms, the Hub's directions on
the peer support groups page) and the room names event lists carry (`data.events.places`, with
`withRoomPlaces()`: event cards and the week's drop-in room); the staff page's preview draws through it too. The event
answer (`/api/events/<page>`) and the calendar file (`/api/calendar/<event>.ics`) lay them from the published site
(`siteNow`). The build reads `content/places/` itself and never lays a revision, so with nothing saved every page is
the build's (`rooms-build-identity`). Connect's event feed matches rooms by its own words in `content/connect-feed.json`
and their ids, never their names, so a renamed room keeps its events.

**Limits.** Found in the code, not seen live. The calendar files a fixture build writes (`/calendar/<event>.ics`, the
prototype only) keep the files' words; a site built from Connect links `/api/calendar`, which follows a saved room. When
the revision cannot be read, a page is the build's own file with the files' words. A room's note can be added or
changed, not emptied (an empty word is refused); a step's photo can be taken off. The step photo's shape is the
photo's own (`.dir-steps .photo img`), so a map is never cropped. A room's words in the CDN can be up to 30 minutes old,
and a room change shares item 8's one-minute window, as a page change does.

## Crawlers and abuse (25 Oct 2026, cloud run §6)

**What limits each public route** (`netlify/lib/http.mjs`, `router.mjs`):

| Route | Before any database work | Budget |
|---|---|---|
| any | a path and method that match a route, else 404/405; a POST from another site refused | — |
| form send | body ≤ 64 KiB, JSON or URL-encoded | 40 an hour per form per address (was 10: a class behind one campus address was refused from the 11th) |
| file upload | type and declared length checked first; reading stops at 3 MB | 20 an hour per form per address |
| form state | no query string | none; the CDN holds it a minute, so a burst does not wake the database |
| events, calendar | no query string; never the database | CDN five minutes |
| mood | body checked | 30 an hour per address |
| sign-in start and return | — | 30 an hour per address, its own budget |
| pages | the page function never reads the database; one cache key per page | CDN 30 minutes |

**Whose address.** Only the platform's: Netlify gives the function `context.ip`. A forwarding header, a user agent,
a `From` address or an email in a form buys nothing; with no address, all requests count as one. Counters keep a
keyed hash of the address, never the address. A refusal is 429 with `Retry-After` and `{"ok":false,"error":"rate.limited"}`.

**Crawlers.** `robots.txt` asks for a working email in the HTTP `From` header and points at `/crawlers/`, which says
the same and that the address is taken as given, never as proof. It disallows only `/staff/` and `/api/`, and
names no other private address; the sitemap lists every indexable page. robots.txt is a request, not access
control (RFC 9309 §3): every private answer is refused on the server.

**Not collected: the `From` contact.** Recording it would mean writing something for page requests, which today
write nothing and wake no database, or reading Netlify's request logs, whose export is not available to this
project as far as could be read (unverified: it needs the Netlify UI). So the policy asks, and nothing records.

**Netlify's own rate limiting, proposed, not enabled.** Netlify offers code-based rate limits on functions (plan
limits apply; unverified for this team). The smallest useful rule, for the owner to add to `netlify/functions/api.mjs`'s
`config` after reading the plan's entitlement (the property names are as remembered from Netlify's docs, which
could not be read from the cloud session: check them first):

```js
rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
```

Checklist: read the plan's rate-limit entitlement in the Netlify UI; add the line; deploy; read the deploy's rule
validation; send a short burst from one address and see 429; watch a week of logs for real visitors refused.
Rollback: remove the line and deploy. The site's own limits above stay either way.

## What Netlify already includes (25 Oct 2026, cloud run §8; a map, nothing switched on)

Read from this repository and from the prices already recorded under "Cost" (`How credits work`). Netlify's
documentation and the project's UI could not be read from the cloud session, so anything that needs them says so.
**Used** = in this repository's configuration or code; **built locally** = code here, not deployed; **available** =
the platform offers it and nothing here uses it; **unknown** = needs the Netlify UI.

| Capability | State | Evidence | Cost, as recorded |
|---|---|---|---|
| Search and filtering | used: the resources page filters in the browser; the search page searches the pages in the browser (item 39, slice 39-A) | `src/client/resources.js`, `src/client/search.js` | none |
| Static search over the pages | built (item 39, slice 39-A, approved by the owner 11 Nov 2026): an index of the public pages and their words, written at build time to `search-index.json`, matched in the visitor's browser; noindex pages (staff, the 404) stay out | `ops/build.mjs` (`searchIndex`), `src/render/blocks/sitesearch.mjs` | none beyond bandwidth |
| Events and calendar files | used: from Connect at build, refreshed between publishes | `ops/connect-feed.mjs`, `netlify/lib/live-events.mjs` | functions, CDN-held |
| Campus events feeds (item 41) | built (approved 11 Nov 2026): UW–Madison Events and the Wisconsin Union's full feed read at build and again between publishes by `GET /api/campus-events`; a failed read keeps the last good list; Badger Supports programs join from Connect's list. Owning role: Programs directorate checks the explorer monthly; the interest mapping is `content/explore/interests.json` | `ops/campus-feed.mjs`, `netlify/lib/campus-events.mjs`, `docs/research/EXPLORE-FEEDS-VERIFICATION-2026-11-11.md` | functions, CDN-held; the feeds are free |
| Bus route topology (item 45) | built (approved 11 Nov 2026): Madison Metro GTFS reduced to route→stop topology at `content/transit/topology.json`; classification runs in `POST /api/bus-routes`; addresses are placed by `GET /api/geocode` through OpenStreetMap Nominatim and never kept. Owning role: Programs directorate reruns `node ops/transit-build.mjs` each Metro schedule period — the topology file names the feed's end date, and past it the data is stale | `ops/transit.mjs`, `ops/transit-build.mjs`, `netlify/lib/transit.mjs`, `docs/research/EXPLORE-TRANSIT-VERIFICATION-2026-11-11.md` | functions per comparison; the data is free under Metro's licence |
| Waitlists, sign-ups | Connect's, not this site's | `DECISIONS.md`, one owner per fact | — |
| Staff self-service | used: sign-in through Connect, the staff page, the editor | `netlify/lib/staff.mjs`, `edits.mjs` | database while staff use it |
| Forms | used: the custom intake, authoritative | `netlify/lib/intake.mjs` | database wake per form page and send |
| Netlify Forms | available, not used; a pilot is proposed below | — | form submissions 0 credits; the posting function's time |
| Publishing | built locally: a save is the published revision | "Publishing a save" | Blobs (no meter of its own), function on a CDN miss |
| Approvals | Connect's (decisions, bulk mail) | `COMMUNICATIONS.md` | — |
| Web Analytics | reported on by the owner (24 Oct); scope and billing **unknown**, needs the UI | `WORK.md` item 22 | unknown |
| Rate limits, firewall | available, not enabled; proposed rule and checklist under "Crawlers and abuse"; plan entitlement **unknown** | — | unknown |
| Deploy previews | available; not used by the laptop publish | `netlify.toml` | 0 credits |
| Rollback | available in the UI | — | 0 credits |
| Headers and cache rules | used: `_headers`, `_redirects`, `Netlify-CDN-Cache-Control`, cache tags | `ops/build.mjs`, `netlify/lib/pages.mjs` | none |
| Secret scanning | Netlify's runs in Netlify builds; this site builds on the laptop through the CLI, so whether it runs is **unknown**; this run searched the tree and history by hand (run log §7) | — | none |
| Edge Functions | available, not used: no request needs filtering before the CDN | — | metered |
| Identity | not used; staff identity is Connect's (owner). Whether Netlify Identity is still offered is **unknown** here | `DECISIONS.md` §1 | — |
| Blobs | built locally as the revision store and the outbox's note | `netlify/lib/published.mjs` | **unknown** whether reads draw credits |
| Scheduled functions | built locally, not registered: the outbox runner | `netlify/lib/deliver.mjs`, `COMMUNICATIONS.md` | function time; database only when work is due |
| Observability | used read-only by an earlier run (requests, function runs) | `ARCHITECTURE.md`, "Cost" | none |
| Extensions | none installed; one local build plugin, the migrations guard | `netlify.toml` | — |

**Netlify Forms: a proposal at most.** The custom intake stays the one record. If the owner wants a second, lower
risk trail, the smallest pilot is a metadata-only envelope for the anonymous programming feedback: the outbox
(not the browser) posts `{ ref, form, receivedAt }` to a fixed Netlify form, with no answers, and Netlify's own
notifications off. It records that a submission arrived, not what it said, so it cannot restore an answer; and it
shares Netlify's failures. Recommended: not now.

**Lighthouse, local only** (mobile, the local rig, photos as grey stand-ins, no compression, so speed figures are
indicative): accessibility 99–100, best practices 100, SEO 69 on every page only because the prototype is `noindex`
on purpose; performance 72 (home), 85 (resources), 92 (craft nights), 94 (workshop request). The audits name one
shared stylesheet blocking first paint (73–88 KB unused on a page) and, on the home page, 670 ms of blocking script.
Findings for the owner's design review, not changed here.

## The database

### One seam, two engines

`createAdapter()` in `netlify/lib/db.mjs` picks:

| When | Engine | Migrations |
|---|---|---|
| `LOCAL_DB=pglite` (the dev server and every test) | PGlite, Postgres compiled to WebAssembly, in-process; in memory, or in `LOCAL_DB_DIR` | applied on boot |
| `NETLIFY_DB_URL` or `NETLIFY_DATABASE_URL` set | `@netlify/database` | applied by Netlify Database on deploy; the function never runs them |
| neither | none | every API call answers 503 `config.missing` (`test/intake.test.mjs`) |

Above the seam the code is the same, so a passing local run is evidence about production rather than about a test
double. Each test suite gets a fresh PGlite, so one suite's rate limits never fail the next.

`tx()` retries a transaction up to three times on a serialization failure or deadlock. Nothing that leaves the
database (mail, a fetch) happens inside one. That is what the outbox is for.

### Migrations

Numbered folders, `netlify/database/migrations/<NNN_name>/migration.sql`, the layout Badger SPILL uses. Each is
idempotent, and `bss_migrations` records which ran. An applied migration is never edited, its comments included, so a
comment in one describes the day it was written: `001_intake`'s worker "not built in slice 1" is `netlify/lib/deliver.mjs`.
`001_intake`:

| Table | Holds |
|---|---|
| `form_state` | the on/off switch per form, its closed message, and who changed it |
| `form_versions` | archived definitions, by form and version — the versions a form has had, kept so submissions stay readable; the shipped file alone decides the live form |
| `form_settings` / `form_settings_history` | current per-form presentation/window and append-only successful changes |
| `submissions` | reference, form, version shown and version submitted, answers, anonymous flag, status (`new`, `in_review`, `done`, `spam`, `withdrawn`). Nothing that identifies the sender's connection |
| `submission_events` | what happened to a submission, by whom (an opaque Connect id) |
| `outbox` | work that leaves the site: kind, a unique dedupe key, state (`pending`, `held`, `sent`, `failed`, `cancelled`), attempts, next try, last error |
| `mood_daily` | a count per day per mood |
| `rate_limits` | a count per bucket per window |

`002_staff`:

| Table | Holds |
|---|---|
| `auth_starts` | a sign-in gone to Connect and not yet back, keyed by a hash of its state; used once, ten minutes |
| `staff_sessions` | a signed-in person, keyed by a hash of the cookie: Connect's id, first name, scopes, expiry, and `checked_at` (from `004_session_check`) |
| `content_edits` | a word changed with the edit button: place, words, the words replaced, who and when |

`003_files`:

| Table | Holds |
|---|---|
| `uploads` | one PDF: its id, form, question, name, size (1 byte to 3 MB), SHA-256 and bytes; the submission that claimed it, when, and when Connect confirmed it |

`006_outbox_claims` (built 25 Oct 2026, cloud run; applied by the next deploy):

| Table | Holds |
|---|---|
| `outbox` | adds `claim_until` and `claim_token`: the worker sending a row, and until when; another worker skips it (`netlify/lib/deliver.mjs`, `claim()`) |

`004_session_check` (built 24 Oct 2026):

| Table | Holds |
|---|---|
| `staff_sessions` | adds `checked_at`: when Connect last vouched for the session's scopes, at sign-in or at its latest status answer. A row from before has none and counts from `created_at` |

**The migrations guard** (`netlify/plugins/migrations-guard`, Badger SPILL's, run from `netlify.toml`). Netlify
applies only the migrations a deploy carries, and a deploy carries only what its "Netlify Database setup" step copied
into `.netlify/internal/db/migrations`. On 16 October 2026 three of Badger SPILL's builds skipped that step and
published code ahead of the database. Here the build runs on the laptop, through Netlify's command line, and the step
ran on both publishes (the logs of 20 and 23 October, `~/Builds/badgersupports-live-*.log`, list `001_intake` and
`002_staff`). The guard checks it every time: after the build, any migration not copied, or copied with different
SQL, stops the deploy before it publishes, and the site online stays as it was. Measured 23 October against the
23 October build folder: it passes, and with `003_files` added and not copied it stops naming it
(`test/migrations-guard.test.mjs`). Publishes from 23 October on carry `003_files`; the next carries
`004_session_check` as well, and the guard checks both the same way.

## Delivery and release state

The candidate implementation has local/fixture verification; publication and live confirmation are separate.

| Piece | Candidate behavior | Still to verify or enable |
|---|---|---|
| Connect integration | Signed public team, Wall, events and resources use the existing service contract | Real deployed consumer, current credentials/configuration and effective public data |
| Public catalogues | Team, resources and moderated Wall notes refresh between publishes; source reads are held one minute; pages hold at most 25 minutes plus that minute | Actual CDN/function behavior after the authorized release |
| Team profiles | Current published fields drive listing and individual routes; missing optional details do not suppress a valid identity; no private fields or static photo copies | Connect's producer still excludes some incomplete profiles; companion Exchange request |
| Profile photos | Same-origin bounded proxy checks eligibility and the exact Connect photo path, refuses redirects, and refreshes its source bucket each minute | Real photo upload/change/withdrawal and source/CDN behavior |
| Outages | Last-good catalogues use the existing publication store; personal recognition/notes expire after 30 minutes; stale personal HTML is never cached anew | Store outages and eligibility changes on real hosting; no immutable personal-page fallback |
| Events | Current read uses last-good persisted public events on failure, falling back to build only if no successful read exists | Deployed cold-instance behavior |
| Editor | Permissioned saves, history, Restore, pages, sections, settings and rooms are implemented; static cards remain copyable | Current live grants and end-to-end saved overrides |
| Resource reports | Definitions retain consumer-required IDs/types/visibility; empty catalogues keep resource-specific forms closed | Owner-controlled form opening and actual Connect delivery |
| Wall form | Closed, anonymous, note only, maximum 280 characters; no receipt; Connect moderates | Connect switch-grant registration, owner opening, and live delivery; existing backup policy remains |
| Receipts and backup | Existing machinery remains, with no new sender or subscription | Configured sender, workbook/account and schedule under the existing release rules |
| Privacy/cutover | Existing policy draft remains a draft | Required review and Nicholas's separate domain-switch instruction |

Public catalogues use `netlify/lib/live-content.mjs`; editorial composition stays in `pages.mjs` and
`src/render/site.mjs`. Shared data never becomes editable roster/profile values in this site's source. A published
editorial revision cannot substitute private account fields. Source failure, successful empty export and expired
personal fallback are different states. Effective remote behavior is not established by these local tests.

**Submission ownership.** This site owns its submission rows, and hands Connect a copy through the outbox.
Connect's copy is what the team works from. Nothing here copies Connect's roster (`../../MASTER-PROMPT.md` §5).

## Explore Campus tools (items 40–45; runbook for 42, 43, 44)

Three of the Explore Campus tools read data this site does not own, and each has one owner
of its content and one refresh path. Nothing in this section is live until the redesign and
Explore branches merge and Nicholas publishes; the Explore hub at `/explore/` belongs to
item 40, and the tools below link to it.

**Resource cards and their source (item 42, EXPLORE-C).** A record in the resource library
may carry a `source` object: `{ kind: "kb" | "badger-supports", publisher, url, status,
reviewedAt (YYYY-MM-DD), reviewedBy (role, never a name) }`. The renderer
(`src/render/blocks/resources.mjs`, `resourceVisible`) draws a card only when the record
carries no source at all — today's editorially held records — or its source is approved;
an outside record awaiting review never reaches the page, and the announced count is the
shown count. A sourced card links to the official page and ends with its source line:
publisher and last-reviewed date. The field contract for Connect's side (EXPLORE-X) is in
the Exchange note `PUBLIC-EXPLORE-RESOURCE-SOURCE-2026-11-11.md`; Connect owns approval,
this site only renders the outcome.

**Academic Support Navigator (item 44, EXPLORE-G).** The question tree is content
(`content/pages/explore-academic-support.json`, the `navigator` block's `navsteps` field),
drawn by `src/render/blocks/navigator.mjs`. The build refuses a tree that does not join up
(every step reachable from the first, every step able to reach an answer, exactly one way
onward per answer) or an answer naming a resource the library does not hold and show.
Student staff own the tree: changing a question or an answer is a content edit, and the
gate re-checks it. The library holds no general academic-advising record today; the tree
sends a student only to services the library holds, and its first screen says the tool is
not academic advising.

**Discover Classes by Interest (item 43, EXPLORE-F).** Offerings come from UW Course
Search, the university's official listings; the evidence and the terms finding are in
`docs/research/COURSE-SEARCH-API-2026-11-11.md`. Refresh is a run, not an edit: from the
site folder, `node ops/courses.mjs` re-reads the current, upcoming and most recent served
terms, keeps the courses the interest mapping (`content/courses.json`) claims that had
published sections, and rewrites `content/fixtures/courses.json`. Any failure stops the
run and leaves the last good data file untouched; a successful run is committed with the
site like any other content change. Whoever runs it owns the refresh cadence (once a term
is enough; the data changes when terms are published). The interest mapping is content
owned by student staff and names its sources in the research note. The data file first
shipped flagged as a verification sample; the owner accepted the API note on 11 Nov 2026
and on 12 Nov 2026 ruled that Registrar permission need not be sought, so the pull writes
the file without the flag and the tool is live.

## Photos at build time

Each photo is encoded at build time and served from this site (`DESIGN.md`, "Photos").

- **Built on the laptop** (owner, 20 Oct 2026). Library originals live in the gitignored `local/media-originals/`.
  23 of the 34 come from the shared Drive and have no address the build can fetch, so a release is built on the
  laptop. A build anywhere else stops before encoding and lists every missing original (`ops/media.mjs`;
  `DESIGN.md`, "Building away from the laptop").
- A photo given by link is fetched on every build on a fresh machine, with a 25 MB ceiling and a 30-second
  timeout.
- **Production fetches from a fixed list of hosts** (built 23 Oct 2026): Google Drive and the organisation's own
  sites (`PHOTO_HOSTS`, `src/render/media.mjs`), every redirect checked against the same list (`DESIGN.md`).

## Environment

| Variable | Needed for | Without it |
|---|---|---|
| `NETLIFY_DB_URL` or `NETLIFY_DATABASE_URL` | the database when deployed | 503 `config.missing` |
| `RATE_SALT` | rate limits when deployed | 503 `config.missing` on every rate-limited request |
| `CONNECT_URL` | sign-in and delivery: Connect's origin | sign-in says "not set up"; submissions wait in the outbox |
| `PUBLIC_SITE_SERVICE_KEY_ID`, `PUBLIC_SITE_SERVICE_SECRET` | signing calls to Connect; the pair Connect lists in its `PUBLIC_SITE_SERVICE_KEYS` | as above |
| `PUBLIC_SSO_SECRET` | checking Connect's sign-in note; the same value Connect signs with | as above |
| `CONNECT_SESSION_STATUS` | `on` turns on the status check, Connect's `publicSsoStatus` ("Staying signed in") | reading answers lasts an hour from signing in |
| `RECEIPT_SENDER` | the verified sender of receipts, an `@badgersupports.org` address; set by the owner once Connect's mail path accepts it (`publicReceipt`, proposed) | receipts stay held as `sender-unverified` |
| `BACKUP_SPREADSHEET_ID`, `GOOGLE_SERVICE_ACCOUNT` | the directors' backup workbook and the service account it is shared with (`netlify/lib/backup.mjs`) | backup rows wait |
| `BACKUP_CONFIDENTIAL` | `include` puts confidential answers in the workbook | they are left out (the default, a question for the owner) |
| `LOCAL_DB`, `LOCAL_DB_DIR` | the local rig and tests only | — |

Which of these production has is read in Netlify (Project configuration, Environment variables), never written here:
this table says what each one does. Set values never go in a file here.

## Cost

**Read from Netlify on 20 and 23 Oct 2026**, with the Netlify connector and Netlify's billing pages. The team is
on Pro, 3,000 credits a month, and **three projects draw on them**: this site, `badgerspill` (badgerspill.org) and
`badger-supports-intranet` (home.badgersupports.org). Running out pauses all three until the next period or a
purchase. Auto recharge is off unless a Team Owner turns it on; Pro can buy 1,500 credits for $10, and bought
credits roll over ([Credit-based pricing plans](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/),
[How credits work](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/)).

| Meter | Credits | Source |
|---|---|---|
| Production deploy | 15 each | How credits work |
| Deploy preview, branch deploy, failed deploy, rollback | 0 | How credits work |
| Bandwidth, web and database | 20 a GB | How credits work |
| Web requests | 2 per 10,000 | How credits work |
| Function compute | 10 a GB-hour (run time × memory) | How credits work |
| Database compute | 10 a compute-unit-hour while awake, at least 1 CU; auto-scale 1 to 4 CU by default | [Database billing](https://docs.netlify.com/build/data-and-storage/netlify-database/billing-and-usage/) |
| Form submissions, build minutes | 0 | How credits work |

**The database is the meter to watch.** It sleeps after 5 idle minutes and wakes on the next query
([Sleep on inactivity](https://docs.netlify.com/build/data-and-storage/netlify-database/configure-sleep-on-inactivity/)),
so it costs the time it is awake, not the number of queries: each separate wake is at least 5 minutes, about
0.8 credits, and a database that never sleeps is 720 CU-hours, **7,200 credits in 30 days at 1 CU**, more than the
plan. Here it wakes for a form page (the state check as the form loads, `src/client/form.js`), a send, an upload,
a mood tap, a sign-in and the staff pages. `/api/events` and `/api/calendar` read Connect and the build's
`server.json`, never the database; `/api/health` reads nothing. There is no scheduled function.

**Measured, 16 to 23 Oct 2026** (Netlify observability, 7 days; the site is behind Netlify's sign-in, so this is
staff traffic, not visitors): 953 requests, 9.1 MB, 34 of them to the function, which ran in 5 of the week's
2,016 five-minute windows. From the build: the home page's first view is 371 KB (53 KB of HTML, CSS and
JavaScript gzipped; 11 photos at 640 px AVIF, 318 KB), the fonts 72 KB, and assets are cached for a year.

**A month, modelled.** The prices are Netlify's; the traffic is an assumption until the site is public.

| | Quiet month | Busy month (recruiting) |
|---|---|---|
| Assumed | 3,000 page views, 300 form pages, 60 sends, 2 publishes | 20,000 page views, 2,000 form pages, 400 sends, 8 publishes |
| Bandwidth, 0.4 MB a view with nothing cached | 1.2 GB: 24 | 8 GB: 160 |
| Requests, 20 a view | 60,000: 12 | 400,000: 80 |
| Function | under 5 | at most 35 (below) |
| Database, every form page its own wake | at most 300 | at most 2,000 |
| Publishes, 15 each | 30 | 120 |
| **This site** | **at most about 370** | **at most about 2,400** |

The CDN holds `/api/events` five minutes, so six refreshing pages viewed without a pause cost at most 51,840 calls
in 30 days: about 35 credits at 0.24 s and 1 GB. Netlify's pages give no default function memory; 1 GB is assumed.

**The other two projects are the larger risk.** In the 24 hours to 21:45 on 23 Oct, badgerspill's `worker` ran
every five minutes and its `sync` every thirty, a server called its `/api/service` about every 36 seconds, and a
server called the intranet's `/api` every one to three minutes. Every hour of the 7 days before shows the same. If
those calls query a database, it never sleeps: 7,200 credits each in 30 days at 1 CU. The three sites were serving
on 23 Oct, so the team had not run out; that fits databases that sleep or credits that were bought, and only
Netlify's Billing → Usage tells which. Bandwidth, requests and functions are small: the same week projects to about
35, 79 and 150 credits in 30 days for the three together (functions at 1 GB and their median run time). Left for
the intranet session in `Admin/Handoffs/Exchange/to-intranet/NETLIFY-DATABASE-AWAKE-2026-10-23.md`.

What keeps this site's usage bounded, and what would cut it further:

- the pages are static; hashed assets and photos are cached for a year;
- photos are encoded once, at build time, at fixed widths, from a fixed list of hosts; nothing resizes on request;
- `/api/events` is held by the CDN and refuses a query string, so nobody can ask past the cache;
- sleep on inactivity stays at its default, 5 minutes, the shortest Netlify offers;
- **recommended, not done:** check a form's state when the visitor first types in it, not as it loads, so a page
  view alone never wakes the database. The busy month's database line falls from 2,000 to about 400, since sends
  and uploads still wake it. The server still decides at Send;
- **owner settings:** set this database's auto-scale maximum to 1 CU, so a burst cannot cost four times as much;
  decide on auto recharge; read Billing → Usage weekly while the site is new. Netlify offers no alert on credits
  except an AI usage limit.

**Not verified:** how many production deploys the three projects make (the connector cannot list deploys); what
each database used; the functions' memory; what a draft deploy costs (the billing pages do not name drafts);
database storage, which the billing page (14 Aug 2026) says is billed no earlier than 1 July 2026, with no rate
given. `../../MASTER-PROMPT.md` §11 holds any claim about those until it is read from Netlify.


## Recommendation cycle context

A Connect hiring cycle can give a referrer a link to `/forms/recommendation-letter/?cycle=hc-0123456789ab`. This identifier is filing context, not a credential or applicant identity. The letter client carries it as reserved `_cycle`; intake normalizes it and saves it in `submissions.context`, separately from answer columns. The accepted row and its signed outbox payload retain `context.hiringCycleId` on retries. A repeat with the same idempotency key cannot change it. Existing bare-link idempotency remains unchanged.

Only recommendation letters accept the context. Explicit empty, repeated or malformed context is retained as an empty identifier, so Connect can put it in Unassigned rather than falling back to a different period. A well-formed unknown identifier is likewise for Connect to classify as Unassigned. Bare links omit context and retain the receiver's documented period-based fallback. Corrected/stale-form markup preserves the accepted request context. Context is absent from question definitions, answer columns and analytics events.

Deploy the Connect receiver that understands this context before this sender. Migration 010 adds an object column with an empty default for old rows; it does not backfill cycle membership. Connect owns cycle configuration/filing and manual applicant associations. Public Form Settings still controls availability and dates; a cycle link never opens a form, grants access or matches an applicant by name.
