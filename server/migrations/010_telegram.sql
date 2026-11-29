-- Telegram bot: a user links the chat from the profile through a one-time deep link.
-- Only the hash of the link token is kept, the same as for refresh tokens.
ALTER TABLE users
  ADD COLUMN telegram_chat_id bigint UNIQUE,
  ADD COLUMN telegram_username varchar(64),
  ADD COLUMN telegram_link_hash varchar(64) UNIQUE,
  ADD COLUMN telegram_link_expires_at timestamptz;
