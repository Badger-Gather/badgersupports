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

Two different things stand in this section, kept apart on purpose: what the
published statements promise a reporter, and the internal targets the team
works to beyond them. A target is never quoted to a reporter as a promise.

**Published.** The Public statement's promise is an aim, in its own words:
"we aim to reply within 2 business days, and to remove the barrier, or
provide the content another way, within 10 business days. If a barrier will
take longer than that to fix, our reply will say so and offer the content
another way in the meantime." Reports are handled to those aims; a reply
that will miss one says so, as the statement says it will.

**Internal.** A report about an urgent barrier to a time-limited service
(an application deadline, a submission window) is answered the same day it
is read, with the content provided another way first and the fix following.
No statement publishes that same-day rule: it is an internal target only.

## Escalation

The statements promise a route when a concern is not resolved: "If your
concern is not resolved, reply to the same address and request an
accessibility escalation" (Accessibility Statement, Version 2.0 statement
set, §6). This process carries that route:

- A reporter asks by replying to **accessibility@badgersupports.org** — the
  address the statements name for barrier reports — on the report's own
  thread where there is one, and asking for an accessibility escalation.
- The sites' owner takes the escalation personally, not the person who
  handled the report. Until the owner names an Accessibility Owner, the
  owner holds both roles, and the escalation is his own second look,
  recorded as one.
- The escalation is acknowledged within 2 business days. It reviews whether
  the barrier was removed or the content was provided another way, and it
  answers with what will change, or why nothing will.
- The report's log entry records the escalation, its date and its outcome,
  on the same entry.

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
