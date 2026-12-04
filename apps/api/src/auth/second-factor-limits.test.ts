import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import {
  CODE_USER_FAILURE_LIMIT,
  PASSWORD_RECHECK_USER_LIMIT,
  RECOVERY_IP_LIMIT,
  SecondFactorLimits,
  TOTP_IP_LIMIT,
} from './second-factor-limits';

describe('SecondFactorLimits', () => {
  const now = 1_000_000;
  /** A new IP per attempt: only the account limit is under test. */
  const totp = (limits: SecondFactorLimits, i: number, at = now) =>
    limits.totp(`ip-${i}`, 'user', at);

  it('counts attempts in flight against the account', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT; i++) totp(limits, i);
    expect(() => totp(limits, 99)).toThrow(HttpException);
  });

  it('gives back an attempt whose code was right, once', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < 100; i++) {
      const attempt = totp(limits, i);
      attempt.right();
      attempt.right();
    }
    for (let i = 100; i < 100 + CODE_USER_FAILURE_LIMIT; i++) totp(limits, i);
    expect(() => totp(limits, 999)).toThrow(HttpException);
  });

  it('forgets wrong codes after 15 minutes', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT; i++) totp(limits, i);
    expect(() => totp(limits, 99, now + 15 * 60_000)).not.toThrow();
  });

  it('counts TOTP and recovery codes against one account limit', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT - 1; i++) totp(limits, i);
    limits.recovery('ip-r', 'user', now, true)!.finish();
    expect(() => totp(limits, 99)).toThrow(HttpException);
    expect(() => limits.recovery('ip-s', 'user', now, true)).toThrow(HttpException);
  });

  it('keeps separate IP limits for TOTP and recovery codes', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < RECOVERY_IP_LIMIT; i++) {
      const attempt = limits.recovery('ip', `user-${i}`, now, true)!;
      attempt.right();
      attempt.finish();
    }
    expect(() => limits.recovery('ip', 'other', now, true)).toThrow(HttpException);
    // The TOTP limit of the same IP is untouched: a TOTP code still works, and the reverse.
    for (let i = 0; i < TOTP_IP_LIMIT; i++) limits.totp('ip', `user-${i}`, now).right();
    expect(() => limits.totp('ip', 'other', now)).toThrow(HttpException);
  });

  it('counts a malformed recovery code against the IP only', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < RECOVERY_IP_LIMIT; i++) {
      expect(limits.recovery('ip', 'user', now, false)).toBeNull();
    }
    expect(() => limits.recovery('ip', 'user', now, true)).toThrow(HttpException);
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT; i++) totp(limits, i);
    expect(() => totp(limits, 99)).toThrow(HttpException);
  });

  it('allows one recovery check per account at a time', () => {
    const limits = new SecondFactorLimits();
    const first = limits.recovery('ip-1', 'user', now, true)!;
    expect(() => limits.recovery('ip-2', 'user', now, true)).toThrow(HttpException);
    expect(() => limits.recovery('ip-3', 'other', now, true)).not.toThrow();
    first.finish();
    expect(() => limits.recovery('ip-4', 'user', now, true)).not.toThrow();
  });

  it('refuses a re-check without counting anything when one factor is over its limit', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < PASSWORD_RECHECK_USER_LIMIT; i++) {
      limits.recheck(`ip-${i}`, 'user', now, { password: true, code: false });
    }
    expect(() => limits.recheck('ip-x', 'user', now, { password: true, code: true })).toThrow(
      HttpException,
    );
    // The refused request did not take a code attempt.
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT; i++) totp(limits, 100 + i);
    expect(() => totp(limits, 999)).toThrow(HttpException);
  });

  it('gives back a right password while a wrong code stays counted', () => {
    const limits = new SecondFactorLimits();
    for (let i = 0; i < CODE_USER_FAILURE_LIMIT; i++) {
      const { password } = limits.recheck(`ip-${i}`, 'user', now, { password: true, code: true });
      password!.right();
    }
    // Twenty right passwords with wrong codes: the codes are at their limit, the password is not.
    expect(() => limits.recheck('ip-a', 'user', now, { password: true, code: true })).toThrow(
      HttpException,
    );
    expect(() =>
      limits.recheck('ip-b', 'user', now, { password: true, code: false }),
    ).not.toThrow();
  });
});
