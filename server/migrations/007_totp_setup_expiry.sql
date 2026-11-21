-- A QR code for the authenticator app is valid for a short time: a secret that was shown
-- but not confirmed in time can't be enabled, and the setup has to be started again.
ALTER TABLE users ADD COLUMN totp_setup_expires_at timestamptz;
