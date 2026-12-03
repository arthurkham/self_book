import { notFound, redirect } from 'next/navigation';

import { apiGet } from './api';
import { sessionCookieHeader } from './session';

/**
 * Server-side GET from the admin API with the visitor's session, for admin pages.
 * 401 → the login page; 404 → the admin "not found" page; any other failure throws (error page).
 * Browser-side calls use `adminGet` / `adminRequest` from `./admin-request`.
 */
export async function adminLoad<T>(path: string, parse: (body: unknown) => T): Promise<T> {
  const cookie = await sessionCookieHeader();
  const res = await apiGet(path, { cookie: cookie ?? undefined });
  if (res.status === 401) redirect('/admin/login');
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`${path} failed with HTTP ${res.status}`);
  return parse(await res.json());
}
