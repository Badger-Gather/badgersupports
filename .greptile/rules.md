# Review rules for this repository

- Checks, gates and suites **report and never block** a publish or a landing
. Flag changes that turn a report into a block.
- Nothing fires while the site is idle: no new timer or scheduled caller may
  touch the database before answering quiet, and every periodic caller carries
  a caller ID.
- Never call peer-support roles "counsellor" or "therapist".
- Every user-visible string must be editable through the site's own editor;
  flag hard-coded user-visible prose that bypasses it.
- Fixtures and examples use invented people and invented values only - never a
  real person's name, address or credential.
