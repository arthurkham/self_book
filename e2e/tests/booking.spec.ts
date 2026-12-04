import { expect, type Page, test } from '@playwright/test';

import { adminApi, PHONE, waitForLanding } from './support';

const SERVICE = 'Manicure E2E';
const GUEST = { name: 'Ewa Testowa', phone: '600 100 200' };

/** Picks the first day with free slots, moving to the next month while needed. */
async function pickFirstFreeDay(page: Page): Promise<void> {
  for (let month = 0; month < 3; month++) {
    const freeDay = page.locator('table button:not([disabled])').first();
    const noDates = page.getByText(/Brak wolnych terminów/);
    await expect(freeDay.or(noDates)).toBeVisible();
    if (await freeDay.isVisible()) {
      await freeDay.click();
      return;
    }
    await page.getByRole('button', { name: 'Następny miesiąc' }).click();
  }
  throw new Error('No free day within three months');
}

test.describe('guest booking', { tag: '@booking' }, () => {
  /** Unacknowledged bookings before the guest books: 0 on the E2E stack, more on the demo. */
  let newBefore = 0;

  test.beforeAll(async () => {
    // Runs on an empty database (E2E stack) and on the seeded demo (`./scripts/demo.sh e2e`):
    // a salon profile is set only when missing, and one own service is added.
    const api = await adminApi();
    const current = (await (await api.get('/api/admin/salon-settings')).json()) as {
      name?: string;
    };
    if (!current.name) {
      const salon = await api.put('/api/admin/salon-settings', {
        data: { name: 'Studio E2E', phone: '+48500600700' },
      });
      expect(salon.status()).toBe(200);
    }
    const badge = await api.get('/api/admin/bookings/unacknowledged');
    newBefore = ((await badge.json()) as { count: number }).count;
    const service = await api.post('/api/admin/services', {
      data: {
        name: { pl: SERVICE, en: SERVICE },
        durationMin: 60,
        bufferAfterMin: 15,
        priceType: 'FIXED',
        priceMinor: 12000,
      },
    });
    expect(service.status()).toBe(201);
    await api.dispose();
    await waitForLanding('/book', SERVICE);
  });

  test('a guest books on the phone and the booking appears in the admin calendar', async ({
    browser,
  }) => {
    // --- Guest, on a phone ---
    const guestContext = await browser.newContext({
      ...PHONE,
      storageState: { cookies: [], origins: [] },
    });
    const guest = await guestContext.newPage();
    await guest.goto('/');
    await guest.getByRole('link', { name: 'Zarezerwuj wizytę' }).first().click();
    await expect(guest).toHaveURL(/\/book/);

    await guest.getByRole('button', { name: new RegExp(SERVICE) }).click();
    await pickFirstFreeDay(guest);
    const time = guest.locator('ul button', { hasText: /^\d\d:\d\d$/ }).first();
    await expect(time).toBeVisible();
    const startTime = (await time.textContent())!.trim();
    await time.click();

    await guest.getByLabel('Imię i nazwisko').fill(GUEST.name);
    await guest.getByLabel('Telefon', { exact: true }).fill(GUEST.phone);
    await guest.getByRole('checkbox').check();
    await guest.getByRole('button', { name: 'Zarezerwuj' }).click();

    await expect(guest).toHaveURL(/\/booking\/[A-Za-z0-9_-]{22}$/);
    await expect(guest.getByRole('heading', { name: 'Rezerwacja potwierdzona' })).toBeVisible();
    await expect(guest.getByText(SERVICE)).toBeVisible();
    await expect(guest.getByText(new RegExp(`^${startTime}–`))).toBeVisible();
    // The confirmation page never shows the guest's personal data.
    await expect(guest.getByText(GUEST.name)).toHaveCount(0);
    await guestContext.close();

    // --- Admin, on a desktop ---
    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await admin.goto('/admin');

    const badge = admin.getByRole('button', { name: `Nowe rezerwacje: ${newBefore + 1}` });
    await expect(badge).toBeVisible();
    await badge.click();
    await admin.getByRole('link', { name: new RegExp(GUEST.name) }).click();

    // The calendar jumps to the booking's day and opens its card.
    const card = admin.getByRole('dialog', { name: 'Rezerwacja' });
    await expect(card).toBeVisible();
    await expect(card.getByText(GUEST.name)).toBeVisible();
    await expect(card.getByText(SERVICE)).toBeVisible();
    await expect(card.getByText(new RegExp(`${startTime}–`))).toBeVisible();
    await expect(card.getByText('Potwierdzona')).toBeVisible();

    await card.getByRole('button', { name: 'Zamknij' }).click();
    await expect(admin.locator('[data-view]').getByText(new RegExp(GUEST.name))).toBeVisible();
    // Opening the card marked the booking as seen.
    await expect(
      admin.getByRole('button', { name: `Nowe rezerwacje: ${newBefore}` }),
    ).toBeVisible();
    await adminContext.close();
  });
});
