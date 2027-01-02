import pg from 'pg';
import { loadDatabaseConfig } from '../config.ts';
import { CELLS_IN_BOUNDS_SQL, type Bounds } from '../db/cells.ts';

const RUNS = 21;

const viewports: Record<string, Bounds> = {
  'Street (zoom 16)': { west: 30.513, south: 50.447, east: 30.534, north: 50.454 },
  'District (zoom 13)': { west: 30.44, south: 50.42, east: 30.605, north: 50.48 },
  'Whole city (zoom 10)': { west: 30.2, south: 50.2, east: 30.9, north: 50.6 },
};

interface PlanJson {
  'QUERY PLAN': [{ 'Execution Time': number; Plan: { 'Actual Rows': number } }];
}

/**
 * Runs the viewport query and returns its row count and median time.
 *
 * @param settings - Planner settings to change while measuring. They only
 * apply to one transaction that is rolled back.
 */
async function measure(client: pg.Client, values: number[], settings: string[] = []) {
  await client.query('BEGIN');
  for (const setting of settings) await client.query(`SET LOCAL ${setting}`);
  const times: number[] = [];
  let rows = 0;
  for (let run = 0; run < RUNS; run++) {
    const result = await client.query<PlanJson>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${CELLS_IN_BOUNDS_SQL}`,
      values,
    );
    const plan = result.rows[0]?.['QUERY PLAN'][0];
    if (!plan) throw new Error('PostgreSQL returned no plan');
    times.push(plan['Execution Time']);
    rows = plan.Plan['Actual Rows'];
  }
  await client.query('ROLLBACK');
  times.sort((a, b) => a - b);
  return { rows, medianMs: times[Math.floor(RUNS / 2)] ?? NaN };
}

/** Prints one complete plan in the usual text form. */
async function printPlan(client: pg.Client, values: number[]): Promise<void> {
  const result = await client.query<{ 'QUERY PLAN': string }>(
    `EXPLAIN (ANALYZE, BUFFERS) ${CELLS_IN_BOUNDS_SQL}`,
    values,
  );
  for (const row of result.rows) console.log(row['QUERY PLAN']);
}

const config = loadDatabaseConfig(process.env);
const client = new pg.Client({ connectionString: config.DATABASE_URL });
await client.connect();
try {
  const city = await client.query<{ id: number }>('SELECT id FROM cities WHERE slug = $1', [
    process.argv[2] ?? config.CITY_SLUG,
  ]);
  const cityId = city.rows[0]?.id;
  if (cityId === undefined) throw new Error('City not found, run "pnpm city:import" first');

  for (const [name, { west, south, east, north }] of Object.entries(viewports)) {
    const values = [cityId, west, south, east, north];
    console.log(`\n=== ${name}`);

    await printPlan(client, values);

    const asPlanned = await measure(client, values);
    const oneProcess = await measure(client, values, ['max_parallel_workers_per_gather = 0']);
    const wholeTable = await measure(client, values, [
      'max_parallel_workers_per_gather = 0',
      'enable_indexscan = off',
      'enable_bitmapscan = off',
    ]);

    console.log(`--- ${asPlanned.rows} rows, median of ${RUNS} runs`);
    console.log(`as planned:             ${asPlanned.medianMs.toFixed(2)} ms`);
    console.log(`no parallel workers:    ${oneProcess.medianMs.toFixed(2)} ms`);
    console.log(`no workers, no indexes: ${wholeTable.medianMs.toFixed(2)} ms`);
  }
} finally {
  await client.end();
}
