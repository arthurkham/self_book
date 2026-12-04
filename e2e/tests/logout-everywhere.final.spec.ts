import { expect, test } from '@playwright/test';

import { STATE_FILE } from './auth-files';
import { loginAsAdmin } from './support';

// Revokes every session, the one the setup project saved included: the `final` project runs this
// after all other tests.
test.describe('log out everywhere', { tag: '@auth' }, () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('ends this session and the one on another device', async ({ page, browser }) => {
    const otherDevice = await browser.newContext({ storageState: STATE_FILE });
    const other = await otherDevice.newPage();
    await other.goto('/admin/calendar');
    await expect(other).toHaveURL(/\/admin\/calendar/);

    await loginAsAdmin(page);
    await page.goto('/admin/settings/security');
    await page.getByRole('button', { name: 'Wyloguj wszystkie urządzenia' }).click();
    const dialog = page.getByRole('dialog', { name: 'Wylogować wszystkie urządzenia?' });
    await expect(dialog).toContainText('także na tym');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect(page).toHaveURL(/\/admin\/login/);

    await page.goto('/admin/calendar');
    await expect(page).toHaveURL(/\/admin\/login/);
    await other.reload();
    await expect(other).toHaveURL(/\/admin\/login/);
    await otherDevice.close();
  });
});
