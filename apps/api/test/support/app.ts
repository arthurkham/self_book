import 'reflect-metadata';

import { randomBytes } from 'node:crypto';

import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AppModule } from '../../src/app.module';
import { CLOCK, type Clock } from '../../src/auth/clock';
import { configureApp } from '../../src/bootstrap';
import { parseEnv } from '../../src/config/env';

export const TEST_ORIGIN = 'http://localhost:8080';

/** One encryption key per test run (spec §14). */
export const TEST_ENCRYPTION_KEYS = `v1:${randomBytes(32).toString('base64')}`;

/** Shared by every test app of a file: the last used TOTP step stays in the database. */
let clockOffset = 0;

/**
 * The TOTP clock of test apps: real time plus an offset. `advance()` moves to a later time step,
 * so a test can log in again without waiting 30 s for a step the replay check has not used.
 */
export class TestClock implements Clock {
  now(): number {
    return Date.now() + clockOffset;
  }

  advance(ms: number): void {
    clockOffset += ms;
  }
}

export function testClock(app: INestApplication): TestClock {
  return app.get<TestClock>(CLOCK);
}

/** Builds the real app (same setup as `main.ts`) against the given database. */
export async function createTestApp(
  databaseUrl: string,
  options: { env?: Record<string, string>; controllers?: Type[] } = {},
): Promise<INestApplication> {
  const env = parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    LOG_LEVEL: 'fatal',
    APP_ORIGIN: TEST_ORIGIN,
    // The whole suite runs one PostgreSQL container per file in parallel; under that load a new
    // connection can take longer than the production default of 3 s.
    DB_CONNECT_TIMEOUT_MS: '10000',
    ENCRYPTION_KEYS: TEST_ENCRYPTION_KEYS,
    ...options.env,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(env)],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(CLOCK)
    .useValue(new TestClock())
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  configureApp(app);
  await app.init();
  return app;
}
