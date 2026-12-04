import {
  type APIRequestContext,
  expect,
  type Page,
  request,
  type Response,
  test,
  type TestInfo,
} from '@playwright/test';

import { STATE_FILE } from './auth-files';
import { adminPassword, nextTotpCode } from './totp';

// Shared setup for the E2E tests. Values match compose.e2e.yaml.

export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8090';
export const ADMIN = {
  email: process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com',
  /** The bootstrap password; the first login on the E2E stack replaces it. */
  password: process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-password-123',
};

/** Set only against the demo, whose admin has TOTP already; the E2E stack has none. */
export const DEMO_TOTP_SECRET = process.env.E2E_ADMIN_TOTP_SECRET;

/** Phone-sized browser context options (daily-ops screens are checked at 360 px, spec §9.2). */
export const PHONE = {
  viewport: { width: 360, height: 760 },
  isMobile: true,
  hasTouch: true,
} as const;

/** An API client with the session of the setup project, for setting up data quickly. */
export async function adminApi(): Promise<APIRequestContext> {
  const api = await request.newContext({
    baseURL: BASE_URL,
    storageState: STATE_FILE,
    // State-changing requests must come from our own origin (spec §2.3).
    extraHTTPHeaders: { Origin: new URL(BASE_URL).origin },
  });
  const res = await api.get('/api/auth/me');
  expect(res.status(), 'admin session of the setup project').toBe(200);
  return api;
}

/** Fills the password form of the login page. */
export async function submitPassword(page: Page, password: string): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('E-mail').fill(ADMIN.email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
}

/** A regular login of the configured admin: password, code, calendar. */
export async function loginAsAdmin(page: Page): Promise<void> {
  await submitPassword(page, adminPassword());
  await page.getByLabel('Kod z aplikacji').fill(await nextTotpCode());
  await page.getByRole('button', { name: 'Potwierdź' }).click();
  await expect(page).toHaveURL(/\/admin\/calendar/);
}

/**
 * The landing caches the salon profile and services for up to 10 s (spec §9.3), and the stack's
 * own health checks already filled that cache. Waits until a server-rendered page shows `text`.
 */
export async function waitForLanding(path: string, text: string): Promise<void> {
  const api = await request.newContext({ baseURL: BASE_URL });
  await expect
    .poll(async () => (await (await api.get(path)).text()).includes(text), {
      message: `${path} shows "${text}"`,
      timeout: 30_000,
      intervals: [1_000],
    })
    .toBe(true);
  await api.dispose();
}

/** Path and query of a URL, without Next's `_rsc` cache key. */
function pathOf(url: string): string {
  const u = new URL(url);
  u.searchParams.delete('_rsc');
  return `${u.pathname}${u.search}`;
}

/**
 * Runs `action` and waits for the page to reach `expected`. If it does not, the error (and a test
 * annotation) says which path the page is on instead and how the page and router requests on
 * the way were answered: status, redirect target, redirected from. Paths only: no page content.
 */
export async function expectNavigation(
  page: Page,
  expected: RegExp,
  action: () => Promise<void>,
): Promise<void> {
  const answers: string[] = [];
  const record = (response: Response) => {
    const req = response.request();
    // Full page loads, and the router's own requests of client-side navigations (RSC).
    if (!req.isNavigationRequest() && req.headers()['rsc'] !== '1') return;
    const headers = response.headers();
    const target =
      headers['location'] ?? headers['x-nextjs-redirect'] ?? headers['x-action-redirect'];
    const from = req.redirectedFrom();
    answers.push(
      [
        `${response.status()} ${req.method()} ${pathOf(response.url())}`,
        target ? `redirect → ${target}` : null,
        from ? `redirected from ${pathOf(from.url())}` : null,
      ]
        .filter(Boolean)
        .join(', '),
    );
  };
  page.on('response', record);
  try {
    await action();
    await expect(page).toHaveURL(expected);
  } catch (err) {
    const report = `expected path ${expected}, actual ${pathOf(page.url())}; answers: ${
      answers.join(' | ') || 'none'
    }`;
    test.info().annotations.push({ type: 'navigation', description: report });
    throw new Error(`Navigation failed: ${report}`, { cause: err });
  } finally {
    page.off('response', record);
  }
}

/**
 * On a failed test, empties the page before Playwright snapshots it for `error-context.md`: the
 * screens of these tests show recovery codes and TOTP keys. This covers the snapshot taken after
 * the hooks; the one a failing `expect` stores earlier is kept out of CI by the private output
 * directory of these projects (playwright.config.ts).
 */
export async function blankPageOnFailure(page: Page, testInfo: TestInfo): Promise<void> {
  if (testInfo.status !== testInfo.expectedStatus) await page.goto('about:blank');
}
