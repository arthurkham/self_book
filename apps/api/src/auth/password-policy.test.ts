import { describe, expect, it } from 'vitest';

import { normalizePassword, passwordProblem } from './password-policy';
import { generateRecoveryCodes, normalizeRecoveryCode } from './recovery-codes';

describe('password rules (ticket 17)', () => {
  const email = 'owner.salon.anna@example.com';

  it('counts code points after NFC', () => {
    expect(passwordProblem('a'.repeat(11), email)).toBe('TOO_SHORT');
    expect(passwordProblem('a'.repeat(257), email)).toBe('TOO_LONG');
    // 12 emoji: 12 code points, 24 UTF-16 units.
    expect(passwordProblem('🙂'.repeat(12), email)).toBeNull();
    // "é" written as e + combining accent: 21 code points raw, 11 after NFC.
    expect(passwordProblem('e\u0301'.repeat(10) + 'x', email)).toBe('TOO_SHORT');
    expect(normalizePassword('e\u0301')).toBe('é');
  });

  it('keeps compatibility characters distinct (NFC, not NFKC)', () => {
    expect(normalizePassword('①②③')).toBe('①②③');
  });

  it('rejects the email and its local part, case-insensitively', () => {
    expect(passwordProblem('Owner.Salon.Anna@Example.com', email)).toBe('CONTAINS_EMAIL');
    expect(passwordProblem('OWNER.SALON.ANNA', email)).toBe('CONTAINS_EMAIL');
  });

  it('rejects common passwords and accepts a passphrase', () => {
    expect(passwordProblem('qwerty123456', email)).toBe('COMMON');
    expect(passwordProblem('1q2w3e4r5t6y', email)).toBe('COMMON');
    expect(passwordProblem('correct horse battery staple', email)).toBeNull();
  });
});

describe('recovery codes (ticket 17)', () => {
  it('generates 8 distinct XXXXX-XXXXX Crockford codes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
  });

  it('accepts any case, with or without the dash, and Crockford look-alikes', () => {
    expect(normalizeRecoveryCode('ab1cd-ef0gh')).toBe('AB1CDEF0GH');
    expect(normalizeRecoveryCode('AB1CDEF0GH')).toBe('AB1CDEF0GH');
    expect(normalizeRecoveryCode('abicd-efogh')).toBe('AB1CDEF0GH');
    expect(normalizeRecoveryCode('ABCDE-FGHJ')).toBeNull();
    expect(normalizeRecoveryCode('ABCDE-FGHJU')).toBeNull();
  });
});
