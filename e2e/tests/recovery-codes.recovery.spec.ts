import { expect, type Page, test } from '@playwright/test';

import {
  blankPageOnFailure,
  DEMO_TOTP_SECRET,
  expectNavigation,
  loginAsAdmin,
  submitPassword,
} from './support';
import { adminPassword, nextTotpCode, saveCredentials } from './totp';

// The lost-phone path (ticket 18, ADR-0005): new recovery codes, a login with one of them, a new
// authenticator, a new set, and a regular login with the new app. Runs in the `recovery` project,
// after `final`: logging in with a recovery code revokes every other session, and the admin's
// authenticator changes. No trace or screenshot, the raw results stay in `test-results-private/`
// (never uploaded) and a failed test leaves a blank page: they would hold the codes and the secret.
test.describe('recovery codes and a new authenticator', { tag: '@auth' }, () => {
  test.skip(!!DEMO_TOTP_SECRET, "would replace the demo admin's authenticator");
  // Four TOTP codes are used one after another and the API rejects a replayed step, so each wait
  // for the next 30 s window (nextTotpCode) can take up to 30 s: the scenario needs about 60 s.
  test.setTimeout(120_000);
  test.use({ storageState: { cookies: [], origins: [] } });
  test.afterEach(async ({ page }, testInfo) => blankPageOnFailure(page, testInfo));

  /** Generates the set on the codes step, saves it and finishes; returns the codes. */
  async function saveNewSet(page: Page): Promise<string[]> {
    await expect(page.getByRole('heading', { name: 'Nowe kody odzyskiwania' })).toBeVisible();
    await page.getByRole('button', { name: 'Wygeneruj kody' }).click();
    const list = page.getByRole('list', { name: 'Kody odzyskiwania' }).locator('li');
    await expect(list).toHaveCount(8);
    await expect(list).toHaveCount(0, { timeout: 1000 }); // PROBE: fails on purpose
    const codes = (await list.allTextContents()).map((c) => c.trim());
    await page.getByRole('checkbox', { name: /Zapisałem/ }).check();
    await page.getByRole('button', { name: 'Zakończ' }).click();
    await expect(page).toHaveURL(/\/admin\/calendar/);
    return codes;
  }

  test('lost phone: recovery code → new authenticator → new codes → regular login', async ({
    page,
  }) => {
    // A new set from the settings, after a code of the current app.
    await loginAsAdmin(page);
    await page.goto('/admin/settings/security');
    await page.getByRole('button', { name: 'Wygeneruj nowe kody' }).click();
    await page.getByLabel('Kod z aplikacji').fill(await nextTotpCode());
    await expectNavigation(page, /\/admin\/setup$/, () =>
      page.getByRole('button', { name: 'Dalej' }).click(),
    );
    const codes = await saveNewSet(page);
    await page.context().clearCookies();

    // The phone is gone: password and a recovery code, typed loosely.
    await submitPassword(page, adminPassword());
    await page.getByRole('button', { name: 'Użyj kodu odzyskiwania' }).click();
    await page.getByLabel('Kod odzyskiwania').fill(codes[0]!.replace('-', '').toLowerCase());
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page).toHaveURL(/\/admin\/calendar/);
    const banner = page.getByRole('status').filter({ hasText: 'Zalogowano kodem odzyskiwania' });
    await expect(banner).toContainText('Zostało 7 kodów.');

    // A new authenticator: after a recovery-code login the password is enough.
    await expectNavigation(page, /\/admin\/settings\/security\/authenticator$/, () =>
      banner.getByRole('link', { name: 'Zmień aplikację uwierzytelniającą' }).click(),
    );
    await expect(page.getByLabel('Kod z obecnej aplikacji')).toHaveCount(0);
    await page.getByLabel('Obecne hasło').fill(adminPassword());
    await page.getByRole('button', { name: 'Dalej' }).click();
    const key = (await page.getByTestId('totp-key').textContent())!.replace(/\s/g, '');
    saveCredentials(key, adminPassword());
    await page.getByLabel('Kod z aplikacji').fill(await nextTotpCode());
    await expectNavigation(page, /\/admin\/setup$/, () =>
      page.getByRole('button', { name: 'Przełącz na nową aplikację' }).click(),
    );
    await expect(page.getByText('Nowa aplikacja uwierzytelniająca działa')).toBeVisible();
    await saveNewSet(page);
    await expect(banner).toHaveCount(0);

    // The new app signs in; the banner is gone for good.
    await page.context().clearCookies();
    await loginAsAdmin(page);
    await expect(page.getByText('Zalogowano kodem odzyskiwania')).toHaveCount(0);
    await page.goto('/admin/settings/security');
    await expect(page.getByText('Zostało 8 niewykorzystanych kodów.')).toBeVisible();
  });
});
