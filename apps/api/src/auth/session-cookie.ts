import type { CookieOptions, Response } from 'express';

import type { Env } from '../config/env';
import { SESSION_COOKIE } from './session-token';

/** `HttpOnly; Secure; SameSite=Strict; Path=/` (spec §2.3). `Secure` is off only for local http. */
function baseOptions(env: Env): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict', path: '/' };
}

export function setSessionCookie(res: Response, env: Env, token: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(env), expires: expiresAt });
}

export function clearSessionCookie(res: Response, env: Env): void {
  res.clearCookie(SESSION_COOKIE, baseOptions(env));
}
