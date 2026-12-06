-- The visitor records-request feature (netlify/lib/rights.mjs): a person proves they control the
-- email address they sent a form from, then asks for a copy of what this site holds about them,
-- a correction, or deletion — and the site carries the request out itself.
-- Idempotent: safe to apply twice. Applied on deploy by Netlify Database and on boot by the local
-- rig (netlify/lib/db.mjs), so both run the same SQL.

-- One row per request. The address is the one the person proved they control; it is replaced by
-- a keyed fingerprint (address_hash) once the request is finished and its notice has been sent,
-- so a finished record cannot be read back to an address. `outcome` holds counts and, only while
-- a person still has work to do, the references of copies that already left this site.
CREATE TABLE IF NOT EXISTS rights_requests (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ref           TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('access', 'correction', 'deletion')),
  address       TEXT,
  address_hash  TEXT,
  details       TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL DEFAULT 'processing' CHECK (state IN ('processing', 'needs-person', 'done')),
  reason        TEXT,
  outcome       JSONB NOT NULL DEFAULT '{}'::jsonb,
  notice_state  TEXT NOT NULL DEFAULT 'none' CHECK (notice_state IN ('none', 'queued', 'sent')),
  notice_custom TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  acted_at      TIMESTAMPTZ,
  handled_by    TEXT,
  handled_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rights_requests_state ON rights_requests (state, created_at);

-- A one-time link, stored only as its hash. `verify` starts a request (the link goes to the
-- address on file); `swap` confirms a correction's new address (the link goes to the new
-- address, and request_id names the request it completes). One use, one day to use it.
CREATE TABLE IF NOT EXISTS rights_tokens (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify', 'swap')),
  address     TEXT NOT NULL,
  request_id  BIGINT REFERENCES rights_requests (id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ
);

-- The short session a spent verify link buys: an hour, one request, for its own address only.
-- The cookie carries a random id; only its hash is stored.
CREATE TABLE IF NOT EXISTS rights_sessions (
  id_hash          TEXT PRIMARY KEY,
  address          TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  filed_request_id BIGINT REFERENCES rights_requests (id)
);

-- How many verification links one address has been sent today, counted by a keyed fingerprint
-- of the address that rotates daily (netlify/lib/rights.mjs): the cap holds without keeping a
-- list of addresses, and yesterday's fingerprints name nobody today.
CREATE TABLE IF NOT EXISTS rights_sends (
  day           DATE NOT NULL,
  address_hash  TEXT NOT NULL,
  n             INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, address_hash)
);

-- The outbox learns one more kind: mail about a records request (the link, the copy, the
-- outcome notice), handed to Connect's mail path like the receipts are (deliver.mjs). Its rows
-- name no submission: submission_id stays null, and the dedupe key carries the request's ref.
ALTER TABLE outbox DROP CONSTRAINT IF EXISTS outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('connect.ingest', 'sheets.backup', 'mail.receipt', 'mail.notify', 'mail.rights'));

-- A rights row carries its own words (the address, the subject, the text) in a payload, where
-- a submission's rows read theirs from the submission. Cut back to the template and the
-- reference once the row is sent (netlify/lib/rights.mjs).
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS payload JSONB;
