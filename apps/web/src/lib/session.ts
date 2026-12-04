import {
  type MeResponse,
  MeResponseSchema,
  type RecoveryCodesStatusResponse,
  RecoveryCodesStatusResponseSchema,
} from '@selfbook/contracts';
import { cookies } from 'next/headers';

import { apiGet } from './api';

/** Name of the session cookie set by the API (spec §2.3). */
export const SESSION_COOKIE = 'sid';

/** `sid=<token>` for forwarding the session to the API, or null without a session cookie. */
export async function sessionCookieHeader(): Promise<string | null> {
  const sid = (await cookies()).get(SESSION_COOKIE)?.value;
  return sid ? `${SESSION_COOKIE}=${sid}` : null;
}

/**
 * Server-side session check for admin pages: asks the API about the `sid` cookie and returns the
 * session's login stage (plus the login email once it is `FULL`), or null without a valid
 * session. Throws if the API is unavailable, so an outage shows an error instead of a
 * misleading login form. Which screen a stage belongs to: `./login-stage`.
 */
export async function getSession(): Promise<MeResponse | null> {
  const cookie = await sessionCookieHeader();
  if (!cookie) return null;
  const res = await apiGet('/api/auth/me', { cookie });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Session check failed with HTTP ${res.status}`);
  return MeResponseSchema.parse(await res.json());
}

/**
 * For a session at `RECOVERY_CODES`: the set it may confirm without seeing the codes, and why a
 * new set is owed (ADR-0005). Null when the session is not at that step any more.
 */
export async function getRecoveryCodesStatus(): Promise<RecoveryCodesStatusResponse | null> {
  const cookie = await sessionCookieHeader();
  if (!cookie) return null;
  const res = await apiGet('/api/auth/recovery-codes/status', { cookie });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Recovery codes status failed with HTTP ${res.status}`);
  return RecoveryCodesStatusResponseSchema.parse(await res.json());
}
