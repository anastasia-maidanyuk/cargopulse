-- Road distance and driving time of regular routes and trips (OSRM), with the straight-line length kept for comparison.
-- route_legs: [{ "pointId": "12", "distanceKm": 4.2, "durationMin": 9 }, ..., { "pointId": null, ... }] — the last leg returns to the depot
ALTER TABLE routes
  ADD COLUMN distance_km          numeric(10, 2),
  ADD COLUMN duration_min         integer,
  ADD COLUMN straight_distance_km numeric(10, 2),
  ADD COLUMN distance_source      varchar(20) CHECK (distance_source IN ('osrm', 'haversine')),
  ADD COLUMN route_legs           jsonb;

ALTER TABLE trips
  ADD COLUMN duration_min         integer,
  ADD COLUMN straight_distance_km numeric(10, 2),
  ADD COLUMN distance_source      varchar(20) CHECK (distance_source IN ('osrm', 'haversine')),
  ADD COLUMN route_legs           jsonb;
