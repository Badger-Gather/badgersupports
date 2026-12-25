# Form Definition Source Reconciliation — 3 December 2026

One-time record, made before the form-questions combine (combine audit candidate 4). It records, form by form, which source held
the questions visitors actually saw on the day the combine landed, so the combine could retire
the two-source rule with nothing changing on screen.

## How it was read

A form's live definition was decided by `currentForm` (netlify/lib/intake.mjs): the newest row
of `form_versions` (definitions described as "published from Connect") won over the shipped file
in `content/forms/` only when its version number was strictly higher; the shipped file won ties.
The live site's own state reply (`GET /api/forms/<key>/state`) reports the version of the
definition a visitor's form is drawn from. So, for each form: if the live version is higher than
the shipped file's version, a published row held the questions; if it is equal, the shipped file
held them. Live versions were read from `https://public.badgersupports.org` on 3 December 2026,
against live main `256c986`.

A second check covered the publishing path itself: no code in this repository or in Connect
writes to `form_versions` in production — the only inserts anywhere are the tests and the
interact harness, against local databases. Connect's form powers over this site are the wording
slots (candidate 2) and reading answers back; it has no path that publishes form definitions.

## The record

| Form | Shipped file version | Live version | Source holding the questions visitors saw |
|---|---|---|---|
| alumni-updates | 1 | 1 | shipped file |
| email-list | 1 | 1 | shipped file |
| program-request | 1 | 1 | shipped file |
| programming-feedback | 1 | 1 | shipped file |
| recommendation-letter | 1 | 1 | shipped file |
| referral-card-survey | 1 | 1 | shipped file |
| resource-problem | 1 | 1 | shipped file |
| resource-request | 1 | 1 | shipped file |
| resource-suggestion | 1 | 1 | shipped file |
| resource-update | 1 | 1 | shipped file |
| staff-application | 4 | 4 | shipped file |
| volunteer-application | 2 | 2 | shipped file |
| wall-note | 1 | 1 | shipped file |
| workshop-request | 1 | 1 | shipped file |

**Finding: the shipped file held the live questions for all 14 forms.** No form's questions or
wording changed when the combine landed, because the combine only removed a path that was not
deciding any form.

## What the combine changed

- `currentForm` reads the shipped file alone. A repository edit to a form's questions now takes
  effect by the site's normal publish, and can no longer be silently out-numbered.
- `form_versions` remains, with one job: the archive of the versions a form has had. Its two
  remaining readers read the past, never the live form — `definitionFor` (deliver.mjs), which
  reads the definition a submission was checked against, and the backup workbook's column set
  (backup.mjs), which spans every version a form has had.
- One limit, unchanged by this combine: when a republish raises a shipped file's version, the
  outgoing version is archived only if a row for it was written while it was live; nothing
  writes that row automatically today (nothing wrote to the table at all). The two readers
  differ here. For answer display (answers.mjs), a submission whose version can no longer be
  read is read against the current definition instead, and withheld whole only when neither
  can be read — the same behaviour as before the combine. For delivery, `definitionFor`
  (deliver.mjs) is stricter: it returns the archived definition, or the shipped definition
  only when its version matches exactly, or null, and ingest throws 'no definition' rather
  than falling back to the current definition.
