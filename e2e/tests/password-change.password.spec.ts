import { expect, test } from '@playwright/test';

import {
  BASE_URL,
  blankPageOnFailure,
  DEMO_TOTP_SECRET,
  loginAsAdmin,
  submitPassword,
} from './support';
import { adminPassword, nextTotpCode, savePassword } from './totp';

/** The password the scenario sets (test-only, on the throwaway E2E database). */
const NEW_PASSWORD = 'e2e-second-passphrase-789';

// Changing the password in Settings › Security (ticket 18, ADR-0005): the current password is
// checked again, the other devices are logged out, this one stays signed in, and the next login
// needs the new password. Runs in the `password` project, after `recovery`: it replaces the
// admin's password and revokes every other session. No trace or screenshot, the raw results stay
// in `test-results-private/` (never uploaded) and a failed test leaves a blank page: the scenario
// types passwords. The credentials file gets the new password only after a login with it worked.
test.describe('password change in the settings', { tag: '@auth' }, () => {
  test.skip(!!DEMO_TOTP_SECRET, "would replace the demo admin's password");
  // Three TOTP logins one after another: each wait for the next 30 s window (nextTotpCode) can
  // take up to 30 s.
  test.setTimeout(120_000);
  test.use({ storageState: { cookies: [], origins: [] } });
  test.afterEach(async ({ page }, testInfo) => blankPageOnFailure(page, testInfo));

  test('wrong and weak passwords are refused, a change logs the other device out', async ({
    page,
    browser,
  }) => {
    const oldPassword = adminPassword();
    await loginAsAdmin(page);
    const otherDevice = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'pl-PL',
      timezoneId: 'Europe/Warsaw',
    });
    try {
      const other = await otherDevice.newPage();
      await loginAsAdmin(other);

      await page.goto('/admin/settings/security');
      await expect(page.getByRole('heading', { name: 'Hasło', exact: true })).toBeVisible();
      const current = page.getByLabel('Obecne hasło', { exact: true });
      const next = page.getByLabel('Nowe hasło', { exact: true });
      const repeat = page.getByLabel('Powtórz nowe hasło', { exact: true });
      const submit = page.getByRole('button', { name: 'Zmień hasło' });
      const fill = async (currentPassword: string, newPassword: string) => {
        await current.fill(currentPassword);
        await next.fill(newPassword);
        await repeat.fill(newPassword);
        await submit.click();
      };

      // A wrong current password is refused; a weak new one is refused by the API.
      await fill('not-the-password-123', NEW_PASSWORD);
      await expect(page.getByText('Nieprawidłowe hasło.')).toBeVisible();
      await fill(oldPassword, 'qwerty123456');
      await expect(page.getByText('To hasło jest zbyt popularne')).toBeVisible();

      // The change: this device carries on, the form is empty again.
      await fill(oldPassword, NEW_PASSWORD);
      await expect(
        page.getByText('Hasło zostało zmienione. Pozostałe urządzenia zostały wylogowane.'),
      ).toBeVisible();
      await expect(current).toHaveValue('');
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Hasło', exact: true })).toBeVisible();

      // The other device lost its session.
      await other.goto('/admin/calendar');
      await expect(other).toHaveURL(/\/admin\/login/);
    } finally {
      await otherDevice.close();
    }

    // The old password is gone; the new one signs in (with a code of the same app).
    await page.context().clearCookies();
    await submitPassword(page, oldPassword);
    await expect(page.getByText('Nieprawidłowy e-mail lub hasło.')).toBeVisible();
    await submitPassword(page, NEW_PASSWORD);
    await page.getByLabel('Kod z aplikacji').fill(await nextTotpCode());
    await page.getByRole('button', { name: 'Potwierdź' }).click();
    await expect(page).toHaveURL(/\/admin\/calendar/);
    savePassword(NEW_PASSWORD);
  });
});
