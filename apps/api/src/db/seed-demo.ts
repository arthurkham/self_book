import { parseEnv } from '../config/env';
import { loadLocalEnv } from '../config/load-local-env';
import { runSeedDemo } from './seed-demo/seed';

/**
 * `pnpm seed:demo [--reset]`: fills the database with a realistic demo salon (ticket 16).
 * Refuses to touch a database that already holds business data unless `--reset` is given;
 * never runs with NODE_ENV=production.
 */
async function main(): Promise<void> {
  loadLocalEnv();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed:demo never runs with NODE_ENV=production');
  }
  const summary = await runSeedDemo(parseEnv(process.env), {
    reset: process.argv.includes('--reset'),
  });
  console.log(summary);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
