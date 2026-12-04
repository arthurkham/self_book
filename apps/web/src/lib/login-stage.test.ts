import { LoginStageSchema } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import { LOGIN_ENDED_PATH, stagePath, stepFailure } from './login-stage';

describe('stagePath', () => {
  it('sends every stage to its screen', () => {
    expect(Object.fromEntries(LoginStageSchema.options.map((s) => [s, stagePath(s)]))).toEqual({
      PASSWORD_CHANGE: '/admin/setup',
      TOTP_SETUP: '/admin/setup',
      RECOVERY_CODES: '/admin/setup',
      TOTP_VERIFY: '/admin/login',
      FULL: '/admin',
    });
  });
});

describe('stepFailure', () => {
  it('follows the stage named by STAGE_REQUIRED', () => {
    const failure = stepFailure({
      status: 401,
      code: 'STAGE_REQUIRED',
      details: { stage: 'TOTP_VERIFY' },
    });
    expect(failure).toEqual({ kind: 'redirect', path: '/admin/login' });
  });

  it('goes back to the password when the session is gone', () => {
    expect(stepFailure({ status: 401, code: 'UNAUTHENTICATED' })).toEqual({
      kind: 'redirect',
      path: LOGIN_ENDED_PATH,
    });
  });

  it.each([
    [429, 'TOO_MANY_REQUESTS', 'tooManyAttempts'],
    [401, 'INVALID_CODE', 'invalidCode'],
    [409, 'STALE_BATCH', 'staleBatch'],
    [409, 'DRAFT_EXPIRED', 'draftExpired'],
    [500, null, 'unexpected'],
    [0, null, 'unexpected'],
  ])('stays on the step for HTTP %i %s', (status, code, error) => {
    expect(stepFailure({ status, code })).toEqual({ kind: 'error', error });
  });

  it('reads a wrong code checked again in an open session as a wrong code', () => {
    expect(
      stepFailure({
        status: 400,
        code: 'VALIDATION_ERROR',
        fields: [{ path: 'code', message: 'WRONG_CODE' }],
      }),
    ).toEqual({ kind: 'error', error: 'invalidCode' });
  });
});
