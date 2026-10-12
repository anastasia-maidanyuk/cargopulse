CREATE TYPE user_role AS ENUM ('admin', 'manager', 'driver');
CREATE TYPE vehicle_type AS ENUM ('van', 'truck_3_5t', 'truck_7_5t', 'truck_12t', 'refrigerator', 'semi_trailer');
CREATE TYPE vehicle_status AS ENUM ('available', 'on_trip', 'maintenance');
CREATE TYPE order_status AS ENUM ('new', 'planned', 'in_transit', 'delivered', 'delayed', 'cancelled');
CREATE TYPE trip_status AS ENUM ('planned', 'in_progress', 'completed', 'cancelled');
CREATE TYPE document_type AS ENUM ('waybill', 'trip_sheet');

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         varchar(255) NOT NULL UNIQUE,
  phone         varchar(20) UNIQUE,
  password_hash varchar(255) NOT NULL,
  first_name    varchar(100) NOT NULL,
  last_name     varchar(100) NOT NULL,
  role          user_role NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash varchar(128) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE driver_profiles (
  user_id        bigint PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  license_number varchar(20) NOT NULL UNIQUE,
  license_expiry date NOT NULL
);

CREATE TABLE clients (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       varchar(200) NOT NULL,
  edrpou     varchar(10) UNIQUE,
  phone      varchar(20),
  email      varchar(255),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE delivery_points (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id  bigint NOT NULL REFERENCES clients (id) ON DELETE RESTRICT,
  name       varchar(200) NOT NULL,
  city       varchar(100) NOT NULL,
  address    varchar(255) NOT NULL,
  latitude   numeric(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude  numeric(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model         varchar(100) NOT NULL,
  license_plate varchar(10) NOT NULL UNIQUE,
  vin           char(17) UNIQUE,
  type          vehicle_type NOT NULL,
  capacity_kg   numeric(10, 2) NOT NULL CHECK (capacity_kg > 0),
  volume_m3     numeric(8, 2) NOT NULL CHECK (volume_m3 > 0),
  mileage_km    integer NOT NULL DEFAULT 0 CHECK (mileage_km >= 0),
  status        vehicle_status NOT NULL DEFAULT 'available',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Regular route: fixed driver, vehicle and ordered list of delivery points
CREATE TABLE routes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       varchar(100) NOT NULL UNIQUE,
  driver_id  bigint REFERENCES users (id) ON DELETE SET NULL,
  vehicle_id bigint REFERENCES vehicles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE route_points (
  route_id bigint NOT NULL REFERENCES routes (id) ON DELETE CASCADE,
  point_id bigint NOT NULL UNIQUE REFERENCES delivery_points (id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  PRIMARY KEY (route_id, point_id),
  CONSTRAINT route_points_position_unique UNIQUE (route_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- Concrete run of a route on a given day
CREATE TABLE trips (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  route_id     bigint REFERENCES routes (id) ON DELETE SET NULL,
  driver_id    bigint REFERENCES users (id) ON DELETE SET NULL,
  vehicle_id   bigint REFERENCES vehicles (id) ON DELETE SET NULL,
  departure_at timestamptz NOT NULL,
  status       trip_status NOT NULL DEFAULT 'planned',
  distance_km  numeric(10, 2),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE order_number_seq START 1000;

CREATE TABLE orders (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number       varchar(20) NOT NULL UNIQUE DEFAULT 'CP-' || nextval('order_number_seq'),
  client_id    bigint NOT NULL REFERENCES clients (id) ON DELETE RESTRICT,
  point_id     bigint NOT NULL REFERENCES delivery_points (id) ON DELETE RESTRICT,
  trip_id      bigint REFERENCES trips (id) ON DELETE SET NULL,
  weight_kg    numeric(10, 2) NOT NULL CHECK (weight_kg > 0),
  volume_m3    numeric(8, 2) NOT NULL CHECK (volume_m3 > 0),
  places       integer NOT NULL DEFAULT 1 CHECK (places > 0),
  comment      varchar(1000),
  status       order_status NOT NULL DEFAULT 'new',
  planned_date date NOT NULL,
  delivered_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_status_history (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id    bigint NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  from_status order_status,
  to_status   order_status NOT NULL,
  changed_by  bigint REFERENCES users (id) ON DELETE SET NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type       document_type NOT NULL,
  order_id   bigint REFERENCES orders (id) ON DELETE CASCADE,
  trip_id    bigint REFERENCES trips (id) ON DELETE CASCADE,
  file_path  varchar(300) NOT NULL,
  created_by bigint REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (order_id IS NOT NULL OR trip_id IS NOT NULL)
);

CREATE INDEX orders_created_at_idx ON orders (created_at);
CREATE INDEX orders_status_idx ON orders (status);
CREATE INDEX orders_trip_id_idx ON orders (trip_id);
CREATE INDEX trips_departure_at_idx ON trips (departure_at);
CREATE INDEX trips_driver_id_idx ON trips (driver_id);
CREATE INDEX order_status_history_order_id_idx ON order_status_history (order_id);
