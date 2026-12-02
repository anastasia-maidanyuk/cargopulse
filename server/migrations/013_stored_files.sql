-- Files kept in the database (STORAGE_DRIVER=database): for hosts whose disk is wiped on every restart,
-- such as the free plan of Render. Keys are the same as with the local and S3 storages.
CREATE TABLE stored_files (
  key          text PRIMARY KEY,
  content      bytea NOT NULL,
  content_type text NOT NULL,
  size         integer NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
