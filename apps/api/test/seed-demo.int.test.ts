import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseEnv } from '../src/config/env';
import { DemoDataPresentError, runSeedDemo } from '../src/db/seed-demo/seed';
import { TEST_ENCRYPTION_KEYS } from './support/app';
import { TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

describe('seed:demo', () => {
  let db: TestDatabase;
  let pool: Pool;
  const env = () =>
    parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: db.url,
      APP_ORIGIN: 'http://localhost:8080',
      ENCRYPTION_KEYS: TEST_ENCRYPTION_KEYS,
      ...TEST_ADMIN_ENV,
    });
  const count = async (table: string) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
  });

  afterAll(async () => {
    await pool?.end();
    await db?.stop();
  });

  it('fills an empty database, creating the admin if needed', async () => {
    const summary = await runSeedDemo(env(), { reset: false });
    expect(summary).toContain('Demo data ready');
    expect(await count('users')).toBe(1);
    expect(await count('services')).toBe(9);
    expect(await count('clients')).toBe(16);
    expect(await count('bookings')).toBeGreaterThan(60);
    expect(await count('booking_rejections')).toBe(2);
    const statuses = await pool.query<{ status: string }>(
      'SELECT DISTINCT status::text FROM bookings WHERE ends_at <= now() ORDER BY status',
    );
    expect(statuses.rows.map((r) => r.status)).toEqual([
      'CANCELLED',
      'COMPLETED',
      'CONFIRMED',
      'NO_SHOW',
      'PENDING',
    ]);
    const salon = await pool.query("SELECT data->>'name' AS name FROM salon_settings");
    expect(salon.rows[0].name).toBe('Studio Urody Anna');
  });

  it('refuses to run again without --reset', async () => {
    await expect(runSeedDemo(env(), { reset: false })).rejects.toBeInstanceOf(DemoDataPresentError);
  });

  it('replaces business data with --reset and keeps the admin', async () => {
    const { rows } = await pool.query('SELECT id FROM users');
    await pool.query("INSERT INTO clients (phone, name) VALUES ('+48999888777', 'Extra')");
    await runSeedDemo(env(), { reset: true });
    expect((await pool.query('SELECT id FROM users')).rows).toEqual(rows);
    expect(await count('clients')).toBe(16);
    expect(await count('services')).toBe(9);
  });

  it('restores the demo salon settings with --reset', async () => {
    // Changed during a showing: shorter horizon, English admin, another salon name.
    await pool.query(
      `UPDATE salon_settings SET data = data
         || '{"name": "Changed", "adminLanguage": "en"}'
         || jsonb_build_object('slotRules', data->'slotRules' || '{"horizonDays": 30}')`,
    );
    await runSeedDemo(env(), { reset: true });
    const { rows } = await pool.query(
      `SELECT data->>'name' AS name, data->>'adminLanguage' AS lang,
              (data->'slotRules'->>'horizonDays')::int AS horizon FROM salon_settings`,
    );
    expect(rows).toEqual([{ name: 'Studio Urody Anna', lang: 'pl', horizon: 60 }]);
  });
});
