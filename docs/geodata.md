# Geodata

How the city becomes a grid of cells, how PostGIS stores it, and what the
spatial queries cost.

## Grid

[H3](https://h3geo.org/docs/) divides the world into hexagons at 16
resolutions. Hexfray uses two of them.

| Purpose                                      | Resolution | Kyiv         |
| -------------------------------------------- | ---------- | ------------ |
| **Cell**, which players capture              | 10         | 58,117 cells |
| **Region**, a group clients can subscribe to | 7          | 224 regions  |

A cell belongs to the city when its **center** is inside the boundary. Cells at
the edge can stick out a little, but every cell is clearly in or out. The Kyiv
grid covers 826.0 km² and the boundary 826.1 km².

`pnpm city:import` builds the grid and stores it in one transaction. Importing
the same city twice changes nothing. A changed boundary replaces the grid, but
only while no match uses it, because the capture history refers to its cells.

## Storage

The schema is in [`apps/server/migrations`](../apps/server/migrations).

- **Coordinates are degrees** (`geometry` with SRID 4326). Finding what
  overlaps the screen does not need meters. For distances and areas, cast to
  `geography`.
- **H3 indexes are `bigint`**, not text. That halves their size and makes
  comparisons faster. `to_hex(h3_index)` returns the usual form.
- **The boundary must be valid.** Predicates give wrong answers for a polygon
  that crosses itself, so a constraint rejects it.

## Boundary check

The table only holds cells inside the city. Looking up an H3 index therefore
also answers whether it may be captured: no row means that the cell is outside.
This uses the unique index on `(city_id, h3_index)` and no geometry at all.

## Viewport query

```sql
SELECT id, to_hex(h3_index) AS "h3Index"
  FROM cells
 WHERE city_id = $1
   AND ST_Intersects(geom, ST_MakeEnvelope($2, $3, $4, $5, 4326));
```

`ST_Intersects` works in two steps. A
[GiST index](https://postgis.net/docs/using_postgis_dbmanagement.html#gist_indexes)
stores the bounding box of every cell, so PostgreSQL first finds the boxes that
overlap the viewport (`geom && …`). It then compares the exact shapes of those
candidates only.

### Results

Median execution time of 21 runs, from two separate measurements.

| Viewport            | Cells  | PostgreSQL defaults | No parallel workers | Also without indexes |
| ------------------- | ------ | ------------------- | ------------------- | -------------------- |
| Street, zoom 16     | 105    | 0.16–0.18 ms        | 0.17–0.18 ms        | 8.8–9.8 ms           |
| District, zoom 13   | 5,685  | 20.4–22.5 ms        | **4.9–7.2 ms**      | 17.5–19.4 ms         |
| Whole city, zoom 10 | 58,117 | 41–60 ms            | 45–60 ms            | 48–59 ms             |

Measured with PostgreSQL 19.0 and PostGIS 3.7.0 in Docker Desktop on Windows 11,
Intel Core i5-10300H, 16 GB of memory, with all data in the cache. Run
`pnpm db:explain` to repeat it. Do it while the machine is idle: with tests
running at the same time, the numbers were several times higher.

### Reading the plans

Street, with the default settings:

```text
Bitmap Heap Scan on cells  (cost=5.01..1481.74 rows=94) (actual time=0.161..0.288 rows=105.00 loops=1)
  Filter: ((city_id = 1) AND st_intersects(geom, '…'::geometry))
  ->  Bitmap Index Scan on cells_geom_idx  (cost=0.00..4.98 rows=94) (actual time=0.086..0.086 rows=105.00 loops=1)
        Index Cond: (geom && '…'::geometry)
Execution Time: 0.388 ms
```

- Read from the inside out. `Bitmap Index Scan` is the bounding box step and
  `Filter` is the exact one.
- `rows=94` is the estimate and `rows=105` the real count. They are close, so
  the statistics are good. The import runs `ANALYZE` for this reason.
- The index makes this query about 50 times faster than reading the table.

Whole city:

```text
Gather  (cost=1000.00..436185.38 rows=58117) (actual time=0.176..53.651 rows=58117.00 loops=1)
  Workers Launched: 1
  ->  Parallel Seq Scan on cells  (cost=0.00..429373.68 rows=34186) (actual time=0.066..35.118 rows=29058.50 loops=2)
Execution Time: 56.467 ms
```

There is no index scan, and that is correct. Every cell matches, so an index
would only add work. An index helps when a query needs a small part of a table.

District:

```text
Gather  (cost=1158.67..43504.52 rows=5470) (actual time=1.669..21.171 rows=5685.00 loops=1)
  Workers Launched: 1
  ->  Parallel Bitmap Heap Scan on cells  (cost=158.67..41957.52 rows=3218) (actual time=0.677..3.894 rows=2842.50 loops=2)
Execution Time: 21.473 ms
```

The scan itself is done after 4 ms, but the query takes 21 ms. The rest is
starting and stopping the parallel worker. PostGIS declares `ST_Intersects` as
expensive, so the planner expects far more work than there is and considers a
worker worth it. The server turns parallel workers off for its connections,
which makes this query three to four times faster.
