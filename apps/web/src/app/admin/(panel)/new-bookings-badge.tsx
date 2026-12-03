'use client';

import {
  INTL_LOCALE,
  type Locale,
  UnacknowledgedBookingsSchema,
  type UnacknowledgedBookings,
} from '@selfbook/contracts';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { localDateOf } from '@/components/admin/calendar/dates';
import { Button, Text } from '@/components/admin/ui';
import { adminGet } from '@/lib/admin-request';
import { BOOKINGS_CHANGED, notifyBookingsChanged } from '@/lib/bookings-events';
import { serviceName } from '@/lib/format';

import styles from './shell.module.scss';

/** How often the badge asks for new bookings (spec §5.5). */
export const BADGE_POLL_MS = 30_000;

/**
 * "New bookings" badge in the admin header (spec §5.5): polls unacknowledged bookings,
 * lists the newest; each entry opens the booking in the calendar (which acknowledges it).
 */
export function NewBookingsBadge({ locale, timezone }: { locale: Locale; timezone: string }) {
  const t = useTranslations('admin.newBookings');
  const [data, setData] = useState<UnacknowledgedBookings | null>(null);
  const [open, setOpen] = useState(false);
  const lastCount = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const next = await adminGet('/api/admin/bookings/unacknowledged', (b) =>
      UnacknowledgedBookingsSchema.parse(b),
    );
    if (!next) return;
    setData(next);
    // A new booking arrived: let the calendar reload too.
    if (lastCount.current !== null && next.count > lastCount.current) notifyBookingsChanged();
    lastCount.current = next.count;
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, BADGE_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onChange = () => void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(BOOKINGS_CHANGED, onChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(BOOKINGS_CHANGED, onChange);
    };
  }, [refresh]);

  // Close the list on an outside click or Esc.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const count = data?.count ?? 0;
  const intl = INTL_LOCALE[locale];
  const when = (iso: string) =>
    new Intl.DateTimeFormat(intl, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone,
    }).format(new Date(iso));

  return (
    <div className={styles.badgeRoot} ref={root}>
      <Button
        icon
        className={styles.badgeButton}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={t('label', { count })}
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {count > 0 && <span className={styles.badgeCount}>{count > 99 ? '99+' : count}</span>}
      </Button>
      {open && (
        <div className={styles.badgePanel}>
          <p className={styles.badgePanelTitle}>{t('title')}</p>
          {count === 0 ? (
            <Text tone="muted">{t('empty')}</Text>
          ) : (
            <ul className={styles.badgeList}>
              {data!.items.map((item) => (
                <li key={item.id}>
                  <Link
                    className={styles.badgeItem}
                    href={`/admin/calendar?date=${localDateOf(item.startsAt, timezone)}&booking=${item.id}`}
                    onClick={() => setOpen(false)}
                  >
                    <span className={styles.badgeItemMain}>
                      {item.clientName} ·{' '}
                      {item.serviceNames.map((n) => serviceName(n, locale)).join(', ')}
                    </span>
                    <Text as="span" tone="muted">
                      {when(item.startsAt)}
                    </Text>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {count > (data?.items.length ?? 0) && (
            <Text tone="muted">{t('more', { count: count - data!.items.length })}</Text>
          )}
        </div>
      )}
    </div>
  );
}
