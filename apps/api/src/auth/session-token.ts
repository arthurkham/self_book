import { createHash, randomBytes } from 'node:crypto';

/** Name of the session cookie (spec §2.3). */
export const SESSION_COOKIE = 'sid';

/** 256-bit random token, base64url-encoded (43 characters). Goes into the cookie only. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 (hex) of the token: the only form in which a session id is stored. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/**
 * Extracts a well-formed session token from a raw `Cookie` header.
 * Anything malformed is treated as "no session" without touching the database.
 */
export function readSessionToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return TOKEN_FORMAT.test(value) ? value : null;
  }
  return null;
}
