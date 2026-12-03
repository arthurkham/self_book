import { expect, test } from '@playwright/test';

import { adminApi, BASE_URL, loginAsAdmin } from './support';

const SERVICE = 'Pedicure E2E';

/**
 * A day opening at 09:00 about five weeks ahead: past the seeded demo bookings (up to three weeks
 * ahead) and inside the 60-day horizon. Mon, Tue, Wed or Fri: the default schedule opens Mon–Fri
 * at 09:00, the demo schedule opens Thursdays at 10:00 (`./scripts/demo.sh e2e`).
 */
function weekdayAhead(): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + 35);
  while ([0, 4, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

test.describe('time blocks', { tag: '@schedule' }, () => {
  let serviceId = '';

  test.beforeAll(async () => {
    const api = await adminApi();
    const res = await api.post('/api/admin/services', {
      data: {
        name: { pl: SERVICE, en: SERVICE },
        durationMin: 60,
        bufferAfterMin: 0,
        priceType: 'FIXED',
        priceMinor: 15000,
      },
    });
    expect(res.status()).toBe(201);
    serviceId = ((await res.json()) as { id: string }).id;
    await api.dispose();
  });

  test('a block created in the calendar removes landing slots; edit and delete restore them', async ({
    page,
    request,
  }) => {
    const date = weekdayAhead();
    const slotTimes = async () => {
      const res = await request.get(
        `${BASE_URL}/api/booking/slots?serviceId=${serviceId}&date=${date}`,
      );
      return ((await res.json()) as { slots: { time: string }[] }).slots.map((s) => s.time);
    };
    expect(await slotTimes()).toContain('09:00');

    await loginAsAdmin(page);
    await page.goto(`/admin/calendar?date=${date}`);

    // Create: the "+" button proposes 09:00–10:00 on a future day; extend it to 12:00.
    await page.getByRole('button', { name: 'Dodaj', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Co dodać?' })
      .getByRole('button', { name: 'Blokada czasu' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Nowa blokada czasu' });
    await expect(dialog.getByLabel('Godzina rozpoczęcia')).toHaveValue('09:00');
    await dialog.getByLabel('Godzina zakończenia').fill('12:00');
    await dialog.getByLabel('Komentarz').fill('Szkolenie E2E');
    await dialog.getByRole('button', { name: 'Zapisz' }).click();
    await expect(dialog).toBeHidden();

    const block = page.locator('[data-view]').getByText('Szkolenie E2E');
    await expect(block).toBeVisible();
    await expect.poll(slotTimes).not.toContain('09:00');
    expect((await slotTimes()).every((t) => t >= '12:00')).toBe(true);

    // Edit: shorten to 10:00.
    await block.click();
    const edit = page.getByRole('dialog', { name: 'Blokada czasu' });
    await edit.getByLabel('Godzina zakończenia').fill('10:00');
    await edit.getByRole('button', { name: 'Zapisz' }).click();
    await expect(edit).toBeHidden();
    await expect.poll(slotTimes).toContain('10:00');
    expect(await slotTimes()).not.toContain('09:00');

    // Delete.
    await page.locator('[data-view]').getByText('Szkolenie E2E').click();
    await edit.getByRole('button', { name: 'Usuń' }).click();
    await edit.getByRole('button', { name: 'Usuń' }).click();
    await expect(edit).toBeHidden();
    await expect(page.locator('[data-view]').getByText('Szkolenie E2E')).toHaveCount(0);
    await expect.poll(slotTimes).toContain('09:00');
  });
});
