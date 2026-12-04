import { describe, expect, it } from 'vitest';

import { NewPasswordFormSchema, PasswordChangeFormSchema } from './new-password';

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

describe('PasswordChangeFormSchema', () => {
  const change = (value: { currentPassword: string; newPassword: string; repeat: string }) =>
    PasswordChangeFormSchema.safeParse(value).error?.issues.map((i) => [i.path[0], i.message]) ??
    [];
  const good = 'a long enough passphrase';

  it('needs the current password and the same rules for the new one', () => {
    expect(change({ currentPassword: 'x', newPassword: good, repeat: good })).toEqual([]);
    expect(change({ currentPassword: '', newPassword: good, repeat: good })).toEqual([
      ['currentPassword', 'REQUIRED'],
    ]);
    expect(change({ currentPassword: 'x', newPassword: 'short', repeat: 'short' })).toEqual([
      ['newPassword', 'TOO_SHORT'],
    ]);
    expect(change({ currentPassword: 'x', newPassword: good, repeat: `${good}!` })).toEqual([
      ['repeat', 'MISMATCH'],
    ]);
  });
});
