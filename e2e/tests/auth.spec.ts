import { expect, test } from '@playwright/test';

import { submitPassword } from './support';
import { adminPassword, nextTotpCode, wrongTotpCode } from './totp';

test.describe('admin sign-in', { tag: '@auth' }, () => {
  // A browser without the session of the setup project.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('needs the right password and then the right code', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login/);

    await submitPassword(page, 'definitely-not-the-password');
    await expect(page.getByText('Nieprawidłowy e-mail lub hasło.')).toBeVisible();

    await submitPassword(page, adminPassword());
    const code = page.getByLabel('Kod z aplikacji');
    await expect(code).toBeVisible();
    // The password alone opens nothing.
    await page.goto('/admin/calendar');
    await expect(page).toHaveURL(/\/admin\/login/);

    await code.fill(wrongTotpCode());
    await page.getByRole('button', { name: 'Potwierdź' }).click();
    await expect(page.getByText(/Błędny lub już użyty kod/)).toBeVisible();

    await code.fill(await nextTotpCode());
    await page.getByRole('button', { name: 'Potwierdź' }).click();
    await expect(page).toHaveURL(/\/admin\/calendar/);
    await expect(page.getByRole('link', { name: 'Kalendarz' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
