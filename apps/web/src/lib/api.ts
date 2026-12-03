/**
 * Base URL for server-side calls to the API. On the host it is the dev server;
 * in Docker Compose it is the `api` service. Browser calls use relative `/api/*` via Caddy.
 */
export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

/** Public origin of the site, for canonical URLs and JSON-LD. */
export const APP_ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:8080';

/** Every server-side call to the API has an explicit timeout. */
export const API_TIMEOUT_MS = 3_000;

/** Server-side GET to the API, never cached by Next (callers decide on caching). */
export function apiGet(path: string, init: { cookie?: string } = {}): Promise<Response> {
  return fetch(`${API_INTERNAL_URL}${path}`, {
    cache: 'no-store',
    headers: init.cookie ? { cookie: init.cookie } : undefined,
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
}
