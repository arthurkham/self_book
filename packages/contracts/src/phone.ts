import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';

/** Default region for numbers written without a country code (spec §6). */
export const DEFAULT_PHONE_REGION = 'PL';

/** Parses a phone number as typed by a person and normalizes it to E.164, or returns null. */
export function toE164(input: string): string | null {
  const parsed = parsePhoneNumberFromString(input, DEFAULT_PHONE_REGION);
  return parsed?.isValid() ? parsed.number : null;
}

/** A valid phone number, normalized to E.164 (`+48123456789`). */
export const PhoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const e164 = toE164(value);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'Invalid phone number' });
      return z.NEVER;
    }
    return e164;
  });

/** Same as `PhoneSchema`, but an empty string means "not set". */
export const OptionalPhoneSchema = z
  .string()
  .trim()
  .pipe(z.union([z.literal(''), PhoneSchema]));

/** `+48500600700` → `+48 500 600 700` for display. Unparseable input is returned unchanged. */
export function formatPhoneInternational(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}
