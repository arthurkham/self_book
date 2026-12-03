import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

import { loadLocalEnv } from '../config/load-local-env';
import { MIGRATIONS_FOLDER } from './migrations';

/** Applies pending migrations. Run by `pnpm db:migrate` locally and by the `migrate` container. */
async function main(): Promise<void> {
  loadLocalEnv();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
    console.log('Migrations applied');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error('Migration failed', err);
  process.exit(1);
});
