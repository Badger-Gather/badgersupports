# 0003 — Google Analytics stays, with no consent step

Status: accepted, standing. Dates of decision: 11 November 2026; confirmed
1 December 2026.

The site runs Google Analytics 4. There is no consent step: the tag loads on public
pages as the page loads. This is a named, standing exception to the self-host and
analytics-consent compliance rules — the Google tag is a third-party load, and it
stands by the owner's ruling, not by oversight. Measurement never runs on staff or
API pages, and the analytics code sends no form answers, free text or user IDs.

Sources: `docs/DECISIONS.md`, “11 November 2026 · Analytics, the receipt sender,
the backup account, the reel notice (Owner; session 13)”; compliance-rules audit,
1 December 2026 (`~/workspace/COMPLIANCE-RULES-AUDIT-2026-12-01.md`), Rules 1–2 and
Rulings — “Public Google Analytics: KEEP AS IS (no consent step, tag stays on
Google)”.
