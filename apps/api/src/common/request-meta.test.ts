import { describe, expect, it } from 'vitest';

import { requestMeta, USER_AGENT_MAX } from './request-meta';

describe('requestMeta', () => {
  it('keeps an IPv4 or IPv6 address and the User-Agent', () => {
    for (const ip of ['203.0.113.7', '2001:db8::1', '::ffff:127.0.0.1']) {
      expect(requestMeta({ ip, headers: { 'user-agent': 'Firefox' } })).toEqual({
        ip,
        userAgent: 'Firefox',
      });
    }
  });

  it('drops what is not an address (an `inet` column would refuse it)', () => {
    expect(requestMeta({ ip: 'unknown', headers: {} })).toEqual({ ip: null, userAgent: null });
    expect(requestMeta({ ip: undefined, headers: {} }).ip).toBeNull();
  });

  it('bounds the User-Agent', () => {
    const meta = requestMeta({ ip: undefined, headers: { 'user-agent': 'x'.repeat(2_000) } });
    expect(meta.userAgent).toHaveLength(USER_AGENT_MAX);
  });
});
