-- Up Migration

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE cities (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  h3_resolution smallint NOT NULL CHECK (h3_resolution BETWEEN 0 AND 15),
  region_resolution smallint NOT NULL,
  boundary geometry(MultiPolygon, 4326) NOT NULL,
  CONSTRAINT cities_region_coarser_than_cell
    CHECK (region_resolution >= 0 AND region_resolution < h3_resolution),
  -- Spatial predicates give wrong answers for self-intersecting polygons.
  CONSTRAINT cities_boundary_valid CHECK (ST_IsValid(boundary) AND NOT ST_IsEmpty(boundary))
);

CREATE INDEX cities_boundary_idx ON cities USING gist (boundary);

CREATE TABLE cells (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  city_id integer NOT NULL REFERENCES cities (id) ON DELETE CASCADE,
  -- Position of the cell inside its city, starting at 0. Snapshots store one
  -- byte per cell and use this number as the offset.
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  -- H3 indexes are 64-bit numbers whose top bit is always 0, so they fit into
  -- a signed bigint: half the size of the text form and faster to compare.
  h3_index bigint NOT NULL,
  region_h3 bigint NOT NULL,
  geom geometry(Polygon, 4326) NOT NULL,
  UNIQUE (city_id, ordinal),
  UNIQUE (city_id, h3_index)
);

CREATE INDEX cells_geom_idx ON cells USING gist (geom);

-- Down Migration

-- PostGIS stays installed: other objects in the database may depend on it.
DROP TABLE cells;
DROP TABLE cities;
