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

/**
 * A password as typed: at most `PASSWORD_INPUT_MAX` code points, counted as the API counts them
 * (spec §2.2), not UTF-16 units. A code point is at most two units, so a cheap bound on the
 * length comes first and the exact count runs only on a string within it. Chain `.min(1)` where
 * an empty one is refused before anything else.
 */
const TypedPasswordSchema = z
  .string()
  .max(2 * PASSWORD_INPUT_MAX)
  .refine((value) => [...value].length <= PASSWORD_INPUT_MAX, { message: 'TOO_LONG' });

/** `POST /api/auth/login` body. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: TypedPasswordSchema.min(1),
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

/** How a session passed the second factor (ADR-0005). */
export const LoginMethodSchema = z.enum(['PASSWORD_TOTP', 'RECOVERY_CODE']);
export type LoginMethod = z.infer<typeof LoginMethodSchema>;

/** Response of every step: the stage the session is in now. */
export const StageResponseSchema = z.object({ stage: LoginStageSchema });
export type StageResponse = z.infer<typeof StageResponseSchema>;

/**
 * `GET /api/auth/me`: the stage; once the session is `FULL` also the login email, how the session
 * passed the second factor and how many recovery codes are left (null: no codes were ever issued,
 * a pre-configured local / demo admin).
 */
export const MeResponseSchema = z.discriminatedUnion('stage', [
  z.object({
    stage: z.literal('FULL'),
    email: z.string(),
    loginMethod: LoginMethodSchema,
    recoveryCodesLeft: z.number().int().min(0).nullable(),
  }),
  z.object({
    stage: z.enum(['PASSWORD_CHANGE', 'TOTP_SETUP', 'RECOVERY_CODES', 'TOTP_VERIFY']),
  }),
]);
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** `POST /api/auth/password` (stage `PASSWORD_CHANGE`). Rules are checked by the API (§2.2). */
export const PasswordChangeRequestSchema = z.object({
  newPassword: TypedPasswordSchema.min(1),
});
export type PasswordChangeRequest = z.infer<typeof PasswordChangeRequestSchema>;

/**
 * `POST /api/auth/password/change` (`FULL`, Settings › Security): the current password, checked
 * again (spec §2.3), and the new one. The rules for the new password are the same as at the first
 * login and are checked by the API; a refused rule or a wrong current password is a field error
 * (`newPassword` / `currentPassword`). On success the answer is `{ stage: 'FULL' }` and the cookie
 * carries the session's new id.
 */
export const SettingsPasswordChangeRequestSchema = z.object({
  currentPassword: TypedPasswordSchema.min(1),
  // An empty new password is not refused here: the API checks the current password first and
  // then answers `TOO_SHORT` like for any other password that breaks the rules.
  newPassword: TypedPasswordSchema,
});
export type SettingsPasswordChangeRequest = z.infer<typeof SettingsPasswordChangeRequestSchema>;

const TotpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Expected 6 digits');

/**
 * A 6-digit code: `POST /api/auth/totp/setup`, `/totp/verify`, `/totp/replace` (the new
 * authenticator) and `/recovery-codes/reissue` (the current one).
 */
export const TotpCodeRequestSchema = z.object({ code: TotpCodeSchema });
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

/**
 * `POST /api/auth/recovery-codes/confirm`: confirms exactly the set that was shown, or with
 * `saved` the set the session was opened with (its codes are no longer on the screen).
 */
export const RecoveryCodesConfirmRequestSchema = z.object({
  batchId: z.uuid(),
  saved: z.boolean().default(false),
});
export type RecoveryCodesConfirmRequestInput = z.input<typeof RecoveryCodesConfirmRequestSchema>;
export type RecoveryCodesConfirmRequest = z.output<typeof RecoveryCodesConfirmRequestSchema>;

/** Why a new set of recovery codes is owed (ADR-0005). */
export const RecoveryCodesRenewalSchema = z.enum(['REISSUE', 'NEW_AUTHENTICATOR']);
export type RecoveryCodesRenewal = z.infer<typeof RecoveryCodesRenewalSchema>;

/**
 * `GET /api/auth/recovery-codes/status` (stage `RECOVERY_CODES`): the set this session may confirm
 * without seeing its codes (opened with one of its codes, unused codes left), and why a new set is
 * owed, if it is.
 */
export const RecoveryCodesStatusResponseSchema = z.object({
  savedSet: z.object({ batchId: z.uuid(), codesLeft: z.number().int().min(1) }).nullable(),
  renewal: RecoveryCodesRenewalSchema.nullable(),
});
export type RecoveryCodesStatusResponse = z.infer<typeof RecoveryCodesStatusResponseSchema>;

/** The longest recovery input the API still reads; longer text is of the wrong shape. */
export const RECOVERY_CODE_INPUT_MAX = 64;

/**
 * `POST /api/auth/recovery-codes/use` (stage `TOTP_VERIFY`): a recovery code instead of the TOTP
 * code. Its shape is checked by the API, not here (case and hyphen ignored, `O` = `0`,
 * `I` / `L` = `1`): input that is empty or too long must reach the IP counter like any other
 * wrong input (ADR-0005), so this schema takes every string. The request size is limited by the
 * HTTP body limit.
 */
export const RecoveryCodeRequestSchema = z.object({ code: z.string() });
export type RecoveryCodeRequestInput = z.input<typeof RecoveryCodeRequestSchema>;
export type RecoveryCodeRequest = z.output<typeof RecoveryCodeRequestSchema>;

/** A recovery code as typed: 10 Crockford characters, case and separators ignored (ADR-0005). */
export const RECOVERY_CODE_PATTERN = /^[0-9A-Za-z]{5}[\s-]?[0-9A-Za-z]{5}$/;

/** The current password, checked again in an open session (spec §2.3). */
const CurrentPasswordSchema = TypedPasswordSchema.min(1);

/**
 * `POST /api/auth/totp/replace/start` (`FULL`): the current password, plus a code of the current
 * authenticator unless the session was opened with a recovery code. Answers the draft secret of
 * the new authenticator (`TotpSetupStartResponse`), valid 15 minutes.
 */
export const TotpReplaceStartRequestSchema = z.object({
  currentPassword: CurrentPasswordSchema,
  code: TotpCodeSchema.optional(),
});
export type TotpReplaceStartRequestInput = z.input<typeof TotpReplaceStartRequestSchema>;
export type TotpReplaceStartRequest = z.output<typeof TotpReplaceStartRequestSchema>;

/**
 * Field error `message`s of a refused re-check (`VALIDATION_ERROR` on `currentPassword` / `code`).
 * The 5th refused re-check in a row ends the session (`401 UNAUTHENTICATED`).
 */
export const RecheckError = {
  WrongPassword: 'WRONG_PASSWORD',
  WrongCode: 'WRONG_CODE',
  /** A TOTP code is needed: the session was not opened with a recovery code. Not counted. */
  CodeRequired: 'CODE_REQUIRED',
} as const;

/** Error codes of the auth endpoints that clients branch on. */
export const AuthErrorCode = {
  InvalidCredentials: 'INVALID_CREDENTIALS',
  Unauthenticated: 'UNAUTHENTICATED',
  /** The session is in another stage; `details.stage` names it. */
  StageRequired: 'STAGE_REQUIRED',
  /** Wrong TOTP code; the 5th one in a session deletes it (then `UNAUTHENTICATED`). */
  InvalidCode: 'INVALID_CODE',
  /**
   * The recovery codes to confirm were replaced by a newer set, belong to a set a renewal must
   * replace, or (`saved`) cannot be confirmed without being shown.
   */
  StaleBatch: 'STALE_BATCH',
  /** The draft of a new authenticator is gone (15 minutes passed): start the replacement again. */
  DraftExpired: 'DRAFT_EXPIRED',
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
