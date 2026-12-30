-- What a staff session's `auth_at` rests on (netlify/lib/connect.mjs, verifyAssertion):
-- 'auth_time' when Connect's note carried the moment the person proved themselves, 'iat'
-- when it carried only the handoff's own moment. The publish step-up measures from
-- `auth_at` either way; the basis keeps that measure from being read as fresher proof
-- than it is. A session already running when this lands has no basis recorded (NULL):
-- its step-up rests on whichever the note it was minted from carried, unrecorded.
ALTER TABLE staff_sessions ADD COLUMN IF NOT EXISTS auth_basis TEXT;
