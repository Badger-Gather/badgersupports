# 0001 — Migrations add only, and every switch is registered

Status: accepted, standing. Date of decision: 28 November 2026.

A publish may only add database structure — new tables, new columns, new indexes.
It drops nothing and renames nothing; a removal or rename waits at least one
release, and a migration is never edited after it has applied anywhere. Every
switch that turns behaviour on or off is entered in `docs/FEATURE-SWITCHES.md` with
an owner and a removal or review date. Checks report; they never block a landing or
a publish.

Source: `docs/DECISIONS.md`, “28 November 2026 · Migrations add only, and every
switch is registered (Owner)” (Nicholas adopted items 5 and 7 of the GitHub
practices review, 28 November 2026).
