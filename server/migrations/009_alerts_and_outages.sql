-- Wartime risks on the route: air-raid alerts by region and scheduled power outages by outage group.

-- Region in the alerts.in.ua naming ("м. Київ", "Київська область", ...) and the outage group of the
-- local power company (e.g. "3.1"), used to warn about stops in an alert zone or without power
ALTER TABLE delivery_points
  ADD COLUMN region varchar(60),
  ADD COLUMN outage_group varchar(4) CHECK (outage_group ~ '^[1-6]\.[12]$');

UPDATE delivery_points SET region = CASE WHEN city ILIKE 'київ' THEN 'м. Київ' ELSE 'Київська область' END;

-- History of alerts; an alert with ended_at IS NULL is active.
-- source: 'api' (alerts.in.ua) or 'manual' (switched on by a dispatcher, e.g. in demo mode)
CREATE TABLE air_alerts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  region     varchar(60) NOT NULL,
  source     varchar(10) NOT NULL CHECK (source IN ('api', 'manual')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX air_alerts_active_unique ON air_alerts (region, source) WHERE ended_at IS NULL;
CREATE INDEX air_alerts_period_idx ON air_alerts (region, started_at);

-- Outage schedule: the group has no power during the given hour of the day (Kyiv time)
CREATE TABLE power_outages (
  outage_group varchar(4) NOT NULL CHECK (outage_group ~ '^[1-6]\.[12]$'),
  day          date NOT NULL,
  hour         smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  PRIMARY KEY (day, outage_group, hour)
);

-- Actual start and end of a trip, to count the time spent under alerts
ALTER TABLE trips
  ADD COLUMN started_at timestamptz,
  ADD COLUMN finished_at timestamptz;
