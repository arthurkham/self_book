import {
  AuthErrorCode,
  type LoginStage,
  RecheckError,
  StageRequiredDetailsSchema,
} from '@selfbook/contracts';

/**
 * Which screen serves which login stage (spec §2.3, ADR-0004). The one table used by both the
 * server pages and the client forms; safe to import on either side.
 */
const STAGE_PATH: Record<LoginStage, string> = {
  PASSWORD_CHANGE: '/admin/setup',
  TOTP_SETUP: '/admin/setup',
  RECOVERY_CODES: '/admin/setup',
  TOTP_VERIFY: '/admin/login',
  FULL: '/admin',
};

export const LOGIN_PATH = '/admin/login';

/** Settings › Security › new authenticator (ADR-0005). */
export const REPLACE_AUTHENTICATOR_PATH = '/admin/settings/security/authenticator';

/** The login screen with a note that the unfinished login is over. */
export const LOGIN_ENDED_PATH = `${LOGIN_PATH}?ended=1`;

export function stagePath(stage: LoginStage): string {
  return STAGE_PATH[stage];
}

export type StepError =
  'invalidCode' | 'tooManyAttempts' | 'staleBatch' | 'draftExpired' | 'unexpected';

export type StepFailure = { kind: 'redirect'; path: string } | { kind: 'error'; error: StepError };

/** What a failed login step means: leave for another screen, or stay and show an error. */
export function stepFailure(result: {
  status: number;
  code: string | null;
  details?: unknown;
  fields?: { path: string; message: string }[];
}): StepFailure {
  if (result.code === AuthErrorCode.StageRequired) {
    const details = StageRequiredDetailsSchema.safeParse(result.details);
    if (details.success) return { kind: 'redirect', path: stagePath(details.data.stage) };
  }
  // Expired after 15 minutes, closed after too many wrong codes, or logged out elsewhere.
  if (result.code === AuthErrorCode.Unauthenticated) {
    return { kind: 'redirect', path: LOGIN_ENDED_PATH };
  }
  if (result.status === 429) return { kind: 'error', error: 'tooManyAttempts' };
  if (result.code === AuthErrorCode.InvalidCode) return { kind: 'error', error: 'invalidCode' };
  if (result.code === AuthErrorCode.StaleBatch) return { kind: 'error', error: 'staleBatch' };
  if (result.code === AuthErrorCode.DraftExpired) return { kind: 'error', error: 'draftExpired' };
  // A code checked again in an open session (re-issue, new authenticator).
  if (result.fields?.some((f) => f.message === RecheckError.WrongCode)) {
    return { kind: 'error', error: 'invalidCode' };
  }
  return { kind: 'error', error: 'unexpected' };
}
