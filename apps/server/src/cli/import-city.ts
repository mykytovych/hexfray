import pg from 'pg';
import { loadDatabaseConfig } from '../config.ts';
import { importCity } from '../db/import-city.ts';
import { loadCity } from '../geo/city-file.ts';

const config = loadDatabaseConfig(process.env);
const city = await loadCity(process.argv[2] ?? config.CITY_SLUG);
const client = new pg.Client({ connectionString: config.DATABASE_URL });

await client.connect();
try {
  const start = performance.now();
  const { status, cellCount } = await importCity(client, city);
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`${city.name}: ${status}, ${cellCount} cells, ${seconds} s`);
} finally {
  await client.end();
}
