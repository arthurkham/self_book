import 'reflect-metadata';

import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { parseEnv } from '../../src/config/env';

export const TEST_ORIGIN = 'http://localhost:8080';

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
    ...options.env,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(env)],
    controllers: options.controllers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  configureApp(app);
  await app.init();
  return app;
}
