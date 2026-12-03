import { Global, Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { ENV, Env } from '../config/env';
import * as schema from './schema';

export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');
export type Database = NodePgDatabase<typeof schema>;

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ENV],
      useFactory: (env: Env) => {
        const pool = new Pool({
          connectionString: env.DATABASE_URL,
          max: 10,
          connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS,
        });
        // An idle connection can fail at any time (PostgreSQL restart, network blip). Without a
        // listener pg would raise an uncaught error and crash the process; the pool simply
        // replaces the connection, and health checks report a real outage.
        pool.on('error', (err) => {
          new Logger('DbPool').warn(`Idle database connection lost: ${err.message}`);
        });
        return pool;
      },
    },
    {
      provide: DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool): Database => drizzle(pool, { schema }),
    },
  ],
  exports: [PG_POOL, DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
