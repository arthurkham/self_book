import { describe, expect, it } from 'vitest';

import { NewPasswordFormSchema } from './new-password';

const messages = (newPassword: string, repeat = newPassword) =>
  NewPasswordFormSchema.safeParse({ newPassword, repeat }).error?.issues.map((i) => i.message) ??
  [];

describe('NewPasswordFormSchema', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(messages('🙂'.repeat(11))).toEqual(['TOO_SHORT']);
    expect(messages('🙂'.repeat(12))).toEqual([]);
    expect(messages('a'.repeat(257))).toEqual(['TOO_LONG']);
  });

  it('requires a matching repeat, compared after NFC', () => {
    expect(messages('zażółć gęślą jaźń', 'zażółć gęślą jaźń'.normalize('NFD'))).toEqual([]);
    expect(messages('long enough password', 'long enough passw0rd')).toEqual(['MISMATCH']);
  });
});
