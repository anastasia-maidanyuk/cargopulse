-- Indexes found necessary by the load test on ~100 000 orders (npm run research:load)

-- Substring search by order number (ILIKE '%...%') uses trigrams instead of reading every order
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX orders_number_trgm_idx ON orders USING gin (number gin_trgm_ops);

-- Order list sorted by planned date and filtered by period: the first page is read from the index
CREATE INDEX orders_planned_date_idx ON orders (planned_date DESC, id DESC);

-- Foreign keys used by filters and joins
CREATE INDEX orders_client_id_idx ON orders (client_id);
CREATE INDEX orders_point_id_idx ON orders (point_id);
CREATE INDEX trips_route_id_idx ON trips (route_id);

-- "Was the order ever delayed" check of the on-time rate looks only at delays
CREATE INDEX order_status_history_delayed_idx ON order_status_history (order_id) WHERE to_status = 'delayed';
