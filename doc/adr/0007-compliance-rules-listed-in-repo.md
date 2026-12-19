# 0007 — The seven compliance rules, listed in this repository

Status: accepted, standing. Date of decision: 1 December 2026 (the rules);
this record published into the repository 18 December 2026.

ADR 0006 requires every build record to name which of the seven compliance
rules it touched, but the list itself lived only in the compliance-rules audit
of 1 December 2026, a file outside this repository, so a contributor working
from this repository alone could not see the rules they were asked to name.
This record publishes the list here. It does not change ADR 0006's decision;
it makes the list that decision refers to visible in the repository.

The seven compliance rules:

1. Never load fonts, scripts, or assets from third-party CDNs; self-host
   everything.
2. No session replay or keystroke capture; mask inputs; explicit consent for
   analytics.
3. Validate and sanitise every form input on the server.
4. Sign-up collects date of birth; block under-13s server-side.
5. Marketing email carries a postal address and a one-click unsubscribe, and
   sends a List-Unsubscribe header.
6. Checkout shows the auto-renewal terms beside the pay button and records
   consent.
7. Upload forms carry a rights confirmation, a report-infringement link, and
   a takedown workflow.

Source: compliance-rules audit, 1 December 2026 (the per-rule headings and
verdict table of that audit), and ADR 0006 in this folder.
