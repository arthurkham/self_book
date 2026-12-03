import { type SQL, sql } from 'drizzle-orm';
import type { Db } from 'pg-boss';

/** Anything that can run a Drizzle query: the database or a transaction. */
export interface SqlRunner {
  execute(query: SQL): Promise<{ rows: unknown[] }>;
}

/** Turns pg-boss SQL (`$1`, `$2` … placeholders) into a Drizzle query with bound parameters. */
export function toDrizzleSql(text: string, values: unknown[] = []): SQL {
  const parts = text.split(/\$(\d+)/);
  const chunks: SQL[] = parts.map((part, i) =>
    i % 2 === 0 ? sql.raw(part) : sql`${values[Number(part) - 1]}`,
  );
  return sql.join(chunks, sql.raw(''));
}

/**
 * pg-boss database adapter over a Drizzle transaction: jobs sent through it are inserted in
 * that transaction, so they exist exactly when the state change that triggered them commits
 * (ADR-0001).
 */
export function drizzleExecutor(runner: SqlRunner): Db {
  return {
    executeSql: async (text, values) => {
      const result = await runner.execute(toDrizzleSql(text, values));
      return { rows: result.rows };
    },
  };
}
