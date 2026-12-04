import { describe, expect, it } from 'vitest';

import { generateRecoveryCode, normalizeRecoveryCode } from './recovery-codes';

describe('normalizeRecoveryCode', () => {
  it('ignores case, spaces and the hyphen', () => {
    expect(normalizeRecoveryCode('abcde-01234')).toBe('ABCDE01234');
    expect(normalizeRecoveryCode(' ABCDE 01234 ')).toBe('ABCDE01234');
  });

  it('reads O as 0 and I, L as 1 (Crockford)', () => {
    expect(normalizeRecoveryCode('ABCDE-OIL23')).toBe('ABCDE01123');
  });

  it('refuses anything that cannot be a code', () => {
    expect(normalizeRecoveryCode('123456')).toBeNull();
    expect(normalizeRecoveryCode('ABCDE-0123')).toBeNull();
    expect(normalizeRecoveryCode('ABCDE-012345')).toBeNull();
    expect(normalizeRecoveryCode('UUUUU-UUUUU')).toBeNull();
    expect(normalizeRecoveryCode('ABCDE-0123!')).toBeNull();
  });

  it('accepts every generated code as shown', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRecoveryCode();
      expect(normalizeRecoveryCode(code)).toBe(code.replace('-', ''));
    }
  });
});
