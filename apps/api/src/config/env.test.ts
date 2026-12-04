import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseEnv } from './env';

const base = {
  DATABASE_URL: 'postgres://x@localhost/x',
  APP_ORIGIN: 'http://localhost:8080',
  ENCRYPTION_KEYS: `v1:${randomBytes(32).toString('base64')}`,
};
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

describe('environment (ticket 17)', () => {
  it('requires valid ENCRYPTION_KEYS', () => {
    expect(() => parseEnv({ ...base, ENCRYPTION_KEYS: undefined })).toThrow('ENCRYPTION_KEYS');
    expect(() => parseEnv({ ...base, ENCRYPTION_KEYS: 'v1:c2hvcnQ=' })).toThrow('32 bytes');
    expect(parseEnv(base).ENCRYPTION_KEYS.current).toBe(1);
  });

  it.each(['local', 'demo', 'e2e'])(
    'allows a pre-set admin TOTP secret with APP_PROFILE=%s',
    (p) => {
      expect(() =>
        parseEnv({ ...base, APP_PROFILE: p, BOOTSTRAP_ADMIN_TOTP_SECRET: SECRET }),
      ).not.toThrow();
    },
  );

  it.each([undefined, 'production'])('refuses it with APP_PROFILE=%s', (p) => {
    expect(() =>
      parseEnv({ ...base, APP_PROFILE: p, BOOTSTRAP_ADMIN_TOTP_SECRET: SECRET }),
    ).toThrow('only with APP_PROFILE=local, demo or e2e');
  });

  it('accepts only a 20-byte RFC 4648 Base32 secret', () => {
    for (const bad of ['JBSWY3DPEHPK3PXP', `${SECRET}====`, SECRET.toLowerCase()]) {
      expect(() =>
        parseEnv({ ...base, APP_PROFILE: 'local', BOOTSTRAP_ADMIN_TOTP_SECRET: bad }),
      ).toThrow('BOOTSTRAP_ADMIN_TOTP_SECRET');
    }
  });

  it('never puts a key or the secret into the error', () => {
    try {
      parseEnv({ ...base, ENCRYPTION_KEYS: 'v1:c2hvcnQ=', BOOTSTRAP_ADMIN_TOTP_SECRET: SECRET });
    } catch (err) {
      expect((err as Error).message).not.toContain('c2hvcnQ=');
      expect((err as Error).message).not.toContain(SECRET);
    }
  });
});
