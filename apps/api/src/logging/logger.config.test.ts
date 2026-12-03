import { Writable } from 'node:stream';

import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { loggedUrl, REDACT_PATHS, serializeRequest } from './logger.config';

function capture(): { stream: Writable; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { stream, lines };
}

describe('log redaction', () => {
  it('censors PII and credentials', () => {
    const { stream, lines } = capture();
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, stream);

    logger.info({
      req: { headers: { cookie: 'sid=secret', authorization: 'Bearer x' } },
      client: { name: 'Anna', phone: '+48500100200', email: 'anna@example.com' },
      body: { password: 'hunter2', totpCode: '123456' },
    });

    const line = lines.join('');
    for (const secret of [
      'sid=secret',
      'Bearer x',
      'Anna',
      '+48500100200',
      'anna@example.com',
      'hunter2',
      '123456',
    ]) {
      expect(line).not.toContain(secret);
    }
    expect(line).toContain('[REDACTED]');
  });
});

describe('request serialization (ticket 15b)', () => {
  it('drops the query string and masks the booking public id', () => {
    expect(loggedUrl('/api/admin/clients?q=Anna%20Nowak')).toBe('/api/admin/clients');
    expect(loggedUrl('/api/booking/public/Xy3_abc-DEF')).toBe('/api/booking/public/:publicId');
    expect(loggedUrl('/api/booking/public/Xy3_abc-DEF?x=1')).toBe('/api/booking/public/:publicId');
    expect(loggedUrl('/api/booking/slots?serviceId=1&date=2026-12-10')).toBe('/api/booking/slots');
    expect(loggedUrl(undefined)).toBe('');
  });

  it('logs only id, method and url — no headers', () => {
    expect(
      serializeRequest({
        id: 'r1',
        method: 'GET',
        url: '/api/booking/public/secretPublicId',
        headers: { referer: 'http://localhost:8080/booking/secretPublicId' },
      } as never),
    ).toEqual({ id: 'r1', method: 'GET', url: '/api/booking/public/:publicId' });
  });
});
