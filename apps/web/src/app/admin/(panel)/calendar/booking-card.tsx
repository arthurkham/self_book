'use client';

import {
  type AdminBooking,
  AdminBookingSchema,
  type BookingStatus,
  CANCEL_REASON_MAX,
  canMove,
  checkStatusChange,
  formatPhoneInternational,
  INTL_LOCALE,
  type Locale,
  STATUS_TRANSITIONS,
} from '@selfbook/contracts';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { BookingStatusBadge } from '@/components/admin/bookings/status-badge';
import {
  Badge,
  Button,
  DescriptionList,
  Dialog,
  DialogHeader,
  Field,
  Inline,
  Stack,
  Text,
  Textarea,
} from '@/components/admin/ui';
import { adminGet, adminRequest } from '@/lib/admin-request';
import { formatDuration, formatServicePrice, serviceName } from '@/lib/format';

import styles from './calendar.module.scss';

type Message = 'stale' | 'error' | 'notStarted' | null;

/** Order of the status buttons in the card. */
const ACTIONS = ['CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'] as const;

/**
 * Booking card (spec §5.2, §9.1): side panel on desktop, full-screen sheet on the phone.
 * Opening it marks the booking as seen (badge, spec §5.5).
 */
export function BookingCard({
  bookingId,
  locale,
  timezone,
  currency,
  onClose,
  onChanged,
  onMove,
}: {
  bookingId: string | null;
  locale: Locale;
  timezone: string;
  currency: string;
  onClose: () => void;
  /** A status changed or the booking was acknowledged. */
  onChanged: () => void;
  /** "Move" was pressed (ticket 15): the screen opens the move dialog. */
  onMove: (bookingId: string) => void;
}) {
  const t = useTranslations('admin.bookingCard');
  const [booking, setBooking] = useState<AdminBooking | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(async (id: string) => {
    const data = await adminGet(`/api/admin/bookings/${id}`, (b) => AdminBookingSchema.parse(b));
    setBooking(data);
    setLoadFailed(data === null);
    return data;
  }, []);

  useEffect(() => {
    setMessage(null);
    setCancelling(false);
    setReason('');
    if (!bookingId) {
      setBooking(null);
      return;
    }
    void load(bookingId).then(async (data) => {
      if (data && data.acknowledgedAt === null) {
        const res = await adminRequest('POST', `/api/admin/bookings/${data.id}/acknowledge`);
        if (res.ok) onChanged();
      }
    });
  }, [bookingId, load, onChanged]);

  const changeStatus = async (status: BookingStatus) => {
    if (!booking) return;
    setBusy(true);
    setMessage(null);
    const res = await adminRequest('POST', `/api/admin/bookings/${booking.id}/status`, {
      status,
      version: booking.version,
      cancelReason: status === 'CANCELLED' ? reason : '',
    });
    setBusy(false);
    if (res.ok) {
      setBooking(AdminBookingSchema.parse(res.body));
      setCancelling(false);
      onChanged();
      return;
    }
    if (res.code === 'STALE_VERSION') {
      setMessage('stale');
      await load(booking.id);
    } else if (res.code === 'VISIT_NOT_STARTED') {
      setMessage('notStarted');
    } else {
      setMessage('error');
    }
  };

  const intl = INTL_LOCALE[locale];
  const when = (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intl, { ...options, timeZone: timezone }).format(new Date(iso));
  const time = (iso: string) => when(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  const now = Date.now();
  const actions = booking
    ? ACTIONS.filter((s) => STATUS_TRANSITIONS[booking.status].includes(s))
    : [];
  // Order (ticket 15a): Move, then status changes that are possible now, then "Cancel visit"
  // set apart. Completed / No-show stay hidden until the visit has started.
  const statusActions = booking
    ? actions.filter(
        (s) =>
          s !== 'CANCELLED' && checkStatusChange(booking.status, s, booking.startsAt, now) === 'ok',
      )
    : [];

  return (
    <Dialog open={bookingId !== null} onClose={onClose} placement="end" closeOnBackdrop>
      <DialogHeader title={t('title')} onClose={onClose} closeLabel={t('close')} />

      {!booking && !loadFailed && <Text tone="muted">{t('loading')}</Text>}
      {loadFailed && (
        <Text tone="danger" role="alert">
          {t('loadError')}
        </Text>
      )}

      {booking && (
        <>
          <Inline>
            <BookingStatusBadge status={booking.status} />
            <Text as="span" tone="muted">
              {booking.online ? t('sourceOnline') : t('sourceAdmin')}
            </Text>
          </Inline>

          <DescriptionList items={details(booking)} />

          {message && (
            <Text tone="danger" role="alert">
              {t(`messages.${message}`)}
            </Text>
          )}

          {cancelling ? (
            <Stack gap="sm">
              <Field label={t('cancelReason')} hint={t('cancelHint')}>
                <Textarea
                  rows={3}
                  maxLength={CANCEL_REASON_MAX}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <Inline>
                <Button onClick={() => setCancelling(false)}>{t('back')}</Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => void changeStatus('CANCELLED')}
                >
                  {t('confirmCancel')}
                </Button>
              </Inline>
            </Stack>
          ) : (
            <>
              {(canMove(booking.status, booking.startsAt, now) || statusActions.length > 0) && (
                <Inline>
                  {canMove(booking.status, booking.startsAt, now) && (
                    <Button onClick={() => onMove(booking.id)}>{t('move')}</Button>
                  )}
                  {statusActions.map((status) => (
                    <Button key={status} disabled={busy} onClick={() => void changeStatus(status)}>
                      {t(`actions.${status}`)}
                    </Button>
                  ))}
                </Inline>
              )}
              {actions.includes('CANCELLED') && (
                <div className={styles.dangerZone}>
                  <Button variant="danger" onClick={() => setCancelling(true)}>
                    {t('actions.CANCELLED')}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </Dialog>
  );

  /** The card's label–value rows; optional ones only when the booking has them. */
  function details(b: AdminBooking): { key: string; label: string; value: ReactNode }[] {
    const rows: ({ key: string; label: string; value: ReactNode } | false)[] = [
      {
        key: 'service',
        label: t('service'),
        value: b.items.map((i) => serviceName(i.serviceName, locale)).join(', '),
      },
      {
        key: 'when',
        label: t('when'),
        value: (
          <>
            {when(b.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            <br />
            {time(b.startsAt)}–{time(b.endsAt)}
            {b.blockedUntil !== b.endsAt && (
              <Text as="span" tone="muted">
                {' '}
                {t('bufferUntil', { time: time(b.blockedUntil) })}
              </Text>
            )}
          </>
        ),
      },
      {
        key: 'duration',
        label: t('duration'),
        value: formatDuration(b.items.reduce((sum, i) => sum + i.durationMin, 0)),
      },
      {
        key: 'price',
        label: t('price'),
        value: b.items
          .map((i) =>
            formatServicePrice(i, currency, locale, {
              from: (p) => t('priceFrom', { price: p }),
              onRequest: t('priceOnRequest'),
            }),
          )
          .join(' + '),
      },
      {
        key: 'client',
        label: t('client'),
        value: (
          <span className={styles.clientLine}>
            <Link href={`/admin/clients/${b.client.id}`}>{b.client.name}</Link>
            {b.clientName !== b.client.name && (
              <Text as="span" tone="muted">
                ({t('bookedAs', { name: b.clientName })})
              </Text>
            )}
            {b.client.isBlocked && <Badge tone="danger">{t('blocked')}</Badge>}
          </span>
        ),
      },
      !!b.client.phone && {
        key: 'phone',
        label: t('phone'),
        value: <a href={`tel:${b.client.phone}`}>{formatPhoneInternational(b.client.phone)}</a>,
      },
      (!!b.client.email || !!b.clientEmail) && {
        key: 'email',
        label: t('email'),
        value: (
          <span className={styles.clientLine}>
            {b.client.email && <a href={`mailto:${b.client.email}`}>{b.client.email}</a>}
            {/* Emails about this visit go to its own snapshot, not the card (ticket 15b). */}
            {b.clientEmail !== b.client.email && (
              <Text as="span" tone="muted">
                ({b.clientEmail ? t('visitEmail', { email: b.clientEmail }) : t('visitNoEmail')})
              </Text>
            )}
          </span>
        ),
      },
      !!b.comment && {
        key: 'comment',
        label: t('comment'),
        value: <span className={styles.preLine}>{b.comment}</span>,
      },
      {
        key: 'createdAt',
        label: t('createdAt'),
        value: when(b.createdAt, { dateStyle: 'medium', timeStyle: 'short' }),
      },
      !!b.cancelledAt && {
        key: 'cancelledAt',
        label: t('cancelledAt'),
        value: (
          <>
            {when(b.cancelledAt, { dateStyle: 'medium', timeStyle: 'short' })}
            {b.cancelReason && <span className={styles.preLine}> — {b.cancelReason}</span>}
          </>
        ),
      },
    ];
    return rows.filter((row) => row !== false);
  }
}
