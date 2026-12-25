-- Q-3303: one row per mood tap token, so a retry of a tap whose response was
-- lost is deduped instead of counting the same visit twice. The token is a
-- random value the browser mints for one tap; it names no person and no
-- session. Idempotent: safe to apply twice.

CREATE TABLE IF NOT EXISTS mood_tap_tokens (
  token      TEXT PRIMARY KEY,
  day        DATE NOT NULL,
  mood       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
