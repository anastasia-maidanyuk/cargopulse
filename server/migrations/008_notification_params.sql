-- Notifications keep the event data, so the interface can phrase them in the reader's language.
-- title/body stay as the Ukrainian text (used for older rows and when the event type is unknown).
ALTER TABLE notifications ADD COLUMN params jsonb;
