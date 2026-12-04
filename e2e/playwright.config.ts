import { defineConfig, devices } from '@playwright/test';

import { STATE_FILE } from './tests/auth-files';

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
  projects: [
    // Signs the admin in once (on the E2E stack: the whole first login). No trace or screenshot:
    // they would hold the TOTP secret and the recovery codes.
    { name: 'setup', testMatch: /login\.setup\.ts/, use: { trace: 'off', screenshot: 'off' } },
    {
      name: 'chromium',
      testIgnore: /\.(final|recovery)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: STATE_FILE },
      dependencies: ['setup'],
    },
    // Tests that destroy the shared session (log out everywhere) run after everything else.
    {
      name: 'final',
      testMatch: /\.final\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['chromium'],
    },
    // The lost-phone path replaces the admin's authenticator and revokes every other session:
    // it runs last. No trace or screenshot: they would hold the recovery codes and the secret.
    {
      name: 'recovery',
      testMatch: /\.recovery\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], trace: 'off', screenshot: 'off' },
      dependencies: ['final'],
    },
  ],
});
