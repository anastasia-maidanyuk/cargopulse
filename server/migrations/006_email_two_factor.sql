-- Second factor by e-mail: a one-time code is sent to the user's address at every login.
-- Only one method can be on at a time: the authenticator app (totp_enabled) or e-mail (email_2fa_enabled).
ALTER TABLE users ADD COLUMN email_2fa_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD CONSTRAINT users_one_2fa_method CHECK (NOT (totp_enabled AND email_2fa_enabled));

-- Codes are stored only as HMAC hashes; a code is single-use, lives 10 minutes and allows 5 attempts
CREATE TABLE email_codes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    varchar(20) NOT NULL CHECK (purpose IN ('login', 'enable')),
  code_hash  varchar(128) NOT NULL,
  attempts   integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_codes_user_purpose_idx ON email_codes (user_id, purpose, created_at DESC);
