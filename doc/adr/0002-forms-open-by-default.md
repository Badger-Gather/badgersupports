# 0002 — Forms open by default

Status: accepted, standing. Date of decision: 10 November 2026.

“Forms open by default” means forms accept submissions. A build serves each form in
its own state; a published build does not close every form. A director's switch row
still wins at Send and on the page, and a form definition may carry a shipped
intake window outside which the build serves it closed. A saved `form_settings`
row replaces the shipped window entirely: its saved dates govern in place of the
shipped window (`settingsFromRow`/`effectiveForm` in
`netlify/lib/form-settings.mjs`), so saved dates can reopen a form its shipped
window had closed, and close one it had open. The switch row still wins as
recorded above. This superseded the
20 October 2026 launch ruling that a published build closes every form and links
its Google Form.

Source: `docs/DECISIONS.md`, “10 November 2026 · Forms open by default; hiring
forms open with the live text (Owner; session 10, D1–D2)”.
