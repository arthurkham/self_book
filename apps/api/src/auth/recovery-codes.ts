import { randomInt } from 'node:crypto';

import { RECOVERY_CODE_INPUT_MAX } from '@selfbook/contracts';

/** Crockford Base32: no I, L, O, U (ADR-0004). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_CODE_COUNT = 8;
const CODE_CHARS = 10;

/** One code: 10 random Crockford characters (50 bits), shown as `XXXXX-XXXXX`. */
export function generateRecoveryCode(): string {
  let code = '';
  for (let i = 0; i < CODE_CHARS; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
}

/**
 * The form that is hashed and compared: upper case, without the dash and spaces, with the
 * Crockford substitutions (I, L → 1; O → 0). Null when it cannot be a code.
 */
export function normalizeRecoveryCode(input: string): string | null {
  if (input.length > RECOVERY_CODE_INPUT_MAX) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return code.length === CODE_CHARS && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}
