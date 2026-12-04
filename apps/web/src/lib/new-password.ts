import { PASSWORD_MAX, PASSWORD_MIN } from '@selfbook/contracts';
import { z } from 'zod';

/** Code points after NFC, as the API counts them (spec §2.2). */
const length = (value: string) => [...value.normalize('NFC')].length;

/**
 * The new password typed twice. Only what the browser can know: length and a matching repeat;
 * the API checks the rest (common, contains the email, same as current).
 */
export const NewPasswordFormSchema = z
  .object({
    newPassword: z.string().superRefine((value, ctx) => {
      if (length(value) < PASSWORD_MIN) ctx.addIssue({ code: 'custom', message: 'TOO_SHORT' });
      else if (length(value) > PASSWORD_MAX) ctx.addIssue({ code: 'custom', message: 'TOO_LONG' });
    }),
    repeat: z.string(),
  })
  .refine((v) => v.newPassword.normalize('NFC') === v.repeat.normalize('NFC'), {
    message: 'MISMATCH',
    path: ['repeat'],
  });
