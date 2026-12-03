import { z } from 'zod';

/** Emails are compared and stored trimmed and lower-cased. */
export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Password rules (spec §2.2): code points after NFC normalization. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;

/**
 * The most a typed password may be before normalization (code points). One limit for setting and
 * for logging in: a decomposed (NFD) input is longer than its NFC form, and whatever was accepted
 * as a new password must also be accepted at login.
 */
export const PASSWORD_INPUT_MAX = 4 * PASSWORD_MAX;

/** `POST /api/auth/login` body. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(PASSWORD_INPUT_MAX),
});
export type LoginRequestInput = z.input<typeof LoginRequestSchema>;
export type LoginRequest = z.output<typeof LoginRequestSchema>;

/**
 * Login stage of a session (spec §2.3, ADR-0004). Only `FULL` reaches the panel; the others
 * allow just the endpoint of their step.
 */
export const LoginStageSchema = z.enum([
  'PASSWORD_CHANGE',
  'TOTP_SETUP',
  'RECOVERY_CODES',
  'TOTP_VERIFY',
  'FULL',
]);
export type LoginStage = z.infer<typeof LoginStageSchema>;

/** Response of every step: the stage the session is in now. */
export const StageResponseSchema = z.object({ stage: LoginStageSchema });
export type StageResponse = z.infer<typeof StageResponseSchema>;

/** `GET /api/auth/me`: the stage, plus the login email once the session is `FULL`. */
export const MeResponseSchema = z.discriminatedUnion('stage', [
  z.object({ stage: z.literal('FULL'), email: z.string() }),
  z.object({
    stage: z.enum(['PASSWORD_CHANGE', 'TOTP_SETUP', 'RECOVERY_CODES', 'TOTP_VERIFY']),
  }),
]);
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** `POST /api/auth/password` (stage `PASSWORD_CHANGE`). Rules are checked by the API (§2.2). */
export const PasswordChangeRequestSchema = z.object({
  newPassword: z.string().min(1).max(PASSWORD_INPUT_MAX),
});
export type PasswordChangeRequest = z.infer<typeof PasswordChangeRequestSchema>;

/** `POST /api/auth/totp/setup` and `POST /api/auth/totp/verify`: a 6-digit code. */
export const TotpCodeRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Expected 6 digits'),
});
export type TotpCodeRequestInput = z.input<typeof TotpCodeRequestSchema>;
export type TotpCodeRequest = z.output<typeof TotpCodeRequestSchema>;

/**
 * `POST /api/auth/totp/setup/start`: the draft secret as an `otpauth://` URI (QR code and the
 * manual key, which is its `secret` parameter). Never logged, never cached.
 */
export const TotpSetupStartResponseSchema = z.object({ otpauthUri: z.string() });
export type TotpSetupStartResponse = z.infer<typeof TotpSetupStartResponseSchema>;

/**
 * `POST /api/auth/recovery-codes`: a new set of 8 codes, shown once, with the salon name and the
 * login email that label the downloaded file.
 */
export const RecoveryCodesResponseSchema = z.object({
  batchId: z.uuid(),
  codes: z.array(z.string()).length(8),
  salonName: z.string(),
  email: z.string(),
});
export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponseSchema>;

/** `POST /api/auth/recovery-codes/confirm`: confirms exactly the set that was shown. */
export const RecoveryCodesConfirmRequestSchema = z.object({ batchId: z.uuid() });
export type RecoveryCodesConfirmRequest = z.infer<typeof RecoveryCodesConfirmRequestSchema>;

/** Error codes of the auth endpoints that clients branch on. */
export const AuthErrorCode = {
  InvalidCredentials: 'INVALID_CREDENTIALS',
  Unauthenticated: 'UNAUTHENTICATED',
  /** The session is in another stage; `details.stage` names it. */
  StageRequired: 'STAGE_REQUIRED',
  /** Wrong TOTP code; the 5th one in a session deletes it (then `UNAUTHENTICATED`). */
  InvalidCode: 'INVALID_CODE',
  /** The recovery codes to confirm were replaced by a newer set. */
  StaleBatch: 'STALE_BATCH',
} as const;

/** `details` of `401 STAGE_REQUIRED`. */
export const StageRequiredDetailsSchema = z.object({ stage: LoginStageSchema });

/** Field error `message` when the salon's public email equals the login email (spec §9.3). */
export const LOGIN_EMAIL_ERROR = 'LOGIN_EMAIL';

/** Field error `message` keys of a rejected new password (`VALIDATION_ERROR` on `newPassword`). */
export const PasswordProblemSchema = z.enum([
  'TOO_SHORT',
  'TOO_LONG',
  'CONTAINS_EMAIL',
  'COMMON',
  'SAME_AS_CURRENT',
]);
export type PasswordProblem = z.infer<typeof PasswordProblemSchema>;
