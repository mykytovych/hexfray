-- Up Migration

CREATE TABLE teams (
  -- Fits into one byte of a snapshot, where 0 means that nobody owns the cell.
  id smallint PRIMARY KEY CHECK (id BETWEEN 1 AND 255),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  color text NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$')
);

-- Colors from the Okabe-Ito palette, which stays distinguishable for people
-- with common forms of color blindness.
INSERT INTO teams (id, slug, name, color) VALUES
  (1, 'ember', 'Ember', '#d55e00'),
  (2, 'tide', 'Tide', '#0072b2'),
  (3, 'moss', 'Moss', '#009e73'),
  (4, 'orchid', 'Orchid', '#cc79a7');

CREATE TABLE players (
  id uuid PRIMARY KEY,
  nickname text NOT NULL CHECK (char_length(nickname) BETWEEN 2 AND 20),
  team_id smallint NOT NULL REFERENCES teams (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  city_id integer NOT NULL REFERENCES cities (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK (ended_at >= started_at)
);

-- At most one running match per city, enforced even if two servers try to
-- start one at the same time.
CREATE UNIQUE INDEX matches_one_active_per_city_idx ON matches (city_id) WHERE ended_at IS NULL;

CREATE TABLE captures (
  match_id integer NOT NULL REFERENCES matches (id),
  -- Assigned by Redis when it accepts the capture, not by a database sequence.
  -- Writing the same batch twice therefore hits this key instead of adding rows.
  seq bigint NOT NULL CHECK (seq > 0),
  region_seq bigint NOT NULL CHECK (region_seq > 0),
  cell_id integer NOT NULL REFERENCES cells (id),
  player_id uuid NOT NULL REFERENCES players (id),
  team_id smallint NOT NULL REFERENCES teams (id),
  previous_team_id smallint REFERENCES teams (id),
  captured_at timestamptz NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE FUNCTION forbid_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER captures_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON captures
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE snapshots (
  match_id integer NOT NULL REFERENCES matches (id),
  -- The snapshot includes every capture up to and including this number.
  seq bigint NOT NULL CHECK (seq >= 0),
  taken_at timestamptz NOT NULL,
  -- One team id per cell, at the offset given by cells.ordinal.
  owners bytea NOT NULL,
  PRIMARY KEY (match_id, seq)
);

-- Down Migration

DROP TABLE snapshots;
DROP TABLE captures;
DROP FUNCTION forbid_change();
DROP TABLE matches;
DROP TABLE players;
DROP TABLE teams;
