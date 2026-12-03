import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseEncryptionKeys } from './encryption-keys';
import { decryptField, encryptField, totpAad } from './field-encryption';

const key = () => randomBytes(32).toString('base64');

describe('encryption keys (ticket 17)', () => {
  it('parses versions and picks the highest as current', () => {
    const keys = parseEncryptionKeys(`v1:${key()}, v3:${key()},v2:${key()}`);
    expect(keys.current).toBe(3);
    expect([...keys.keys.keys()].sort()).toEqual([1, 2, 3]);
  });

  it.each([
    ['', 'every entry'],
    ['1:abc', 'every entry'],
    [`v1:${randomBytes(16).toString('base64')}`, '32 bytes'],
    [`v1:${key()},v1:${key()}`, 'twice'],
    ['v1:@@@@', 'every entry'],
  ])('rejects %j', (raw, message) => {
    expect(() => parseEncryptionKeys(raw)).toThrow(message);
  });

  it('never puts a key into the error', () => {
    const short = randomBytes(16).toString('base64');
    expect(() => parseEncryptionKeys(`v1:${short}`)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(short) }),
    );
  });
});

describe('field encryption (ticket 17)', () => {
  const keys = parseEncryptionKeys(`v1:${key()}`);
  const user = '6f1c8a8e-1b7b-4a43-9f5e-7d2c1a9b0e11';

  it('round-trips with a version prefix and a fresh IV each time', () => {
    const a = encryptField(keys, 'SECRET', totpAad.active(user));
    const b = encryptField(keys, 'SECRET', totpAad.active(user));
    expect(a).toMatch(/^v1:/);
    expect(a).not.toBe(b);
    expect(decryptField(keys, a, totpAad.active(user))).toBe('SECRET');
  });

  it('does not decrypt with another field or owner in the AAD', () => {
    const stored = encryptField(keys, 'SECRET', totpAad.pending(user));
    expect(() => decryptField(keys, stored, totpAad.active(user))).toThrow();
    expect(() => decryptField(keys, stored, totpAad.pending('other'))).toThrow();
  });

  it('decrypts old versions after a new key is added, and encrypts with the new one', () => {
    const v1 = encryptField(keys, 'OLD', 'aad');
    const rotated = parseEncryptionKeys(`v1:${keys.keys.get(1)!.toString('base64')},v2:${key()}`);
    expect(decryptField(rotated, v1, 'aad')).toBe('OLD');
    expect(encryptField(rotated, 'NEW', 'aad')).toMatch(/^v2:/);
  });

  it('rejects an unknown version, a malformed value and tampered data', () => {
    const stored = encryptField(keys, 'SECRET', 'aad');
    expect(() => decryptField(keys, stored.replace(/^v1:/, 'v9:'), 'aad')).toThrow('v9');
    expect(() => decryptField(keys, 'plain', 'aad')).toThrow('format');
    const raw = Buffer.from(stored.slice(3), 'base64');
    raw[14] = raw[14]! ^ 1;
    expect(() => decryptField(keys, `v1:${raw.toString('base64')}`, 'aad')).toThrow();
  });
});
