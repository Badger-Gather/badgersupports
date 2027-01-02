# Badger Supports Public version history

Software changes through November 28, 2026, for visitors, staff and maintainers. Dates use America/Chicago. Development periods describe work on the rebuild. Individual publication dates appear only where a deployment record supports them.

## Unreleased

Work checked into the repository and not yet published. A publication date will be recorded here when a deployment record supports one.

### Added

- Hiring forms can retain a recommendation across the hiring cycle; that retention depends on the paired Connect receiver, and it has no verified Public release.

- Event lists now show whether an event needs registration and whether it has been cancelled.

- Staff pages gained a sidebar workspace with a dashboard: grouped navigation that returns when the window widens, plainer labels, and a line that names unsaved changes before you leave.

- Site search now finds the words inside the site's legal documents — a legal page's own document text, not only its title and description. The words indexed are the document as published, or the stored copy the page shows until then.

- A “For AI Agents” guide page explains the organisation, its programmes and its safety limits to visiting AI tools, in words held in the site's text store like every other page's.

- The timetable's break message and the AI guide's break sentence are now bound in the editor as templates: staff can correct the words, the restart date is filled in when the page is drawn and is never saved into the words, and the editor refuses a save that would leave the date placeholder standing in ordinary text.

### Changed

- The photo library picker now opens as its own minimal view of the edit box, like section settings and earlier versions: the photo in place is ringed and tagged Now, its description is said once in the Now line, choosing a photo returns to the box with the new photo showing, and the view's Done saves and closes.

- The privacy draft was updated to describe the site as it now ships: the Instagram embed as it loads, and the forms as they now work. It remains a draft, frozen for the owner's and legal review, and is not published.

- Pages share one 1160-pixel container system, one spacing scale and a neutral palette in place of cream, with a hairline frame where each page starts.

- The footer carries the Badger Gather symbol beside the copyright line, and its columns shrink to the shared container at 320-pixel widths.

- Headings, tap targets and current-page markers were corrected across the site: footer and section titles sit at the right heading level, small text links reach 44 pixels, the current section is marked on nested and form pages, and /join/ and /about/ land on their sections' landing pages.

- Moving elements honour the site's reduce-motion setting: the hero, the carousel, the footer logo sequence and the SPILL logo all stop when it is on.

- Small layout corrections landed together: the events window switch wraps at phone widths, the recent photo tile keeps its title beside its date, the bus-routes address field can shrink within its row, the history timeline's final segment reaches its heading, and quiet call-to-action actions stay as pills.

- Each housing-hub and referral-card photo now sits in one place on its page, and resource fallbacks keep their freshness information.

- The staff note editor's white surface now stretches to the page's normal container width; the word editor keeps its narrower width.

- The accessibility barrier-report process now states the published response aims apart from the team's internal targets, and defines the escalation route the statements offer a reporter whose concern is not resolved.

- The privacy policy corrects who reads form answers: a director who signs in to this site sees only counts and receipts for a form, never the answers themselves; answers are read only in Connect, where access follows Connect's permissions.

- The privacy policy states that analytics on this site are Google Analytics only.

- Service callers that can wake the site's database now share one hourly ceiling on episode starts across all callers, so staggered callers cannot keep the database awake between them; work inside an open episode is unaffected.

- A mood check-in's tap token expires seven days after it is first claimed; an older link stops working instead of staying valid indefinitely.

- An uploaded file nobody claims is deleted after seven days, and the site's copy of a delivered file's bytes is cleared thirty days after Connect confirms delivery; the file's name, size and digest stay on the record.

- Development and build dependencies were updated, including the local database engine (PGlite 0.6, on PostgreSQL 19), the browser test tools and the Netlify libraries; a local database directory written by the older engine must be recreated, as the README describes.

- The release checks report more truly: the staff sweep counts every route declaration shape and refuses one it cannot parse, migration waivers stay on their own line, and the register, row and accessibility scans name what they actually found.

- A December refinements pass worked through fifty-five editor notes across the public pages. Page heads no longer reserve an empty row for actions a page does not have, so headings, photographs and featured cards start higher; repeated and competing links came out of page heads and heroes, including the What We Do history links, the FAQ head's actions, the ribbons' second pickup links and a duplicate partner-calendar link on Dogs on Call.

- The Resources directory no longer sticks its search and filters to the top of the screen. Topics sit inside the filter panel, the Filters button counts a chosen topic, and each card keeps its contact button, phone number, details and report link in two steady rows instead of a fixed-height foot.

- The request pages lead with one clear action each. Request a Program compares the four routes in one line each and opens the right form with the right choice already made — the forms now honour the topic a link carries — and Request a Workshop keeps its five topics as sections below one request button.

- Directions blocks give each destination a plain text link beside its Open in Maps button, the note under a directions heading sits beside its text, and the peer-group timetable's empty-week message spans the week as its own panel, distinct from the message shown when the schedule cannot be loaded.

- Event pages set their date panel in dark text on cream against the red hero, and an event's directions button stands the same height as its main action and stacks with it on phones. The SPILL share section folds into one expandable section, the Alumni invitation appears only on the Alumni page after it has rendered and never takes the visitor's place on the page, and Get Involved no longer repeats two routes' descriptions.

- Photographs were rebalanced: the housing panel discussion photo moved to How the Hub Works, the referral-card fan shows the three referral cards again, the ribbons table photo leads the Ribbons page, and one craft-table photograph was retired from the History hero and recorded as no longer used anywhere on the site.

- The footer no longer lists a general hello@ address, the staff sign-in prompt's retry button keeps its cream label in every state, and page content now runs to a wider measure on large screens.

### Fixed

- Campus events match every day an event spans, the calendar heading names the month on display, links from the events feed are used only when they are web addresses, and a failed events read replaces the empty state instead of leaving it blank.

- Downloaded calendar files keep Chicago wall-clock times with a timezone block, and recurring events leave out skipped dates and breaks.

- The mood check-in resets its pressed state after a failed send, and a retry after a lost response counts only once.

- The editor's photo dialog is restored, and section settings and earlier versions each open in their own minimal view.

- The photo library picker no longer shows two Done buttons: while the picker stands, the edit box's own action row is shelved, so the picker's Done is the only one showing, and closing the picker brings the row back.

- The local development rig now always uses a local Connect rig's own demo keys rather than credentials inherited from the caller's environment, and an oversized request body sent to the rig is refused without breaking the connection the refusal is sent on.

- Form drafts end seven days after they are first saved: editing a draft does not extend it, an expired draft is not restored, and clearing saved answers or sending the form removes the draft.

- An accepted submission keeps the exact form definition it was checked against; sending the same answers again after the form has closed returns the original acceptance instead of a refusal; and a staff wording save is built on the shipped form, not an archived one.

- Forms hold up better mid-send: fields lock while a send is in flight, a failed send resets cleanly, a filled alternative-submission answer satisfies the resume requirement, and staff are told which parts of a save failed to publish.

- Staff editing reports its failures honestly: a refresh names every partial failure, a failed search refresh or purge is reported as a failed save, an existing-note conflict is shown as a conflict, and a restore refuses a revision that publication never committed.

- Bus times use a daylight-saving-correct service day with its overnight tail; quoted GTFS fields parse correctly; boarding restrictions stay on stop visits; and a stale live status is shown as stale.

- Delivery and housekeeping run quieter: held rows no longer wake the outbox schedule, staff sign-in asks are sent again, a backup reconcile keeps the first attempt's references, the scheduled pass has one overall deadline, a staff retry runs backups without Connect, the caller log keeps the newest row on merge, and a kept roster copy renews its timestamp instead of going stale.

- A kept legal copy counts as fresh for five minutes, with a one-minute retry when nothing was stored.

- Team photos and photo rights are safer: a removal marker survives failed and concurrent cache fills and fails closed when unreadable, a withdrawn person's photo is purged from the live team fallback, a correction request is locked inside the swap transaction, and queued copies and claimed mail sends are reconciled.

- The public events feed drops event types that are never public before anything is classified from it, so an internal type cannot reach a public page through the feed.

- The SPILL block's note fold always carries its label, and the label now lives in the text registry like every other word on the page.

- Staff delivery tools show a recommendation letter's stored cycle link, and the Ribbons gallery has one staff-page setting for the whole set, including a fix for saving without changes.

- Rights requests are matched to the person form by form, a filed reference can be recovered instead of reading as expired, a deletion re-checks ownership on each form at the moment it runs, and a finished deletion clears its own tracking records.

- Form drafts belong to the browser instance that made them, a failed file drop warns instead of going quiet, claiming a delivery counts the delivery as started, and a late settings conflict says the words were saved while its tags are cleared.

- Staff editing keeps in-flight typing through a refresh, a note is cleared only by an editor or when its item is gone, and an events save that meets a newer copy adopts it under the conflict rule instead of overwriting it.

- Bus Routes reads vehicles and alerts under the shared deadline, a superseded read no longer overwrites the newer answer, and alert periods and the GTFS service-day origin are figured on Chicago time.

- The Safety Exit stays live over the email popup, calendar months and workshop dates are figured on Chicago time, and a link written into a text era is spliced in once, where it was written.

- A withdrawn photo's marker is never read as no marker, the served search index is judged against the current roster, a kept copy replaces the read entry instead of shadowing it, and the Resources Filters control shares the search row again.

- A search box embedded on another page — the 404 page's — no longer takes focus or scrolls the page on arrival; the Search page's own box still takes focus, as before.

- A rights request from a browser the site does not recognise now costs one database statement, then none while nothing changes.

- A visitor who confirms a correction to their email address is no longer told it changed when it did not: a correction blocked by work already in progress leaves the confirmation link usable and unspent, and the request is not treated as though the visitor had confirmed.

- The form definition kept for an accepted submission is the definition as published, not the copy reshaped while the answer was being sent, so deliveries and backups label the answers against the form as it shipped.

- When both programmes behind the workshop-request form are switched off, the form closes instead of standing open with nothing to choose, and a link to a switched-off programme's page no longer sends visitors to the old site.

- The staff console's Ribbons editor is listed in the sidebar and the overview again, and a new ribbon can be saved with the sources its own rule requires.

- An event the staff have hidden can no longer become public again when its saved record stops passing the site's checks: the record that stands in for it keeps the hidden flag. An event's address and page id are also reserved, so a new page cannot be given either.

- Completing a privacy erasure now clears the requester's address and details from the cancelled access copy's own record and from the request's held mail, instead of leaving them in storage after the erasure reported done.

- A withdrawn team photo can no longer reappear while the photo cache is fresh, and an older removal can no longer replace a newer one.

- Dark-mode contrast corrections landed together: the call-to-action, event and directory headings keep their deep ground, current-page links keep a readable hover, workshop focus rings sit on the ground they were drawn for, and the edit dialog's close buttons are readable in both modes.

- A ribbon draft survives a change to the ribbons underneath it instead of being discarded, and a note whose save met a conflict no longer lets the next save overwrite the newer words silently.

- Corrections from the same review landed across the site: menu entries keep their build order and a hidden page leaves the menu even when it is linked with a fragment; form conditions accept the Other answer they allow, and an over-long answer is refused on every path; the bus-routes page clears stale departures and failure notes; the events list's no-script state no longer offers buttons only a script can work; the photo gallery keeps its list meaning while its strip scrolls; search results carry the same titles the pages show; and a corrupt transit feed file no longer breaks the routes build.

- A test failure the project has already quarantined no longer rejects a contributor's pull request as though it were new.

- Site search and the Resources list now hear a question as a question: words like *how*, *do* and *need* no longer have to appear on the page, and a word one letter out still finds its page — a mistyped crisis word raises the crisis block and leads with 988. A resource's search entry now carries the facts its card prints — cost, hours, eligibility and where it is — so *free counseling* leads with a counseling service whose own words say what it costs.

- The staff editor answers faster on long pages: the Find a setting index is built once instead of again on every keystroke, and note pins are placed at most once a frame, so searching the settings of a large page no longer stalls typing.

### Security

- Confidential answers on the staff application are no longer written into the browser draft, and are never restored from it.

- Server reads are bounded: an undeclared body is bounded while it is read, a realtime field past the buffer end is rejected, and the database-awake guard refuses an unsettled breach.

- A publication gate now examines the assembled site itself before a release: a file outside the named publish list, internal or development material, credential-shaped text, or a changed publish configuration each stop the release, and planted examples of each are refused in the gate's own tests.

- Changing what visitors can reach — the site-wide support line and its switch, the menu, header and footer destinations, whether a page block shows, and the ribbons — now takes the publisher grant with its fresh sign-in check. Editing words, including a menu entry's name, still takes only the editor grant.

- The staff screens that list and complete privacy requests now take the same fresh sign-in check as the site's other publisher screens, and the publish check asks the sign-in system about a revocation in time for the answer to matter: a publisher whose access was revoked shortly after signing in can no longer publish on the strength of the earlier check.

- Each staff session now records whether its sign-in step rested on a fresh authentication or on the handoff alone, and the staff answer says which.

## [1.2.0] - 2027-01-02

The release that carries the approved Craft Nights notebook, prepared as a candidate on 2 January 2027 on the v1.1.1 release (commit f69fc73b). Published 2 January 2027 under the owner's approval of the same day, after the candidate's verified full Mac check: Netlify deploy 6b38eae2552afa489b173f72; its line stands in PUBLISHES.md.

### Added

- The Craft Nights page opens on a notebook: the coming nights stand as rows on one taped sheet of notebook paper — the next three, with their dates, times and rooms — and a Show more button at the foot of the sheet opens it to every coming night and folds it back without losing the reader's place. The nearest night's date is circled, and its directions and calendar buttons stand under its row; choosing any night opens its full details. The sheet is drawn from the same Connect list as the card it replaces and refreshes the same way, holding a reader's opened sheet open across a refresh.

### Changed

- On the Craft Nights notebook, the nights' names now stand in deep colours on the paper — purple, teal and berry down the sheet — with no highlighter mark behind them, so the sheet's only marks are the names, the circled date and the dashed rules. A night's details open as a taped card of the same paper over a dimmed page: the name larger in its colour, the day and time in full ink, the room over its building and floor, the night's tagline and description written as one paragraph, and a larger close button on a filled disc. The directions button's words are white on its purple in every state, and on a phone the sheet's rows stand further apart, with the time and the place on their own lines.

- The Craft Nights heading now stands on one line, as the design draws it, and the notebook's purple ground carries the brand's crumpled paper under its veil of purple again — on this hero alone; the site's other grounds stay flat. On the narrowest phones the sheet's two buttons stack at one width, so the pair reads as one deliberate stack.

- A night's details card now keeps clear of the floating Safety Exit: however tall the card grows, its foot — and the directions and calendar buttons at the foot of its scroll — stop short of the exit's place at the screen's foot, with clear space to spare, at every width.

- The Craft Nights opening's three photographs and three shortcut links gave way to the notebook and one framed photograph: a student holding up purple slime at Slime Night on 19 March 2026, from the programme's own photographs in the Badger Supports shared Drive.

### Removed

- The separate list of further coming Craft Nights below the Craft Nights opening is gone; its nights are the notebook's, listed once, and the list's anchor now lands on the sheet.

## [1.1.1]

A correction to the Peer Support Groups page, prepared on 2 January 2027 on the v1.1.0 release (commit 406aec86). Publication follows the owner's approval and the candidate's verified full check; its line will stand in PUBLISHES.md when it ships.

### Added

- The page's opening now carries a standing Instagram link beside its main action, taken from the site's own social entry, so the profile stays one step away without an embedded player.

### Removed

- The page no longer carries Instagram's embedded reel player as a loose section below the week. The embed component itself remains in the codebase for any page that uses it deliberately.

### Fixed

- Hovering a link in the opening's conversation bubble no longer paints a tint wash across the link or fills its icon's box solid; the link keeps the plain underlined treatment of the approved design, with its icon visible.

## [1.1.0]

The release that carries the approved Peer Support Groups opening, prepared as a candidate on 1 January 2027 on the v1.0.2 release (commit 33352fc), with the v1.0.2 version correction folded in. The owner directed the same day that the candidate, this record, the site footer and the published artifact agree on v1.1.0, and package.json carries the number. Publication follows the owner's approval and the candidate's verified full check; its line will stand in PUBLISHES.md when it ships.

### Added

- The Peer Support Groups page gains its approved opening: the welcome in one column and the next group in a conversation bubble beside it, over the crumpled-paper texture. The bubble gives the meeting's day and time at display size, its room, a Get Directions button for the room of the current meeting and an Add to Calendar action; on a break it carries the feed's own break label and the day groups start again, and a cancellation, an unconfirmed time and an empty or unreadable week each get their own honest wording. The filled action under the welcome reads Find a Group This Week only when a meeting is confirmed for that week, and View Group Schedule in every other state.

### Removed

- The eight experimental openings for the peer support groups page, and the preview page that showed them side by side, were withdrawn from this candidate before publication after the designs were declined. The page kept its standing opening in the release that followed; the replacement design approved separately is part of this candidate and is recorded under Added above.

## [1.0.2] - 2027-01-01

The publish of 1 January 2027: commit 33352fc, Netlify deploy 6b380a3a8a4029ba4677aa14. The release carried the December refinements set — search, staff profiles, resources and navigation, forms and editing, program pages, and accessibility corrections across the site; its publish line stands in PUBLISHES.md.

The tree as published carried version 1.0.1 in package.json in error: the number was never advanced past the v1.0.1 publish (commit 5959987, 30 December 2026) that this release replaced, so the site's footer and build record named the wrong version. The owner approved the correction on 1 January 2027, and this heading is it: the release is v1.0.2. The correction is to the record only — nothing was redeployed for it, and the deployed artifact keeps reading 1.0.1 until the next publish carries the corrected number.

## [1.0.1] - 2026-12-30

### Changed

- Comments in the code no longer carry dated decisions or their owners' names; a comment states the rule it guards, and the decision itself lives in the commit and the decision record.

### Fixed

- Editing notes are no longer cleared when the note fingerprint's style list changes: the fingerprint format is versioned, so a change to the list no longer reads as a change to the notes themselves.

- A due notification can no longer be erased by the outbox's conditional write: the note write compares the version of every entry it read before it writes.

- A mood save that retries after meeting a conflict advances its token only when the standing moods are the ones it read, so the retry can no longer overwrite another publisher's changes.

- On a loop route, one visit can no longer be given another visit's live prediction: the stop fallback never takes an update recorded for a different visit of the same trip, and an update whose sequence names no visit still falls back by stop.

- The editable-text check no longer skips a template that follows a regular expression after a return statement, so text in those templates is checked and offered for editing like any other.

- The accessibility panel's Reset now verifies that the stored choices were removed, and says plainly when a store has kept them instead of reporting a reset that did not happen.

- Staff forms stand locked while a save is in flight and unlock when it settles, so words typed during the save can no longer be discarded by the redraw that follows it; the site settings fields likewise stand disabled until their save has been answered and handled.

- The legal documents' kept copy can no longer be replaced by superseded text when a write is retried across instances: the retry is refused while the copy that stands carries newer documents.

- A contributor's pull request now runs the accessibility gate against the browser it needs: the pull-request workflows install Chromium before the checks, as the nightly run already did.

## [1.0.0] - 2026-12-30

The site's first version under the versioning convention the owner adopted on 28 November 2026: the number stands in package.json, and this entry is its record. Declared on 28 November 2026, standing on the live commit 87d8057 when the version was declared; it shipped on 30 December 2026 as commit cd9d433 (Netlify deploy 6b34d98bed45c0fc9d8e1abb), taking the v1.0.0 tag on that commit and its line in PUBLISHES.md.

### Added

- Get Involved carries a SPILL form embed section: the full embed code stands as the default, and the smaller code folds away behind it.

- Every page's footer closes with the site's version and the commit it was built from, and each build writes that record to /build-info.json, so the site can say what it is.

### Changed

- The Support Networks Venn diagram: the four names — Professional, Academic, Practical and Emotional — stand centred in their circles, every circle carries a 4-pixel ground ring, and the circles no longer grow on hover.

- Five words that stood only as saved copies over the site's text (revision 10) are now the site's own coded words, so the build carries them without the saved copy.

- The repository checks its own dependencies every week (Dependabot): minor and patch updates arrive grouped, major updates one by one.

## 2026-11-23 to 2026-11-24 — Published — The November assemblies

Two production publishes: commit 79f3843 on November 23, 2026 (Netlify deploy 6b04affefe707ba8e8610db9) and commit 87d8057 on November 24, 2026 (Netlify deploy 6b056645ca95f6e278cc98db), the second being the publish live when this record was made on November 28, 2026. The assemblies joined the ruled branches of November 23 — the Google Form switch, the hero carousel controls, the separation pass and the FAQ boxing the second commit's own subject names, over the first assembly's branches.

### Added

- A form can send people straight to a Google Form: a form with the switch set jumps directly to its Google Form, with no second page.

- Find a Service and Find a Place present their links as service cards; a pill row stays the default for the site's other link lists.

### Changed

- The home page's week photographs carry their carousel arrows and dots on the photograph, not in a row under the frame.

- Band grounds alternate by assignment, closing notes stand in boxed cards and the FAQ's question blocks are boxed, so neighbouring sections read apart (the separation pass).

- The FAQ's opening photograph is the Take a Ribbon photograph; the Sea of Support board photograph is used nowhere on the site.

- Stepped forms carry one slim step line: a progress bar and number-only chips.

- The Bus Route Explorer leaves out routes W, G, P, S and 55.

- The header, the filters and the dialogs take a liquid-glass finish.

### Removed

- The “Every question is required” line no longer stands on the site's forms.

## 2026-11-09 to 2026-11-16 — Published — The November rounds

The work below stood in Unreleased as the development of November 5 to 12, 2026, with the Explore Campus rebuild approved on November 15. Production publishes carried it live between November 9 and November 16, 2026, which WORK.md's items 40 to 58 record round by round; the last of them, the 16 November round, was closed as live on November 19, 2026. The publishes, from Netlify's deploy record read on November 28, 2026: f143ef9 (November 9); 1c0cb3d and 3a5f95d (November 10); 0697eba and fc81c3b (November 11); a7f3497, 7a9a4c0 and 2048931 (November 12); fbbd1c6, 4591d9c, a66eb6b and e202051 (November 13); e77ac00 and ed59538 (November 15); 1fccd26, 892876e and 329d859 (November 16). Every publish stands in PUBLISHES.md.

### Added

- A site-wide search page at `/search/` searches the public pages in the visitor's own browser against an index the build writes; staff pages, form previews and form answers are never indexed (Slice 39-A). By the owner's ruling of November 11, 2026 the menu carries no Search entry; the page answers at its address.

- A Google Analytics forwarder is built into the pages: it loads with no consent step, matching the existing Google site, and the production publish build now carries the owner's verified property id, so the published site is measured while prototype and preview builds still send nothing (item 22).

- An Explore Campus hub at `/explore/` gathers the site's explorer tools in one cards block and links to each; every tool names where its listings come from.

- The Campus Events Explorer at `/explore/events/` searches campus events and filters them by interest, category and date, in a calendar or a list. Listings come from UW–Madison Events and the Wisconsin Union, with Badger Supports programs from Connect labelled as ours; a cost or sold-out state appears only when a source states it.

- The Bus Route Explorer at `/explore/bus-routes/` compares up to five housing addresses against the campus buildings a visitor picks, and reports a direct bus, one transfer or no suitable connection, from Madison Metro's published route data. It shows no times, schedules or predictions, and an address typed into it is not kept. On Navigating Housing the tool is signposted, not hosted, so the workshop pages keep their no-collection rule.

- Discover Classes by Interest at `/explore/classes/` browses UW–Madison courses by interest from UW Course Search listings, each card labelled with its term. The course data was first pulled on November 11, 2026 as a labelled verification sample; on November 12, 2026 the owner ruled that Registrar permission need not be sought, and the tool went live on the production pull.

- The Academic Support Navigator at `/explore/academic-support/` walks a short question tree to the tutoring, accommodations and other academic support in the resource library, using the library's own cards. Its first screen states that it is not academic advising.

- The resource directory gained Cost, Location and Access filters, presented as chips.

- A resource record that Connect exports with source data ends its card with the publisher and last-reviewed date and links to the official page, and shows only while its status is approved. Records without source data render exactly as before.

- A workshop request now queues one notice to Programs as it arrives. The notice is held until a verified sender is set and Connect's matching action is in place, and a request is never delayed or lost for want of it.

- The site's version history became a tracked record with a review gate: this file is the canonical history, and a release candidate is checked against it before publication (items 46 and 47).

- Alumni can subscribe to email updates on the Alumni page, under the Alumni History: a short form asks for a name and an email address, held apart from the general email list under its own form name, and the form also stands on its own page at `/forms/alumni-updates/` (item 53). The Alumni page's top “Request Email Updates” button leads to that form's page; before, it led to the general email list. A form placed inside a page now heads under that page's heading instead of adding a second one.

- A development notice now opens on each public page a moment after it arrives, once on each arrival or reload: it states that this site is still being built, offers a button to the live site, and closes by its own buttons. It is not a modal, so the Safety Exit pill stays pressable while it is up; it never opens on the staff page or inside the staff page’s previews.

- The staff Overview now carries a “Not on the public site” block linking to the two Explore pages the home page no longer shows, so staff can still reach them.

- The edit tool gained Notes mode. An editor turns it on in the edit bar and clicks anywhere on a page to pin a numbered note to what was clicked; Copy notes in the bar copies every open note on the site, with its page and exact location, as one plain-text block. When the words, links or styling a note is pinned to have changed, the note marks itself cleared the next time an editor opens that page with the mode on: its pin leaves the page and it leaves the copied list, but it is not deleted. A note whose words are no longer on the page waits in the notes list to be removed by hand. Notes are shared by every editor, are kept apart from the published revision, and are never shown to visitors.

- The staff page's form cards gained a “Work in Connect” link, which opens that form's queue in Connect, and a “Failed or stuck only” tick above the list, which narrows it to the forms carrying a failed or stuck delivery; the tick stands only while some form does.

- The edit bar now carries Refresh Now while saved changes wait, putting them on the site at once instead of within thirty minutes; the staff page's Words view carries the same button beside its waiting line.

- The staff page gained a find box above its tools: typing part of a setting's name, or words from its description, jumps to that setting or section.

- The Explore Campus tools were rebuilt to the design the owner approved on November 15, 2026. The bus page now leads with departures: live times from Madison Metro's GTFS-Realtime feeds merged server-side with the published schedule — a time with no live prediction is labelled Scheduled — service alerts beside the departures, one route at a time on a Leaflet map over OpenStreetMap tiles with the route's published shape, its stops and its buses' live positions, and the address comparison kept for the housing decision. Campus Events opens on Tonight with Badger Supports programs first. Discover Classes by Interest opens on interest tiles — a name, a course count, and the way in — with availability and search narrowing inside the open interest. The Academic Support Navigator now stands inside Resources and its old address redirects there; a resource card no longer repeats its phone number or cost note inside its details. The Explore hub names its five tools and carries one credit line for its listings.

### Changed

- The Peer Support Groups page: its Instagram reel now loads without a click and without the midterms caption; the header, join steps and expectations were reworked, and the peer and Hub photos come from the organisation's Drive library. The home hero leads with the peer circle, its pause control is a dot icon, and headings and cards keep whole words.

- What We Do presents four ways in, each in its programme colour; History draws its eras as one timeline; Navigating Housing opens with Before You Sign situations and a How It Works panel; Request a Program shows the programs at a glance with the request steps.

- The menu no longer lists Rooms, and the hub entry reads Mental Health Hub. A website problem reported from the FAQ now goes to the directors. Forms open by default, and hiring forms close on December 18, 2026. Form wording, legal documents and agreements read from Connect, and the alumni history reads Connect each time it is drawn.

- The staff edit button is now a small dark circle carrying a pencil, as the same button is in Connect, and it rests at the left of the Safety Exit pill instead of over it; its words are still read aloud, and shown as a tooltip.

- The public pages were redesigned within the standing brand: the footer drops its street address and its rooms-and-directions link, gives hello@badgersupports.org a prominent mail link, and makes the social links and the Director Sign-In 44-pixel icon buttons; the crisis strip keeps its exact wording, centred. Room pages navigate by an icon-led section list, and Directions stands side by side, so the page needs less scrolling.

- Peer Support Groups reads left to right: each day is one row, its sessions in aligned time, place and Get Directions columns, with a large Today tag on the day that is running and Next Up on the following one, both worked out from the visitor's real date. The photograph at the head of the drop-in section sits level with its heading instead of floating below a gap.

- Resources reveals its matching cards progressively — twelve at a time behind Show More, following search and filters — and safety and survivor-support cards are never held back by the reveal. Dogs on Call states "Every session is free and drop-in. All are welcome!" as a banner with its calendar button and its UHS Prevention line, the statement given more room around it, with faded paw prints scattered behind it.

- What We Do leads with the full Fall 2026 training cohort photograph the owner chose, with dated group photographs beside it; Craft Nights gains a Made at Craft Nights gallery of eight photographs of past work; History's era years are set oversized on its timeline. No milestone, schedule or fact was added or changed.

- All 13 forms present as one centred sheet: the form's own title and introduction in the head, one card per question, and choice rows at least 44 pixels tall. A long form — at least two sections and ten questions — walks in named steps with progress, Back and Continue, and a Check Your Answers review; short forms stay on one page. No question, order, required status, endpoint, routing or access control changed.

- The FAQ's website-problem section is two paragraphs in place of four, keeping who triages a report and what to include; the Find the Resource to Correct link is removed, and the Email the Student Directors button remains.

- On Peer Support Groups, a photograph of people replaces the photograph of an empty room, and on Request a Workshop a photograph of people replaces the presenter photograph the owner set aside.

- The Ribbons page is now titled Ribbons; its former title, Colors of Support Solidarity Ribbons, is retired. The initiative's own name, Colors of Support, is unchanged in the page's words.

- Resources ends in one closing card: the note that details change, with the date the page was last reviewed, the Suggest a Resource button and the invitation to email the directors with feedback stand together under the list.

- Workshops and Request a Program present their sections in boxed cards, as the site's other boxed sections do; the setting is a per-section switch the wording editor carries.

- The Alumni History is switched on: the page lists the organisation's historical leadership rosters — 108 names across ten groups, carried over as printed on the former Google Sites page — and reads them from Connect each time the page is drawn.

- Cards and panels across the site take one smaller corner radius — 12 pixels, with form fields at 8 — and the wordmark in the header sits on one line.

- The three catalogue pages — Discover Classes, the resource list and the Campus Events Explorer — now carry their first view in the page and load the rest of the catalogue from a data file beside the page when a visitor first opens, searches or filters into it, so the pages arrive lighter (the classes page was about 1.6 MB of HTML). Search, filters and addressed links work as before once the file lands; if it does not arrive, the first view stays and the page offers Try Again.

- The Request a Workshop page opens with the settled lead: “Badger Supports provides free workshops on mental health, conflict resolution, allyship, and other topics.”

- The home page no longer shows its Find Your People section. The Explore pages themselves stay live at their addresses, in no menu.

- The footer’s Contact column now writes to hello@badgersupports.org, and directors@badgersupports.org no longer appears in the footer.

- On the Resources page opening, the 608-265-5600 (option 9) button now sits directly under the words in the left column instead of at the foot of the band.

- The footer’s Director Sign-In now opens a pop-up carrying the site’s white lockup on a red band, and the move to Connect begins on its own about a second later. Closing the pop-up calls the move off; the link inside it goes to the sign-in start at once.

- The Explore page’s byline now reads “Find Current Events on Campus”, and the helper text below it — the pagehead paragraph and the four tool-card descriptions — is removed.

- Site Search now searches the resource catalogue as well as the site's pages — its index holds the pages and all 86 resources — and both Site Search and the Resources search order their results by relevance, a word standing in a title counting most.

- Searches now match the words students use: every resource carries its alternate words, word forms match by light stemming, and a short word must stand as a whole word, so “car” no longer matches “care”.

- In Site Search, a search using crisis words brings the crisis help forward ahead of the matches.

- A search with no matches no longer ends there: Site Search offers the pages that come closest and a way onward.

- Discover Classes by Interest gained a text search over its course catalogue: typing a name, a number or a word narrows the cards to the courses that match.

- The Bus Route Explorer now names the address it could not place instead of failing in silence, tidies the address labels it resolves, and names a match outside the Madison area instead of comparing against it; while it places several addresses it counts them as it goes.

- On the workshop request form, three answers a group may not have are now optional — access needs, anything we should know about your group, and the third choice of date, which may be left blank; the first and second choices of date stay required.

- A form's open and close dates now show on the face of its card on the staff page.

- The mood check-in now waits visibly while it saves and marks the save only once it has gone through, and the Form Setup save uses the staff page's usual saving words.

### Removed

- The Meet the Dogs section is removed from Dogs on Call.

- Helper text was cut across the public pages and forms: leads that restated their pages on Navigating Housing, Stress Management & Self-Care, Support Networks, the Campus Events explorer, Peer Support Groups, Request a Program, Housing, the Email List page, Get Involved, Craft Nights and Alumni, and the “Check all that apply.” and “Select all that apply.” narration on the staff and volunteer applications (21 occurrences).

- The Form Setup progress bar is removed; the “Step n of 4” line above it already carries the same information in words.

- The SPILL pill’s raised ledge is removed, and the person cards’ title stripe is now the title in the accent colour, with no gradient bar.

- The staff tools menu pill’s inset red bottom bar is removed.

### Fixed

- The screenshot checks count only the site's own console messages, so an embedded service's noise no longer fails a page.

- A Safety Exit pill floats at the bottom right of every page, clear of the header: one press, or three quick Escape presses, opens Google in a new tab, replaces the current tab with it so Back does not return, and tries to close the tab. The destination is a Site Settings value whose default is https://www.google.com/ and which falls back to it when unset, empty or invalid; without JavaScript the pill is a plain link, and leaving is never measured.

- Pressing an email link now copies the address and opens a small popup saying so, offering Copy again and Open in mail app; the mail program is never opened uninvited, and without JavaScript the link stays a plain mailto. Left alone, the popup dismisses itself after six seconds — hovering, keyboard focus inside and a hidden tab pause that clock, a press inside stops it — and scrolling it or its link out of sight closes it at once.

- The home page gains the feeling check-in from the organisation's earlier site: five feelings, each its emoji over its word in its own colour; a tap bursts confetti — never for a visitor who prefers reduced motion — and answers with one of the feeling's reply lines and the day's counts. A publisher can edit the set under Site Settings: up to eight feelings, never fewer than one, each with at least one reply line.

- The staff page is no longer one long scroll: it opens on an Overview listing what needs attention, and each job — Website Forms, Words on the Site, Pages on the Site, Rooms, Earlier Versions of the Site, Site Settings — has its own view under a section menu that keeps the open view across reloads. Buttons at the ends of the menu scroll it when the views run past the edge of the screen.

- The Craft Nights gallery (Made at Past Craft Nights) stands in one row of smaller pictures by default, and two Site Settings — Craft Nights Photos to Show, from 1 to 12 and starting at six, and Craft Nights Gallery Layout, One Row or Grid — choose how it shows; a change takes effect on the next publish.

- The Wall of Support now shows the wall's real notes — the 55 notes held in its own sheet, in sheet order and with their wording unchanged — in place of the twelve sample notes typed for review; a repeatable pull refreshes them and refuses a pull that carries an empty, over-long or repeated note.

- The home hero's centre circle rests on the word YOU and flips once to a smiley face — dot eyes and a gentle smile, the owner's pick of five drawn options — when it first comes into view; a tap on the circle flips between the word and the face.

- A team member's profile page is now one card: the photo leads, with the title stripe, name and the first paragraph of About beside it, the rest of About below, and a facts band — title, pronouns and class, each only when Connect sends it — closing the card; More of Our Team is replaced by a Get Involved row of three action cards. Profile photos are served right-sized through the site's own photo proxy, so the Team page loads a small fraction of the bytes it did.

- Drop In This Week sits in the house card container, and a carousel of five photographs of people stands joined to the Student Mental Health Hub card as one element directly under it, inside the timetable card. The Find Us button gained comfortable spacing inside the pill and a clear step of space above it, and the Happening Now tag is a filled pill stacked over the Drop In pill.

- The Campus Events Explorer reveals its list in steps of twelve behind Show More, gathers Badger Supports' own events behind an All Badger Supports events toggle, and shows each event's date as a calendar-style square block; today's block is filled, with the word Today in the card's meta line. Five Connect event types the November publish found unnamed — Dogs on Call, Navigating Housing, outreach, SPILL and tabling — now carry their names.

- The Peer Support Groups page: the Instagram reel is back as the first element of the hero, Join us for a group stands inside the days panel, every day row keeps one aligned box, and the Walk In step ends by saying that running a little late is okay; the sentence about choosing what to share is removed.

- Page headers carry their action buttons as quieter pills drawn from each header's own colour, with every text pairing passing contrast checks, and the menu marks the page being read with a soft bubble behind its word instead of a red underline.

- Under the owner's ruling that a photo may be used only once on the public website, every repeated photo use was replaced slot by slot with a distinct photograph from the organisation's Drive library; the content audit now finds no duplicate content photos. Directions photographs of a destination may still repeat where several pages embed directions to that same place.

- The footer's Director Sign-In is now a quiet text link in the legal row. The site has a new icon — a red hexagon with a cream hand — serving as its favicon and touch icon, and the TikTok glyph is centred, spaced and thinned so it sits evenly with the other social icons.

- An icon's animation now plays only on a click, and a click plays only the single animated icon closest to where the visitor clicked — nothing plays on arrival, on scroll or on hover. Narrowing the triggers did not remove any animation: every icon kind that ships a move keeps it.

- In Drop In This Week, a session with no sign-up now shows a blank sign-up cell instead of the words No Sign-Up, and the room short-named S-MHH is written out in full everywhere as the Student Mental Health Hub.

- Underlines now mark tappable links only: the hover underlines on controls that are not links — the resource and prose More summaries and the form step names — are removed, and real links keep theirs.

- The word-editing dialog is wider, settings forms set each setting's name in a fixed column beside its control so the eye reads down the names, and the site's state colours were aligned across its styles.

- The example conversation in the self-advocacy workshop preview, on the home page and on Request a Program, now follows Sam, who asks for lecture slides to be posted before class, in place of the workplace example about Devon; its three answers and their verdicts were rewritten to match.

- Director Sign-In now hands Connect only the return path this site settled on. A visitor's own return value no longer rides on to Connect's page in the address, where it would have been kept in addresses and logs; the sign-in itself is unchanged.

- The site's JSON answers now carry the hardened headers the pages carry — a content-security policy under which nothing may load from a JSON answer, and the pages' own referrer policy — where before they went out with only the no-store and type-sniffing headers.

- A form answer that cannot be delivered now stops being retried after five failures and shows on the staff page as needing a person, with the reason kept; Send Waiting Answers Now is the way a person sends it. Before, a delivery that could never succeed was retried every fifteen minutes without end.

- The text-editing scan and the bus-data refresh now run the same started through a link — a worktree alias, macOS's temporary folder — as by their own paths. Before, the refresh silently did nothing through a link, and the scan resolved its tree from the path it was started by.

- Dropdowns whose arrow a shared background rule had wiped or tiled across the field — the error-state select was the visible case — draw their own chevron again, inset at the field's right edge; every rendered dropdown on the affected page families was re-measured.

- Words nested inside a form's expandable prose — the Volunteer Application's Our programs and teams passage — could not be reached by the site's wording editor, so a saved change to them never showed; the editor now reaches them, and no wording itself changed.

- The Resources page scrolled sideways at phone width: its closing card's single grid column sized itself to the longest line inside it, running 40 pixels past a 320-pixel screen. The column now shrinks with the card, and the page fits.

- On the event pages — Craft Nights, Dogs on Call and the Housing Hub — the buttons beside the event photograph now wrap onto a second row on wide screens instead of running past the edge of their column, so the last button is always whole: on Craft Nights, Suggest a Craft Night was cut off at every desktop width, and Add to Calendar at some.

- The Wall of Support on the home page is never blank: when Connect's list of approved notes is empty, six notes stand in their place — the six the owner approved on November 13, 2026, carried word for word from the wall's own sheet. When Connect holds even one approved note, the stand-ins do not appear.

- The Wall of Support's stand-in notes now stand in on the home page as it is served to each visitor, not only in the copy built when the site is published: the page is drawn afresh for every request, and that path now settles the wall through the same stand-ins while Connect's list of approved notes is empty. Before, the serving path accepted Connect's empty list as the whole answer, so the live wall stood empty even though the built copy carried the notes.

- The Campus Events Explorer, Discover Classes by Interest and the resource list load their full lists again: the data file each one fetches when a visitor first opens, searches or filters into it is now served as written, where before the site's page machinery claimed those addresses and answered with its not-found page, so each explorer stopped at the first view it carried and offered Try Again.

- The short address /classes now leads to Discover Classes by Interest under Explore; before, it landed on a page that does not exist, while the classes page itself stood at its Explore address.

- Between 961 and 1049 pixels wide, the header’s Get Involved button no longer overflows off the page.

- The room ticket stub now sits on a pale tint with its pin and Directions in the deep accent colour, so its words stay readable, and on phones the selected workshop tab is carried by its red fill alone.
### Security

- The staff console's client code is publicly downloadable, and on November 15, 2026 the owner accepted that as it stands: the route names and interface wording it carries are treated as public, and protection rests on the server refusing every staff route without a sign-in. A sweep, `ops/staff-auth-sweep.mjs`, now reads every staff route from the router's own table and checks that refusal; its first run, against the live site the same day, found all 20 routes refusing.

## 2026-11-04 to 2026-11-05 — Development period — Form setup, file delivery and visitor pages

Development period. Netlify recorded five production publications on November 5, ending with the deployment titled `Website (8e7e220)` at 12:14 p.m. CST. The project still required team sign-in when checked on November 7. These records establish deployment to the protected Netlify site. [Production deployment](https://app.netlify.com/projects/badgersupports-public/deploys/6aecc774ba180a14b92fcb9b)

### Added

- Authorized staff can set wording, local opening and closing times, and deadlines for all 13 native forms from one setup wizard. Staff review changes before saving or opening a form. Back and Cancel preserve the existing settings. Manual closure takes precedence.

### Changed

- Directions distinguishes the Hub from event rooms, Ribbons offers 27 illustrated entries with keyboard and no-script details, and the Equity page keeps its approved statement alongside contact actions.

- The team directory starts loading the opening portraits earlier, prioritizes nearby images and can reuse eligible image bytes. A missing or withdrawn image falls back to initials. The timing comparisons used local fixtures.

- Maintainers can run the team compatibility checks in an isolated checkout. Testing a paired Connect export remains available when the producer fixture is supplied.

### Removed

- Removed external reference links from ribbon pop-ups and their no-script equivalents. Existing saved content fields remain compatible.

### Fixed

- Application and recommendation delivery now transfers the associated PDFs to Connect before reporting completion. Retries can complete an interrupted transfer without creating a second answer.

- The browser now accepts resources offered in the report and update forms. Only the public resource ID and name are sent to the browser. The server still rejects unknown choices.

Sources · [forms.test.mjs](../test/forms.test.mjs) · [pdf-delivery.test.mjs](../test/pdf-delivery.test.mjs) · [photo-loading.test.mjs](../test/photo-loading.test.mjs) · [PAGE-PURPOSE.md](PAGE-PURPOSE.md)

## 2026-11-03 — Development period — Events, visiting, workshops and team profiles

Development period. The November 3 evening production deployment was titled `Website (01a1222)`. Staff verified Home, a real team profile and workshop prefills. All 13 native form-state checks reported closed at that time. The later History, team-order and workshop-preview commits follow this deployment. [Publication record](../WORK.md) · [Netlify deployment](https://app.netlify.com/projects/badgersupports-public/deploys/6aea8f7fac652627ab7a59db)

### Added

- The site can refresh eligible team profiles, approved Wall notes and resource information from Connect between builds. A Wall submission route starts closed and subject to moderation. An email-list request route also starts closed. Historical alumni display requires an approved dataset and is disabled in the source configuration.

- First-time visitors can find peer-group expectations, current room directions and FAQ answers. Craft Nights separates upcoming visits from captioned photo recaps and offers a contact or update route when the next visit cannot be confirmed.

- Groups can compare four workshops, try text-accessible previews and carry a changeable topic choice into the native request or supported Google Form. The three Behind the Workshop pages offer activities without collecting answers.

- The About section gained an editable account of the organization’s history, linked from What We Do. Its eight eras can be read without JavaScript.

### Changed

- Events distinguish upcoming, ongoing and ended sessions. Calendar links retain valid source times across Chicago clock changes, and current attendance links are withheld when the feed is stale. Program request links preserve the selected option.

- Team pages use Connect’s public eligibility, groups, portrait and available display order. Sparse profiles keep their place, unranked records have a fallback and withdrawn records are withheld. Personal information stays out of the static build. Student Supporter recognition requires its separate opt-in.

- Updated navigation and next steps on the home, involvement, alumni, program and error pages. The alumni path leads to email updates. Staff have page-purpose and content-stewardship records for checking claims and preserving existing wording overrides.

Sources · [DECISIONS.md](DECISIONS.md) · [live-content.mjs](../netlify/lib/live-content.mjs) · [workshop-comparison.test.mjs](../test/workshop-comparison.test.mjs) · [history-page.test.mjs](../test/history-page.test.mjs)

## 2026-11-02 — Development period — Saved changes, recovery and release checks

Development period. The production deployment titled `Website (892b171)` was recorded at 6:41 p.m. CST on November 2 (00:41 UTC on November 3). Later changes that day are grouped here by development date. [Deployment chronology](../WORK.md)

### Added

- Staff can put back a retired page without rolling back later work. If the old record lacks its prior state, a staff-created page returns as a draft and a built-in page returns live. Retired sections disappear from editing choices, and the Retire control fits a phone.

- The Press page now includes The Daily Cardinal’s coverage of the housing panel.

### Changed

- Ended events retain readable contrast. The Ended label wraps cleanly on phones.

- Repository instructions assign routine Git handoffs to the builder and reserve the decision to publish for the owner.

### Fixed

- Saving or explicitly refreshing a page now clears stale wording and feed copies across running instances. Event responses no longer get an extra minute of stale browser caching.

- Maintainers can detect installed dependencies that disagree with the lockfile, including through linked paths, and see unmapped event types in build output. Browser checks wait for dialog closure and verify complete suite reports.

### Security

- After Connect staff sign-in, the browser removes temporary sign-in values from the address bar when JavaScript runs.

Sources · [DECISIONS.md](DECISIONS.md) · [deps-match.mjs](../ops/deps-match.mjs) · [suites.mjs](../ops/suites.mjs)

## 2026-10-30 to 2026-10-31 — Development period — Staff publishing, permissions and older addresses

Development period. WORK records protected production deployments for several of these revisions. The source evidence dates development where no matching publication timestamp was checked. [Deployment chronology](../WORK.md)

### Added

- Authorized staff can manage form availability, draft and preview new pages, copy or retire pages and sections, restore content, return menu items, and edit site settings and room photos. New pages stay hidden until a publisher enables them.

- Prepared Connect-backed team and moderated Wall feeds, initially disabled pending exports, and three closed forms for reporting, suggesting and updating resources. Profile guidance explains the normal public-profile choice and separate supporter recognition.

### Changed

- Staff sign-in follows Connect’s available methods and keeps the method used for the session. Resource update dates display the Chicago calendar day.

- Maintainers gained repository and wording instructions, a shared handoff route, a reversible domain-switch procedure and release-status labels that distinguish checked-in work from publication.

- Prepared draft privacy wording for owner and legal review before the domain switch. Its status as a draft matters to anyone relying on the public policy.

### Fixed

- Older links resolve with or without a trailing slash. Malformed addresses show the normal missing-page response. Craft nights reach the correct program page, and saved wording follows its key into other copies and feeds.

### Security

- Crawler guidance now applies only to this site. The image-processing dependency was updated to resolve the three high-severity dependency alerts recorded for the earlier version.

Sources · [DECISIONS.md](DECISIONS.md) · [SWITCH.md](SWITCH.md) · [structure.mjs](../netlify/lib/structure.mjs)

## 2026-10-23 to 2026-10-26 — Development period — First protected deployment and staff tools

Development period. The earliest production publication found is October 23 at 1:18 a.m. CDT, titled `Website (f6cd97f)`. A separate October 25 publication included the expanded editor and outbox. [Dated October 23 record](archive/OVERNIGHT-RUN-2026-10-23.md) · [October 25 release evidence](../WORK.md)

### Added

- Added the program and workshop catalogue, workshop detail pages, searchable approved resources, alumni and mailing-list pages, housing, referral cards, ribbons, press, privacy and other previously mapped public destinations. Older addresses point to their replacements.

- The resource directory groups approved services, supports topic and text filtering, and keeps each resource’s details readable without scripts. Resource actions gained accessible names.

- The production build reads events selected for the public site and approved resources from Connect and stops if the required feed is unavailable. Event schedules can refresh between builds. Production omits fictional profiles and Wall notes and supplies indexable pages and a sitemap.

- Native staff, volunteer, recommendation and email-list workflows joined workshop requests and feedback. Launch kept native forms closed and offered configured Google alternatives. PDF handling limits access and leaves unfinished uploads eligible for cleanup.

- Authorized staff can edit published wording, photos and links on the page, inspect earlier versions and restore a revision. A valid permitted save publishes the change. Refresh Now lets staff request fresh content. Concurrent edit checks protect later saves.

- The delivery queue claims pending work across workers and retries with the same submission reference. Optional receipts, a directors’ Sheets backup and periodic retries require separate setup. Anonymous forms do not send a receipt.

### Changed

- Peer groups gained their green identity and Craft Nights its purple identity. Home simplified its actions and removed the secondary Drop in this week and All events on Connect links.

### Fixed

- A form changed during entry restores compatible answers, retains uploaded files and shows retired answers so the visitor can copy them. Replacing an upload uses the latest file. Phone menus, keyboard selection, Back navigation, multi-day events, field limits and delivery status now preserve the intended state.

### Security

- The staff page checks current access and restricts retries to the reader’s own forms. Form rate limits account for shared campus connections. Photos must come from approved sources. The build rejects missing migrations and excludes developer notes, source maps and unexpected files from the site.

Sources · [OVERNIGHT-RUN-2026-10-23.md](archive/OVERNIGHT-RUN-2026-10-23.md) · [OVERNIGHT-RUN-2026-10-24.md](archive/OVERNIGHT-RUN-2026-10-24.md) · [COMMUNICATIONS.md](COMMUNICATIONS.md)

## 2026-10-19 to 2026-10-20 — Development period — Rebuild brief and first review prototype

Development period. The owner’s October 19 brief and audit of the existing Google Sites site precede the first reachable commit on October 20. The initial work record identifies the rebuild as local at this point. The predecessor website’s own start date is unknown. [Brief](DECISIONS.md) · [Predecessor route inventory](research/ROUTES.md) · [First revision](https://github.com/nicholas-badgersupports/badgersupports/commit/ed4ac3a)

### Added

- Visitors reviewing the prototype could browse Home, Get Involved, peer groups, Craft Nights, workshops, room directions, the team and FAQs. Events had room links and calendar downloads. The prototype used fictional profiles and events.

- The first prototype included workshop requests, anonymous programming feedback and a closed staff application. Its local intake API, Connect-based staff sign-in, form-specific access and editing controls gave maintainers a way to test workflows before publication.

- The home-page mood check-in offered a reply and kept daily totals by mood. It excluded selections from analytics. External embedded content loaded only when a visitor pressed Play.

- The rebuild mapped old URLs, kept photo originals outside the public repository and introduced editable content blocks, provenance, privacy and accessibility checks. Visitors could pause hero motion, use reduced motion, and browse core links without JavaScript.

Sources · [DECISIONS.md](DECISIONS.md) · [README.md](README.md) · [ROUTES.md](research/ROUTES.md)

## Sources and coverage

The review covered the 70 commits reachable from the default branch through `8e7e220`, the October 19 brief and route audit, both October run records, later decisions and the available production records. The November 11, 2026 extension covers the 44 commits that followed on the same branch through `ed48843`; none of it carries a publication date, because no deployment record for it was checked. GitHub had no tags or releases. Repeated portrait-loading refinements are grouped, while repeated verification, test-only corrections and regenerated contracts are folded into the change they support. The November 5 hiring-cycle candidate (`9cede55`) has since joined this branch and stands in Unreleased; it still requires the paired Connect receiver and has no verified Public release. [Candidate](https://github.com/nicholas-badgersupports/badgersupports/commit/9cede55)

The complete revision history of the Google Sites predecessor and the maintainer’s laptop-only handoffs were unavailable. The November 7 project settings showed team sign-in for the Netlify site. Domain cutover, present form switches, live receipt and backup delivery, and acceptance of the final resource fix were not independently verified. Historical blockers in WORK.md describe the date of their checks. [Switch record](SWITCH.md) · [Latest production record](https://app.netlify.com/projects/badgersupports-public/deploys/6aecc774ba180a14b92fcb9b)

This history groups changes by their effect and keeps unreleased work first. Existing evidence supplies the dates and version labels. Pull-request summaries can help locate changes and need an implementation and publication check. [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · [Semantic Versioning](https://semver.org/spec/v2.0.0.html) · [GitHub release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)


The November 28, 2026 extension covers what has happened since: the deploy list was read from Netlify that day (63 deploys; the production publishes stand in PUBLISHES.md), the live publish was commit 87d8057 (deploy 6b056645ca95f6e278cc98db, November 24, 2026), and Unreleased was split at that publish under the owner's versioning ruling of the same day — what had shipped took the dated sections above, the hiring retention and the privacy draft stayed in Unreleased, and the work standing on the live commit took the [1.0.0] entry. One Unreleased bullet was split rather than moved: its setup-guides part had shipped on November 5, 2026 and already stands in that period, its resource-filters part stands in the November rounds above, and its retention part stays in Unreleased. From this date the site carries a version: package.json's, the history's newest heading and the build's own stamp (dist/build-info.json and the footer's closing line) are kept in agreement by the site's checks.
