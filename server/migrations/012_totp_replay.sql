-- Time step (30-second window) of the last accepted code from the authenticator app:
-- a code of this or an earlier step is refused, so an intercepted code can't be used a second time.
ALTER TABLE users ADD COLUMN totp_last_step bigint;
