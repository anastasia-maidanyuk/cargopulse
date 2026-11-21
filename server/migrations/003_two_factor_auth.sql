-- Two-factor authentication: TOTP secret is stored encrypted (AES-256-GCM), the flag turns the second step on
ALTER TABLE users
  ADD COLUMN totp_secret  varchar(255),
  ADD COLUMN totp_enabled boolean NOT NULL DEFAULT false;
