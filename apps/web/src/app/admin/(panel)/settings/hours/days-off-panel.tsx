'use client';

import { type DaysOff, DaysOffSchema, type Locale } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { Button, Field, Input, Panel, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';

import styles from './hours.module.scss';

/** `2026-12-24` → `czwartek, 24 grudnia 2026`. */
function formatDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** Today (`YYYY-MM-DD`) in the salon timezone, the earliest date that can be added. */
function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** Dates when the salon is closed (holidays, vacation), spec §3. */
export function DaysOffPanel({
  initial,
  timezone,
  locale,
}: {
  initial: DaysOff;
  timezone: string;
  locale: Locale;
}) {
  const t = useTranslations('admin.schedule.daysOff');
  const [dates, setDates] = useState(initial.dates);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'invalid' | 'unexpected' | null>(null);

  const apply = async (request: Promise<Awaited<ReturnType<typeof adminRequest>>>) => {
    setBusy(true);
    setError(null);
    const res = await request;
    setBusy(false);
    if (res.ok) {
      setDates(DaysOffSchema.parse(res.body).dates);
      return true;
    }
    setError(res.code === 'VALIDATION_ERROR' ? 'invalid' : 'unexpected');
    return false;
  };

  const onAdd = async (event: FormEvent) => {
    event.preventDefault();
    if (!date) {
      setError('invalid');
      return;
    }
    if (await apply(adminRequest('POST', '/api/admin/schedule/days-off', { date }))) setDate('');
  };

  return (
    <Panel title={t('title')}>
      <Text tone="muted" size="sm">
        {t('hint')}
      </Text>
      <form className={styles.daysOffForm} onSubmit={onAdd} noValidate>
        <Field label={t('date')} className={styles.dateField}>
          <Input
            type="date"
            min={todayIn(timezone)}
            value={date}
            aria-invalid={error === 'invalid' || undefined}
            onChange={(e) => {
              setDate(e.target.value);
              setError(null);
            }}
          />
        </Field>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('add')}
        </Button>
      </form>
      <Text role="status" tone="danger" size="sm">
        {error && t(`errors.${error}`)}
      </Text>
      {dates.length === 0 ? (
        <Text tone="muted">{t('empty')}</Text>
      ) : (
        <ul className={styles.daysOffList}>
          {dates.map((d) => (
            <li key={d} className={styles.daysOffRow}>
              <span>{formatDate(d, locale)}</span>
              <Button
                disabled={busy}
                aria-label={t('removeLabel', { date: formatDate(d, locale) })}
                onClick={() =>
                  void apply(adminRequest('DELETE', `/api/admin/schedule/days-off/${d}`))
                }
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
