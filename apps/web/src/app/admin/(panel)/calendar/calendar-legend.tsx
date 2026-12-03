'use client';

import { useTranslations } from 'next-intl';

import { BLOCK_COLOR, STATUS_COLOR } from '@/components/admin/calendar/colors';

import styles from './calendar.module.scss';

const STATUSES = ['CONFIRMED', 'PENDING', 'COMPLETED', 'NO_SHOW'] as const;

/** What the calendar colours mean (ticket 15a): statuses, time blocks, not-yet-seen bookings. */
export function CalendarLegend() {
  const t = useTranslations('admin.calendar');
  const tStatus = useTranslations('admin.bookingStatus');
  return (
    <ul className={styles.legend} aria-label={t('legend.label')}>
      {STATUSES.map((status) => (
        <li key={status}>
          <span
            className={styles.swatch}
            style={{ background: STATUS_COLOR[status] }}
            aria-hidden="true"
          />
          {tStatus(status)}
        </li>
      ))}
      <li>
        <span
          className={styles.swatch}
          style={{ background: BLOCK_COLOR.color }}
          aria-hidden="true"
        />
        {t('timeBlock')}
      </li>
      <li>
        <span className={`${styles.swatch} ${styles.swatchNew}`} aria-hidden="true" />
        {t('legend.new')}
      </li>
    </ul>
  );
}
