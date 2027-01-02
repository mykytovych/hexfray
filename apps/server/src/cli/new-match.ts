import pg from 'pg';
import { loadDatabaseConfig } from '../config.ts';
import { findCity } from '../db/grid-tiles.ts';
import { startNewMatch } from '../db/matches.ts';

const config = loadDatabaseConfig(process.env);
const client = new pg.Client({ connectionString: config.DATABASE_URL });
await client.connect();
try {
  const city = await findCity(client, config.CITY_SLUG);
  if (!city) throw new Error('City not found, run "pnpm city:import" first');
  const matchId = await startNewMatch(client, city.id);
  // The servers notice the change themselves and empty the map.
  console.log(`Started match ${matchId} in ${city.name}`);
} finally {
  await client.end();
}
