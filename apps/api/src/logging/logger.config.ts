import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Params } from 'nestjs-pino';

import type { Env } from '../config/env';

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Paths censored in every log line. Logs must never contain PII or credentials (spec §16).
 * Wildcards match one level, so request/response objects and logged payloads are both covered.
 */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.totp',
  '*.totpCode',
  '*.recoveryCode',
  '*.code',
  '*.codes',
  '*.otpauthUri',
  '*.secret',
  '*.phone',
  '*.email',
  '*.name',
  '*.comment',
];

/**
 * Request URL as logged (ticket 15b): no query string (client search `?q=` holds names and
 * phones) and no booking public id (it alone opens the guest's confirmation page).
 */
export function loggedUrl(url: string | undefined): string {
  const path = (url ?? '').split('?')[0]!;
  return path.replace(/^(\/api\/booking\/public\/)[^/]+/, '$1:publicId');
}

/** Only these request fields are logged: headers (Referer, User-Agent, …) stay out. */
export function serializeRequest(req: { id?: unknown; method?: string; url?: string }) {
  return { id: req.id, method: req.method, url: loggedUrl(req.url) };
}

export function buildLoggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      // The API always generates its own id; incoming x-request-id headers are not trusted.
      genReqId: (_req: IncomingMessage, res: ServerResponse) => {
        const id = randomUUID();
        res.setHeader(REQUEST_ID_HEADER, id);
        return id;
      },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      serializers: { req: serializeRequest },
      autoLogging: {
        // Docker polls the liveness probe constantly; don't flood the logs.
        ignore: (req) => req.url === '/api/health/live',
      },
      transport:
        env.NODE_ENV === 'development'
          ? { target: 'pino-pretty', options: { singleLine: true } }
          : undefined,
    },
  };
}
