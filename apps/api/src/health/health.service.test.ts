import { describe, expect, it } from 'vitest';

import { aggregateStatus } from './health.service';

describe('aggregateStatus', () => {
  it('is ok when every module is ok', () => {
    expect(aggregateStatus({ db: 'ok', mailer: 'ok' })).toBe('ok');
  });

  it('is degraded when a non-critical module is degraded', () => {
    expect(aggregateStatus({ db: 'ok', mailer: 'degraded' })).toBe('degraded');
  });

  it('is down when any module is down', () => {
    expect(aggregateStatus({ db: 'down', mailer: 'degraded' })).toBe('down');
  });
});
