/**
 * Browser-side calls to the admin API (same origin via Caddy, session cookie sent automatically).
 * Server components load data with `adminLoad` from `./admin-load` instead.
 */
import { ApiErrorSchema, type FieldError } from '@selfbook/contracts';

export type AdminResult =
  | { ok: true; status: number; body: unknown }
  | {
      ok: false;
      status: number;
      code: string | null;
      fields: FieldError[];
      /** Extra data of some error codes (parse it with the matching contracts schema). */
      details: unknown;
    };

/**
 * Browser-side call to the admin API (same origin via Caddy, session cookie sent automatically).
 * Never throws: network failures come back as `{ ok: false, status: 0 }`.
 */
export async function adminRequest(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<AdminResult> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: null, fields: [], details: undefined };
  }
  const json: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, body: json };
  const error = ApiErrorSchema.safeParse(json).data?.error;
  return {
    ok: false,
    status: res.status,
    code: error?.code ?? null,
    fields: error?.fields ?? [],
    details: error?.details,
  };
}

/** Browser-side GET from the admin API; null when the request fails or the body does not parse. */
export async function adminGet<T>(path: string, parse: (body: unknown) => T): Promise<T | null> {
  try {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) return null;
    return parse(await res.json());
  } catch {
    return null;
  }
}
