import { INestApplication } from '@nestjs/common';
import type { Express } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';

import { createValidationPipe } from './common/validation';

/** Settings shared by `main.ts` and integration tests, so tests exercise the real app setup. */
export function configureApp(app: INestApplication): void {
  app.useLogger(app.get(Logger));
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  // The API is reached only through Caddy (same host or Docker network), so trust
  // X-Forwarded-For from loopback/private addresses: `req.ip` is then the real client IP,
  // which rate limiting and session metadata rely on.
  express.set('trust proxy', 'loopback, uniquelocal');
  app.use(helmet());
  app.useGlobalPipes(createValidationPipe());
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
}
