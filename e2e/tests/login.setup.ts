import { readFile } from 'node:fs/promises';

import { expect, type Page, test as setup } from '@playwright/test';

import { STATE_FILE } from './auth-files';
import {
  ADMIN,
  blankPageOnFailure,
  DEMO_TOTP_SECRET,
  loginAsAdmin,
  submitPassword,
} from './support';
import { nextTotpCode, saveCredentials } from './totp';

/** The password the wizard sets on the empty E2E database (test-only). */
const NEW_PASSWORD = 'e2e-changed-passphrase-456';

async function firstLogin(page: Page): Promise<void> {
  await submitPassword(page, ADMIN.password);

  // Step 1: a new password.
  await expect(page).toHaveURL(/\/admin\/setup/);
  await page.getByLabel('Nowe hasło', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Powtórz nowe hasło').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Zapisz hasło' }).click();

  // Step 2: add the secret to the "authenticator" through the manual key.
  await expect(page.getByRole('img', { name: /Kod QR/ })).toBeVisible();
  const key = (await page.getByTestId('totp-key').textContent())!.replace(/\s/g, '');
  saveCredentials(key, NEW_PASSWORD);
  await page.getByLabel('Kod z aplikacji').fill(await nextTotpCode());
  await page.getByRole('button', { name: 'Potwierdź' }).click();

  // The panel stays closed until the recovery codes are confirmed.
  await expect(page.getByRole('button', { name: 'Wygeneruj kody' })).toBeVisible();
  await page.goto('/admin/calendar');
  await expect(page).toHaveURL(/\/admin\/setup/);

  // Step 3: recovery codes. A reload loses the shown set; the screen then warns that a new one
  // cancels it.
  const generate = page.getByRole('button', { name: 'Wygeneruj kody' });
  const codes = page.getByRole('list', { name: 'Kody odzyskiwania' }).locator('li');
  await generate.click();
  await expect(codes).toHaveCount(8);
  await page.reload();
  await expect(page.getByText('Nowy zestaw unieważnia kody odzyskiwania')).toBeVisible();
  await generate.click();
  await expect(codes).toHaveCount(8);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz .txt' }).click();
  const file = await readFile(await (await download).path(), 'utf8');
  // Booleans on purpose: a failing `toContain` / `toMatch` would quote the whole file, which
  // holds the recovery codes, into the error text.
  expect(file.includes(`Login: ${ADMIN.email}`), 'the file names the login').toBe(true);
  expect(/^Data: \d{4}-\d{2}-\d{2}$/m.test(file), 'the file has the date').toBe(true);

  const finish = page.getByRole('button', { name: 'Zakończ' });
  await expect(finish).toBeDisabled();
  await page.getByRole('checkbox', { name: /Zapisałem/ }).check();
  await finish.click();
  await expect(page).toHaveURL(/\/admin\/calendar/);
}

// The wizard shows the TOTP key and the recovery codes: keep them out of the error snapshot.
setup.afterEach(async ({ page }, testInfo) => blankPageOnFailure(page, testInfo));

setup('the admin signs in', { tag: '@auth' }, async ({ page }) => {
  if (DEMO_TOTP_SECRET) {
    // A running demo: its admin is configured already (`./scripts/demo.sh e2e`).
    saveCredentials(DEMO_TOTP_SECRET, ADMIN.password);
    await loginAsAdmin(page);
  } else {
    // The empty E2E stack: the whole first login through the UI.
    await firstLogin(page);
  }
  await page.context().storageState({ path: STATE_FILE });
});
