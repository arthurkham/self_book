'use client';

import {
  type AdminBooking,
  AdminBookingSchema,
  canMove,
  formatDuration,
  INTL_LOCALE,
  type Locale,
  type MovePreview,
  MovePreviewSchema,
} from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { instantToLocal, zonedToInstant } from '@/components/admin/calendar/dates';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogHeader,
  Input,
  Notice,
  Text,
} from '@/components/admin/ui';
import { adminGet, adminRequest } from '@/lib/admin-request';
import { serviceName } from '@/lib/format';

import styles from './calendar.module.scss';

/** Open for a booking; `start` is the time it was dropped at (drag) or empty (form). */
export type MoveDialogState = { bookingId: string; start?: string; fromDrag: boolean } | null;

/**
 * `moved`: reload. `cancelled`: put a dragged booking back. `failed`: a confirmed drag was
 * refused (`SLOT_TAKEN`, `STALE_VERSION`): put it back, reload and explain.
 */
export type MoveResult =
  | { kind: 'moved' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; reason: 'slotTaken' | 'stale' | 'error' };

type Problem =
  | 'unchanged'
  | 'past'
  | 'started'
  | 'notMovable'
  | 'invalid'
  | 'slotTaken'
  | 'stale'
  | 'error'
  | null;

const PREVIEW_DEBOUNCE_MS = 400;

const PREVIEW_PROBLEMS: Record<string, Problem> = {
  MOVE_TO_PAST: 'past',
  BOOKING_STARTED: 'started',
  BOOKING_NOT_MOVABLE: 'notMovable',
  VALIDATION_ERROR: 'invalid',
};

/**
 * Move a booking (spec §9.1, ticket 15): one dialog for a drag on desktop and for the "Move"
 * button in the booking card. A live preview shows soft-check warnings and whether the time is
 * taken before the admin confirms; duration and buffer stay. The client can be emailed the new
 * time.
 */
export function MoveDialog({
  state,
  timezone,
  locale,
  onClose,
}: {
  state: MoveDialogState;
  timezone: string;
  locale: Locale;
  onClose: (result: MoveResult) => void;
}) {
  const t = useTranslations('admin.move');
  const [booking, setBooking] = useState<AdminBooking | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notify, setNotify] = useState(false);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  /** Why the last "Move" failed (form only); cleared when the time changes. */
  const [submitError, setSubmitError] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);

  // Each opening loads the booking fresh and starts from its time (or the drop time).
  useEffect(() => {
    if (!state) return;
    setBooking(null);
    setPreview(null);
    setProblem(null);
    setSubmitError(null);
    let cancelled = false;
    void adminGet(`/api/admin/bookings/${state.bookingId}`, (b) =>
      AdminBookingSchema.parse(b),
    ).then((b) => {
      if (cancelled) return;
      if (!b) {
        setProblem('error');
        return;
      }
      const start = instantToLocal(state.start ?? b.startsAt, timezone);
      setBooking(b);
      setDate(start.date);
      setTime(start.time);
      setNotify(b.clientEmail !== null);
    });
    return () => {
      cancelled = true;
    };
  }, [state, timezone]);

  const startsAt = booking && date && time ? zonedToInstant(date, time, timezone) : null;
  const unchanged =
    !!booking && startsAt !== null && Date.parse(startsAt) === Date.parse(booking.startsAt);
  const movable = !!booking && canMove(booking.status, booking.startsAt);

  useEffect(() => setSubmitError(null), [date, time]);

  // Live preview of the chosen time (debounced): warnings and "taken".
  useEffect(() => {
    if (!booking || !startsAt || !movable) return;
    setPreview(null);
    if (unchanged) {
      setProblem('unchanged');
      return;
    }
    setProblem(null);
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await adminRequest('POST', `/api/admin/bookings/${booking.id}/move/preview`, {
        startsAt,
      });
      if (cancelled) return;
      if (res.ok) {
        const parsed = MovePreviewSchema.parse(res.body);
        setPreview(parsed);
        setProblem(parsed.slotTaken ? 'slotTaken' : null);
      } else {
        setProblem(PREVIEW_PROBLEMS[res.code ?? ''] ?? 'error');
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [booking, startsAt, movable, unchanged]);

  const close = (result: MoveResult) => {
    setBooking(null);
    onClose(result);
  };

  const submit = async () => {
    if (!booking || !startsAt || !preview || problem) return;
    setBusy(true);
    // The admin saw the warnings in the preview: confirming the dialog accepts them.
    const res = await adminRequest('POST', `/api/admin/bookings/${booking.id}/move`, {
      startsAt,
      version: booking.version,
      notifyClient: notify && booking.clientEmail !== null,
      acceptWarnings: true,
    });
    setBusy(false);
    if (res.ok) return close({ kind: 'moved' });
    const reason =
      res.code === 'SLOT_TAKEN' ? 'slotTaken' : res.code === 'STALE_VERSION' ? 'stale' : 'error';
    if (state?.fromDrag) return close({ kind: 'failed', reason });
    // In the form the error stays in the form; a stale booking is reloaded.
    setSubmitError(reason);
    if (reason === 'stale') {
      const fresh = await adminGet(`/api/admin/bookings/${booking.id}`, (b) =>
        AdminBookingSchema.parse(b),
      );
      if (fresh) setBooking(fresh);
    }
  };

  const intl = INTL_LOCALE[locale];
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(intl, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone,
    }).format(new Date(iso));
  const clock = (iso: string) => instantToLocal(iso, timezone).time;
  const duration = booking ? booking.items.reduce((sum, i) => sum + i.durationMin, 0) : 0;
  const canSubmit = !!preview && !problem && !busy && movable;

  return (
    <Dialog
      open={state !== null}
      onClose={() => close({ kind: 'cancelled' })}
      form={{
        onSubmit: (e) => {
          e.preventDefault();
          void submit();
        },
      }}
    >
      <DialogHeader title={t('title')} />

      {!booking ? (
        <Text tone={problem ? 'danger' : 'muted'}>
          {problem ? t('problems.error') : t('loading')}
        </Text>
      ) : (
        <>
          <Text tone="muted">
            {booking.clientName} ·{' '}
            {booking.items.map((i) => serviceName(i.serviceName, locale)).join(', ')} ·{' '}
            {formatDuration(duration)}
          </Text>
          <Text>
            {t('current')}: <strong>{fmt(booking.startsAt)}</strong>
          </Text>

          {movable ? (
            <>
              <fieldset className={styles.rangeFields}>
                <legend className={styles.rangeLegend}>{t('newTime')}</legend>
                <Input
                  type="date"
                  aria-label={t('date')}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
                <Input
                  type="time"
                  step={300}
                  aria-label={t('time')}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  required
                />
              </fieldset>
              {preview && (
                <Text tone="muted">
                  {t('range', { start: clock(preview.startsAt), end: clock(preview.endsAt) })}
                </Text>
              )}

              {preview && preview.warnings.length > 0 && (
                <Notice role="alert">
                  <ul className={styles.warningList}>
                    {preview.warnings.map((w) => (
                      <li key={w}>{t(`warnings.${w}`)}</li>
                    ))}
                  </ul>
                </Notice>
              )}
              {(submitError ?? (problem !== 'unchanged' ? problem : null)) && (
                <Text tone="danger" role="alert">
                  {t(`problems.${submitError ?? problem!}`)}
                </Text>
              )}

              <Checkbox
                compact
                label={t('notifyClient')}
                checked={notify && booking.clientEmail !== null}
                disabled={booking.clientEmail === null}
                onChange={(e) => setNotify(e.target.checked)}
              />
              {booking.clientEmail === null && <Text tone="muted">{t('notifyNoEmail')}</Text>}
            </>
          ) : (
            <Text tone="danger" role="alert">
              {t('problems.notMovable')}
            </Text>
          )}
        </>
      )}

      <DialogActions>
        <Button onClick={() => close({ kind: 'cancelled' })}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={!canSubmit}>
          {t('move')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
