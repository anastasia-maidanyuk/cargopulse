CREATE TYPE proof_status AS ENUM ('pending', 'approved', 'needs_review', 'rejected');

-- Photos of signed waybills uploaded by drivers and the result of their AI check
CREATE TABLE delivery_proofs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id       bigint NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  file_path      varchar(300) NOT NULL,
  status         proof_status NOT NULL DEFAULT 'pending',
  ai_result      jsonb,
  uploaded_by    bigint REFERENCES users (id) ON DELETE SET NULL,
  reviewed_by    bigint REFERENCES users (id) ON DELETE SET NULL,
  review_comment varchar(500),
  reviewed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX delivery_proofs_order_id_idx ON delivery_proofs (order_id);
CREATE INDEX delivery_proofs_status_idx ON delivery_proofs (status);

CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type       varchar(50) NOT NULL,
  title      varchar(200) NOT NULL,
  body       varchar(500),
  link       varchar(300),
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_unread_idx ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;

CREATE INDEX documents_trip_id_idx ON documents (trip_id);
CREATE INDEX documents_order_id_idx ON documents (order_id);
