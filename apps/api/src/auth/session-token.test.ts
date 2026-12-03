import { describe, expect, it } from 'vitest';

import { generateSessionToken, hashSessionToken, readSessionToken } from './session-token';

describe('session token', () => {
  it('is 256-bit random, base64url, unique', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(a).not.toBe(b);
  });

  it('is stored as a SHA-256 hex hash', () => {
    const token = generateSessionToken();
    expect(hashSessionToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(hashSessionToken(token));
  });

  it('reads only a well-formed sid from the Cookie header', () => {
    const token = generateSessionToken();
    expect(readSessionToken(`theme=dark; sid=${token}; other=1`)).toBe(token);
    expect(readSessionToken(`sid=${token}`)).toBe(token);
    expect(readSessionToken('sid=short')).toBeNull();
    expect(readSessionToken(`xsid=${token}`)).toBeNull();
    expect(readSessionToken(undefined)).toBeNull();
    expect(readSessionToken('')).toBeNull();
  });
});
