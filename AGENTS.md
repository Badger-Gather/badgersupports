# AGENTS.md — badgersupports

The rebuild of www.badgersupports.org. Where it stands: `WORK.md`. How it is built: `docs/ARCHITECTURE.md`.
The site's brief is `MASTER-PROMPT.md` in the folder above this repository, on Nicholas's laptop only. A session
that cloned this repository cannot read it, so a rule from it that a session needs belongs in this file.

## Repository hygiene (approved 30 Oct 2026)

Plan: Repository Clarity Review, https://claude.ai/artifact/HsS2C3et5GR4wSDqkCyY1G. These are the rules from it that bind work inside this repository, numbered as in the working folder's `CLAUDE.md` on the laptop, which holds all seven.

- **Rule 3.** A commit subject reads `area: what now works (ITEM-ID)`, using the queue or Exchange item ID where there is one. Aim for 50 characters and never exceed 72. Under the subject go one line each for Why, Proof and Limits. Claude commits and pushes its own finished work itself (Nicholas, 2 Nov 2026), passing the message as `git commit -m "…" -m "…"`, never as a heredoc, and every push carries `[skip netlify]`. Publishing, spending money, a sign-in, a secret or a decision stays his: hand that over as a numbered double-click file, and open its folder in Finder for him.
- **Rule 4.** A code comment states a rule, an invariant, a side effect, failure behaviour or a compatibility constraint. Dates, rulings, quotations, run IDs, line numbers in other files and counts go in the commit or the decision record. A TODO names the queue item that tracks it, as in `TODO(AUDIT-14): what remains`.
- **Rule 6.** Open no pull request on bss-intranet, badger-spill or badgersupports until Nicholas confirms that Netlify Deploy Previews are switched off. According to Netlify's agent guidance, which has not been checked on a live page, a preview gets a copy of the production database. Nicholas confirmed Deploy Previews are off on 6 December 2026, so pull requests are open on badgersupports under the contributor model (CONTRIBUTING.md). If previews are ever switched back on, this bar returns at once, on all three repositories.
- **Rule 7.** On badger-spill and badgersupports, a commit that changes only documentation carries `[skip netlify]` in its message. This holds until each repository has a `[build] ignore` rule. Until then, every push to `main` starts a production build, which costs 15 credits.

## Contributors and their agents

This repository takes contributions from people Nicholas has added (CONTRIBUTING.md carries the
route). A contributor, and any AI agent working for one, is bound by every rule in this file and
by the ones below. The contributor who holds the access is accountable for what their agent
submits; "my agent did it" is not an answer to a review comment.

- **Work only the queue item you were given.** One branch per item, named
  `contributor/<your-handle>/<short-task>`, and one pull request per item, kept small and
  single-purpose. No drive-by fixes, no refactoring outside the item, no new features.
- **Never push to `main`, never merge, and never open a pull request against anything but
  `main`.** Only Nicholas merges, and he merges a contributor pull request only when the
  contributor gate is green (decision D-2, docs/DECISIONS.md, 6 December 2026). His own work
  follows the maintainer route in CONTRIBUTING.md and is untouched by any of this.
- **Never edit the guardrails themselves** — `.github/workflows/`, `.github/known-failures.json`,
  this file, `CLAUDE.md`, `CONTRIBUTING.md`, the publish files, or migration numbering — except
  in a pull request whose stated purpose is exactly that, which Nicholas reviews as a rules
  change, not a code change.
- **Never weaken a check to make it pass.** No editing tests, the known-failures list, or check
  configuration to turn a red report green. A failing check is reported in the pull request,
  not fixed by editing the checker.
- **No secrets, ever.** No credentials, keys, tokens or real people's identifiers in code,
  commits, pull request text or queue items. No new external dependency, service or network
  call unless the queue item says so.
- **Proof is the printed output of the check suite** (`npm run check`, `npm test`), quoted in
  the pull request. A gate's result is its printed line, never its exit code.

## Close-out: keep the operator instructions current

"Running this site" in `README.md` is the operator record: how this site is published, checked
and handed over, written for an operator who is not Nicholas. **A contributor or operator change
that alters how the site is run, published, checked or handed over updates "Running this site"
in the same branch, and that handover does not count as complete while the drift warning below
stands.** For Nicholas's own work the same update is expected but never a block: the check suite
reports when the publishing or checking machinery has moved three or more commits past the last
instruction update (ops/instruction-drift.mjs), and the report never blocks his route
(report-never-block, 28 November 2026).

## Exchange inbox

On Nicholas's laptop this session's inbox is `../../Admin/Handoffs/Exchange/to-public/`. List it at the start and again before
finishing, handle each `open` item as `../../Admin/Handoffs/Exchange/README.md` says, and send requests for Connect to
`to-intranet/` and for Badger SPILL to `to-spill/`. A session that cloned this repository cannot reach that folder: it says so
and leaves the inbox to the next laptop session.

<!-- BEGIN NICHOLAS WEBSITE WORDING -->
## Website wording

Before writing or revising site text, read [WORDING-RULES.md](WORDING-RULES.md). It carries Nicholas’s current preferences for interface text, public pages, tutorials, errors, and site emails. Use the **nicholas-website-wording** skill for approved examples and the saved wording library.

These contextual choices supersede older generic style formulas on wording. Existing project rules for facts, policy, privacy, permissions, data, source ownership, verification, and publication remain in force. Preserve the scope of manual overrides and explicitly protected text. The local wording file remains usable in a clone without the shared Admin folder.
<!-- END NICHOLAS WEBSITE WORDING -->

## Version history

At release-candidate handoff, update [the software changelog](docs/VERSION-HISTORY.md) using the [version-history runbook](.version-history/RUNBOOK.md) and [Public source guide](.version-history/PROJECT.md). Account for each meaningful change since the last review, including operations and administration. A full retrospective starts with the earliest available record. Run `npm run history:check` and include `--version-history` in the candidate gate. If the history check fails, keep the candidate open and record what still needs verification. The existing publication and privacy rules apply.

## Code Review Rules

What a reviewer checks on a diff in this repository. The full standing rules live in `~/AGENTS.md` and `~/workspace/queue/README.md` on Nicholas's machines; this section is the repo-side summary and does not replace them.

- **The four building-rule checks.** The change uses the standard kit (a fault in a shared building block is fixed in the kit first, never patched piecemeal into this repo); it builds nothing on the NOT-build list (sign-in/identity, payments, email delivery, search, analytics, comments, form backends); it changes no slug, URL, record ID or content schema without a migration plan and a redirect/compat plan in the brief; every new direct dependency carries its three-line justification (what it does, why the standard kit does not cover it, its exit cost) in the handoff.
- **Must-not-change discipline.** The diff touches only what its brief covers, and the handoff reports the brief's must-not-change list checked item by item. A change outside the brief is a fault, however small.
- **Tier-2 triggers.** A diff touching sign-in, sessions, permissions, email sends, or migrations takes the fresh-context review by a reviewer from a different model family than the builder, plus one line in the handoff naming what breaks if the change is wrong.
- **No justification comments.** Code carries no comments defending a shortcut; a workaround is listed as an open item with no defence attached.
- **Editability.** Every user-visible text the diff adds or changes is editable through the site's own text editor; new text that ships uneditable is a fault.
- **Containers and photos.** Everything on a page sits in a real container (a visible boundary — panel edge, border, or raised surface — not a background colour), and a photo is used only once across the site, directions/wayfinding photos of a destination excepted.
