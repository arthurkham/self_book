import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (spec §7 "Radar"), tagged by module (`@booking`, `@auth`).
 * `pnpm e2e` starts a throwaway Compose stack on http://localhost:8090 with an empty database,
 * runs these tests against it and removes the stack afterwards. `E2E_BASE_URL` points the tests
 * at another running stack instead.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  // The suite shares one database: run the files one after another.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8090',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
