import type { ClientBase, Pool } from 'pg';

/** Anything that can run a query: a pool, or a single connection. */
export type Database = Pool | ClientBase;
