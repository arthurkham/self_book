'use client';

import {
  type Locale,
  type WorkingDay,
  type WorkingHours,
  WorkingHoursSchema,
} from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { Button, Checkbox, Input, Panel, StickyActions, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { weekdayName } from '@/lib/opening-hours';

import { SaveStatus, type SaveStatusValue } from '../save-status';
import styles from './hours.module.scss';

/**
 * `<input type="time">` cannot show 24:00, so midnight as a closing time is entered as 00:00
 * and stored as 24:00 (spec §3: working hours stay within one day).
 */
const endToInput = (end: string) => (end === '24:00' ? '00:00' : end);
const endFromInput = (value: string) => (value === '00:00' ? '24:00' : value);

/** Indexes (0 = Monday) of days whose hours are invalid. */
function invalidDays(hours: WorkingHours): Set<number> {
  const result = WorkingHoursSchema.safeParse(hours);
  if (result.success) return new Set();
  return new Set(
    result.error.issues
      .filter((i) => i.path[0] === 'days' && typeof i.path[1] === 'number')
      .map((i) => i.path[1] as number),
  );
}

/** One "from–to" pair per weekday; an unchecked day is a day off (spec §3). */
export function WorkingHoursForm({
  initial,
  timezone,
  locale,
}: {
  initial: WorkingHours;
  timezone: string;
  locale: Locale;
}) {
  const t = useTranslations('admin.schedule');
  const [days, setDays] = useState<WorkingDay[]>(initial.days);
  const [invalid, setInvalid] = useState<Set<number>>(new Set());
  const [status, setStatus] = useState<SaveStatusValue>(null);
  const [saving, setSaving] = useState(false);

  const update = (index: number, patch: Partial<WorkingDay>) => {
    setDays((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    setInvalid((prev) => {
      if (!prev.has(index)) return prev;
      const next = new Set(prev);
      next.delete(index);
      return next;
    });
    setStatus(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const hours = { days };
    const bad = invalidDays(hours);
    setInvalid(bad);
    if (bad.size > 0) {
      setStatus({ kind: 'error', message: 'invalid' });
      return;
    }
    setSaving(true);
    setStatus(null);
    const res = await adminRequest('PUT', '/api/admin/schedule/working-hours', hours);
    setSaving(false);
    if (res.ok) {
      setDays(WorkingHoursSchema.parse(res.body).days);
      setStatus({ kind: 'saved' });
    } else if (res.code === 'VALIDATION_ERROR') {
      setInvalid(
        new Set(res.fields.map((f) => Number(f.path.split('.')[1])).filter(Number.isInteger)),
      );
      setStatus({ kind: 'error', message: 'invalid' });
    } else {
      setStatus({ kind: 'error', message: 'unexpected' });
    }
  };

  return (
    <form onSubmit={onSubmit} noValidate>
      <Panel title={t('workingHours.title')}>
        <Text tone="muted" size="sm">
          {t('workingHours.hint', { timezone })} {t('workingHours.midnightHint')}
        </Text>
        <ul className={styles.hoursList}>
          {days.map((day, index) => {
            const name = weekdayName(day.weekday, locale);
            const error = invalid.has(index);
            return (
              <li key={day.weekday} className={styles.hoursRow}>
                <Checkbox
                  label={name}
                  className={styles.dayToggle}
                  checked={day.isWorking}
                  onChange={(e) => update(index, { isWorking: e.target.checked })}
                />
                {day.isWorking ? (
                  <div className={styles.hoursTimes}>
                    <Input
                      type="time"
                      step={300}
                      value={day.start}
                      aria-label={t('workingHours.from', { day: name })}
                      aria-invalid={error || undefined}
                      onChange={(e) => update(index, { start: e.target.value })}
                    />
                    <span aria-hidden="true">–</span>
                    <Input
                      type="time"
                      step={300}
                      value={endToInput(day.end)}
                      aria-label={t('workingHours.to', { day: name })}
                      aria-invalid={error || undefined}
                      onChange={(e) => update(index, { end: endFromInput(e.target.value) })}
                    />
                  </div>
                ) : (
                  <Text as="span" tone="muted">
                    {t('workingHours.dayOff')}
                  </Text>
                )}
                {error && (
                  <Text tone="danger" size="sm" role="alert" className={styles.hoursError}>
                    {t('workingHours.invalidDay')}
                  </Text>
                )}
              </li>
            );
          })}
        </ul>
        <StickyActions
          status={<SaveStatus status={status} saved={t('saved')} error={(m) => t(`errors.${m}`)} />}
        >
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t('saving') : t('save')}
          </Button>
        </StickyActions>
      </Panel>
    </form>
  );
}
