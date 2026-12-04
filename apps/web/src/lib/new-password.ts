import { PASSWORD_MAX, PASSWORD_MIN } from '@selfbook/contracts';
import { z } from 'zod';

/** Code points after NFC, as the API counts them (spec §2.2). */
const length = (value: string) => [...value.normalize('NFC')].length;

const newPassword = z.string().superRefine((value, ctx) => {
  if (length(value) < PASSWORD_MIN) ctx.addIssue({ code: 'custom', message: 'TOO_SHORT' });
  else if (length(value) > PASSWORD_MAX) ctx.addIssue({ code: 'custom', message: 'TOO_LONG' });
});

const repeatMatches = (v: { newPassword: string; repeat: string }) =>
  v.newPassword.normalize('NFC') === v.repeat.normalize('NFC');
const MISMATCH = { message: 'MISMATCH', path: ['repeat'] };

/**
 * The new password typed twice. Only what the browser can know: length and a matching repeat;
 * the API checks the rest (common, contains the email, same as current).
 */
export const NewPasswordFormSchema = z
  .object({ newPassword, repeat: z.string() })
  .refine(repeatMatches, MISMATCH);

/** Settings › Security › Password: the current password, then the new one typed twice. */
export const PasswordChangeFormSchema = z
  .object({ currentPassword: z.string().min(1, 'REQUIRED'), newPassword, repeat: z.string() })
  .refine(repeatMatches, MISMATCH);
