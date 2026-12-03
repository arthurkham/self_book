// Postgres error helpers shared by modules that map constraint violations to API errors.

/** SQLSTATE of an EXCLUDE constraint violation. */
export const EXCLUSION_VIOLATION = '23P01';

/** SQLSTATE of a unique violation. */
export const UNIQUE_VIOLATION = '23505';

/** SQLSTATE of a pg error, looking through wrappers such as Drizzle's `DrizzleQueryError`. */
export function pgErrorCode(err: unknown): string | undefined {
  for (let e = err, depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
