# Feature switches — the register

Every switch that can turn behaviour on or off is entered here, with an owner.
Owner ruling, 28 November 2026 (item 7 of the GitHub practices review; the full
rule is in DECISIONS.md at the same date).

- A **release** switch hides unfinished work. It is entered here before the
  work that carries it ships, with a removal date, and it is deleted by that
  date — code, setting and this row together.
- An **ops** or **permissioning** switch is long-lived by design. It carries
  "standing" and a review date six months out; by that date its owner looks at
  it again and either keeps it with a new date or removes it.
- The check gate reads this table and reports, naming the switch, when a
  switch has no owner, a release switch has no removal date, or any date has
  passed. Checks report; they never block (owner ruling, 28 November 2026,
  23:50) — the report is what gets the switch fixed.

Adding a switch anywhere in the site without a row here is the defect this
register exists to catch; the gate can only check the rows it is given, so the
row is part of adding the switch.

| Switch | Kind | Owner | Remove by | Review by | Where it lives |
| --- | --- | --- | --- | --- | --- |
| Form on/off | ops | Nicholas Sinn | standing | 2027-05-28 | The form_state table, read by netlify/lib/intake.mjs; the database switch wins over the state a form ships with |
| Program requesting on/off | ops | Nicholas Sinn | standing | 2027-05-28 | The staff page's switch for one program (the router's programSwitch). Switching requesting off hides that program's pages on every draw and takes its form choices with them; switching it back restores them (`hidePrograms()` in `src/render/site.mjs`, called from `netlify/lib/pages.mjs`) |
| Program on/off | ops | Nicholas Sinn | standing | 2027-05-28 | The program's own record; off takes away its pages, its search entries and its form choices |
| Connect session status check | ops | Nicholas Sinn | standing | 2027-05-28 | The `CONNECT_SESSION_STATUS` environment variable, read by `connectConfig()` in `netlify/lib/connect.mjs`; "on" makes the site ask Connect for a fresh session note (`publicSsoStatus`), so a session here follows Connect within minutes |
