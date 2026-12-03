import { randomBytes } from 'node:crypto';

import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';

import { MIGRATIONS_FOLDER } from '../../src/db/migrations';

export interface TestDatabase {
  url: string;
  stop(): Promise<void>;
}

/**
 * Waits (up to ~2.5 s) until no other session uses database `name`. A closed pg pool resolves
 * `end()` before its sockets are gone; stopping the server (or `DROP DATABASE … WITH (FORCE)`)
 * right away kills those sessions with 57P01, which surfaces as an unhandled error in a pg client
 * that is shutting down and fails the test run.
 */
async function waitForSessionsToClose(admin: Client | Pool, name: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    const { rows } = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [name],
    );
    if (rows[0]!.n === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * A throwaway, empty PostgreSQL database for one test file.
 * Default: a Testcontainers PostgreSQL. If `TEST_DATABASE_URL` points at an existing server
 * (e.g. a CI service container), a uniquely named database is created there and dropped after.
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const serverUrl = process.env.TEST_DATABASE_URL;
  if (!serverUrl) {
    const container = await new PostgreSqlContainer('postgres:18-alpine').start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        // A container stop is a fast shutdown: it would kill sessions still disconnecting.
        // The check runs on a single Client, not a Pool: `Client.end()` resolves only once its
        // own connection is closed, so the check itself cannot leave a session behind.
        const admin = new Client({ connectionString: container.getConnectionUri() });
        try {
          await admin.connect();
          await waitForSessionsToClose(admin, container.getDatabase());
        } finally {
          // The container is stopped even when the check fails; its error is still reported.
          await admin.end().catch(() => undefined);
          await container.stop();
        }
      },
    };
  }

  const name = `selfbook_test_${randomBytes(6).toString('hex')}`;
  const admin = new Pool({ connectionString: serverUrl, max: 1 });
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    stop: async () => {
      await waitForSessionsToClose(admin, name);
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

export async function migrateTestDatabase(url: string): Promise<void> {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await pool.end();
  }
}
