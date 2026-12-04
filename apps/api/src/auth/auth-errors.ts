import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { AuthErrorCode } from '@selfbook/contracts';

// Errors of the auth endpoints that clients branch on (`AuthErrorCode` in contracts).

export const invalidCredentials = () =>
  new UnauthorizedException({
    code: AuthErrorCode.InvalidCredentials,
    message: 'Invalid email or password',
  });

export const unauthenticated = () =>
  new UnauthorizedException({
    code: AuthErrorCode.Unauthenticated,
    message: 'Authentication required',
  });

export const invalidCode = () =>
  new UnauthorizedException({ code: AuthErrorCode.InvalidCode, message: 'Wrong code' });

export const staleBatch = () =>
  new ConflictException({
    code: AuthErrorCode.StaleBatch,
    message: 'These recovery codes cannot be confirmed any more',
  });

export const draftExpired = () =>
  new ConflictException({
    code: AuthErrorCode.DraftExpired,
    message: 'The new authenticator was not confirmed in time, start again',
  });

/**
 * The session was deleted after too many wrong codes or re-checks: the controller clears the
 * cookie.
 */
export class SessionClosedException extends UnauthorizedException {
  constructor() {
    super({
      code: AuthErrorCode.Unauthenticated,
      message: 'Too many wrong attempts, log in again',
    });
  }
}
