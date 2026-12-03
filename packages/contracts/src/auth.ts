import { z } from 'zod';

/** Emails are compared and stored trimmed and lower-cased. */
export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** `POST /api/auth/login` body. */
export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(256),
});
export type LoginRequestInput = z.input<typeof LoginRequestSchema>;
export type LoginRequest = z.output<typeof LoginRequestSchema>;

/** The signed-in user, as returned by login and `GET /api/auth/me`. */
export const AuthUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  isSuperAdmin: z.boolean(),
  mustChangePassword: z.boolean(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const MeResponseSchema = z.object({ user: AuthUserSchema });
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** Error codes of the auth endpoints that clients branch on. */
export const AuthErrorCode = {
  InvalidCredentials: 'INVALID_CREDENTIALS',
  Unauthenticated: 'UNAUTHENTICATED',
} as const;
