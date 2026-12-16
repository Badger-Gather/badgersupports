# Accessibility barrier reports — the process

Every accessibility statement Badger Supports publishes (the Public website,
Badger SPILL and Connect) names one address for barrier reports:
**accessibility@badgersupports.org**. This document is the process behind
that address — who owns a report, how fast it is answered, and where it is
logged — so a report is a process, not just an inbox.

## Owner

The **Accessibility Owner** owns each report from arrival to closure:
acknowledging it, arranging the fix or the alternative format, and logging
it. The owner is a role, not a job title in any one site's permission list.

Who holds the role is Nicholas Sinn's decision. Until he names a holder,
reports go to him as the sites' owner. The current holder is recorded at the
top of the log (below), and this document is updated in the same change when
the holder changes. The statements name no person — only the address — so a
change of holder needs no statement change.

## Response standard

The standard the statements promise, and the one reports are handled to:

- **Reply within 2 business days** of the report arriving.
- **Remove the barrier, or provide the content another way, within
  10 business days.**
- If a barrier will take longer than that to fix, the reply says so and
  offers the content another way in the meantime.

A report about an urgent barrier to a time-limited service (an application
deadline, a submission window) is answered the same day it is read, with the
content provided another way first and the fix following.

## The log

One working log serves all three sites, kept in the Connect repository
(private, because a report can name a member's circumstances):
`docs/accessibility-barrier-log.md` in the Connect repo. This repo does not
keep a second copy — a report about this site is logged there, marked with
the site's name.

Each entry records: the date the report arrived, the site and the page or
screen, the barrier in the reporter's own words, the date of the reply, what
was fixed or what alternative was provided, and the date the report closed.
For a report about Badger SPILL, the log records the barrier only — never
anything about a case, a submission or a response.

## How reports meet the checks

At the weekly verification run (ops/scheduled.mjs), open log entries are
read beside the two scan reports — the axe sweep (previews/a11y-report.json)
and the second-engine cross-check (previews/a11y-crosscheck-report.json). A
barrier a person found that no scan found is added to the fix list with the
report's date on it; a scan finding on a page someone also reported is fixed
first.
