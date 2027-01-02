-- Up Migration

-- Finds the latest capture of a cell without reading the whole history. Redis
-- is rebuilt with one such lookup per cell. See docs/consistency.md.
CREATE INDEX captures_latest_idx ON captures (match_id, cell_id, seq DESC);

-- Region numbers start over whenever Redis is rebuilt, so storing them in the
-- history has no use.
ALTER TABLE captures DROP COLUMN region_seq;

-- Down Migration

ALTER TABLE captures ADD COLUMN region_seq bigint NOT NULL DEFAULT 1 CHECK (region_seq > 0);
ALTER TABLE captures ALTER COLUMN region_seq DROP DEFAULT;
DROP INDEX captures_latest_idx;
