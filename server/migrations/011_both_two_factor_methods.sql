-- The authenticator app and e-mail codes may be on together: at login the user picks either of them
-- (e.g. the phone with the app is not at hand, so the code is requested by e-mail).
ALTER TABLE users DROP CONSTRAINT users_one_2fa_method;
