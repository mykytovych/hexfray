import { loadDatabaseConfig } from '../config.ts';
import { migrate } from '../db/migrate.ts';

const direction = process.argv[2] ?? 'up';
if (direction !== 'up' && direction !== 'down') {
  throw new Error(`Unknown direction "${direction}", expected "up" or "down"`);
}

const { DATABASE_URL } = loadDatabaseConfig(process.env);
const names = await migrate({ databaseUrl: DATABASE_URL, direction });

if (names.length === 0) console.log('Nothing to migrate');
for (const name of names) console.log(`${direction === 'up' ? 'Applied' : 'Reverted'} ${name}`);
