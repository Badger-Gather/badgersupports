-- Q-1471 (T14-M6): a sign-in start remembers the session it replaces, so the callback can
-- end that session even when the cross-site return does not carry the session cookie.
-- Idempotent: safe to apply twice. Applied on deploy by Netlify Database and on boot by the
-- local rig (netlify/lib/db.mjs), so both run the same SQL.
--
-- The value is a hash of the session cookie, keyed exactly as staff_sessions.id_hash is;
-- the cookie itself is never stored.

ALTER TABLE auth_starts ADD COLUMN IF NOT EXISTS prev_session_hash TEXT;
