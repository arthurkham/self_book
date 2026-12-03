import { expect, test } from '@playwright/test';

import { ADMIN, loginAsAdmin } from './support';

test.describe('admin sign-in', { tag: '@auth' }, () => {
  test('rejects a wrong password and signs in with the right one', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login/);

    await page.getByLabel('E-mail').fill(ADMIN.email);
    await page.getByLabel('Hasło').fill('definitely-not-the-password');
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page.getByText('Nieprawidłowy e-mail lub hasło.')).toBeVisible();

    await loginAsAdmin(page);
    await expect(page.getByRole('link', { name: 'Kalendarz' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
