import { PASSWORD_MAX, PASSWORD_MIN, type PasswordProblem } from '@selfbook/contracts';
import { dictionary } from '@zxcvbn-ts/language-common';

// Spec §2.2 / NIST SP 800-63B: length only, no composition rules.

/**
 * Common passwords long enough to pass the length rule, from the zxcvbn-ts common list
 * (MIT). Shorter entries are rejected by the length rule anyway.
 */
const COMMON = new Set(
  (dictionary['passwords-common'] as string[])
    .filter((p) => [...p].length >= PASSWORD_MIN)
    .map((p) => p.normalize('NFC').toLowerCase()),
);

/** Every new password is normalized the same way before it is checked and hashed. */
export function normalizePassword(password: string): string {
  return password.normalize('NFC');
}

/**
 * Rules for a new password (the "not the current password" rule needs the stored hash and is
 * checked by the caller). Length counts Unicode code points after NFC.
 */
export function passwordProblem(
  password: string,
  email: string,
): Exclude<PasswordProblem, 'SAME_AS_CURRENT'> | null {
  const normalized = normalizePassword(password);
  const length = [...normalized].length;
  if (length < PASSWORD_MIN) return 'TOO_SHORT';
  if (length > PASSWORD_MAX) return 'TOO_LONG';
  const lower = normalized.toLowerCase();
  const mail = email.trim().toLowerCase();
  if (lower === mail || lower === mail.split('@')[0]) return 'CONTAINS_EMAIL';
  if (COMMON.has(lower)) return 'COMMON';
  return null;
}
