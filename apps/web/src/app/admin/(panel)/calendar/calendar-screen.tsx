'use client';

import {
  AdminBookingListSchema,
  canMove,
  INTL_LOCALE,
  type Locale,
  type TimeBlock,
  TimeBlockListSchema,
} from '@selfbook/contracts';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type {
  CalendarChange,
  CalendarItem,
  CalendarRange,
} from '@/components/admin/calendar/admin-calendar';
import {
  type CalendarView,
  defaultBlockRange,
  defaultBookingStart,
  localDateOf,
  shiftDate,
  viewTitle,
} from '@/components/admin/calendar/dates';
import { Button, Checkbox, Notice, Segmented, Text, useToast } from '@/components/admin/ui';
import { adminGet, adminRequest } from '@/lib/admin-request';
import { BOOKINGS_CHANGED, notifyBookingsChanged } from '@/lib/bookings-events';
import { serviceName } from '@/lib/format';

import { BookingCard } from './booking-card';
import { CalendarLegend } from './calendar-legend';
import {
  BookingDialog,
  type BookingDialogState,
  type BookingServiceOption,
} from './booking-dialog';
import { CreateChoiceDialog } from './create-choice-dialog';
import { MoveDialog, type MoveDialogState, type MoveResult } from './move-dialog';
import { TimeBlockDialog, type TimeBlockDialogState } from './time-block-dialog';
import styles from './calendar.module.scss';

// Client-only (ticket 15a): FullCalendar formats labels with the browser's Intl data, which
// differs from Node's, so a server render would not match on hydration.
const AdminCalendar = dynamic(
  () => import('@/components/admin/calendar/admin-calendar').then((m) => m.AdminCalendar),
  { ssr: false, loading: () => <div className={styles.calendarLoading} /> },
);

const VIEWS: CalendarView[] = ['day', 'week', 'month'];
const PHONE_QUERY = '(max-width: 767px)';

function useIsPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(PHONE_QUERY);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

const isView = (v: string | null): v is CalendarView => VIEWS.includes(v as CalendarView);
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * The calendar screen: own toolbar (works the same on every device), data loading for the
 * visible range, and the booking card. View, date and the open booking live in the URL
 * (`?view=day&date=2026-12-01&booking=<id>`), so the badge can link straight to a booking.
 */
export function CalendarScreen({
  locale,
  timezone,
  currency,
  slotMinTime,
  slotMaxTime,
  workingDays,
  services,
}: {
  locale: Locale;
  timezone: string;
  currency: string;
  slotMinTime: string;
  slotMaxTime: string;
  /** Working hours (Monday first), for the default start of a manual booking. */
  workingDays: { weekday: number; isWorking: boolean; start: string }[];
  /** Services the admin can book (ticket 14). */
  services: BookingServiceOption[];
}) {
  const t = useTranslations('admin.calendar');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const isPhone = useIsPhone();

  const today = localDateOf(new Date(), timezone);
  const view: CalendarView = isView(params.get('view'))
    ? (params.get('view') as CalendarView)
    : 'day';
  const date = isDate(params.get('date')) ? params.get('date')! : today;
  const openBookingId = params.get('booking');
  /** "New booking" on a client card (ticket 15a): `?newBookingFor=<clientId>`. */
  const newBookingFor = params.get('newBookingFor');

  const [range, setRange] = useState<CalendarRange | null>(null);
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [blocks, setBlocks] = useState<Map<string, TimeBlock>>(new Map());
  const [blockDialog, setBlockDialog] = useState<TimeBlockDialogState>(null);
  /** "Booking / Time block?" for a range (time block) and a proposed booking start. */
  const [createChoice, setCreateChoice] = useState<{
    start: string;
    end: string;
    bookingStart: string;
  } | null>(null);
  const [bookingDialog, setBookingDialog] = useState<BookingDialogState>(null);
  const [moveDialog, setMoveDialog] = useState<MoveDialogState>(null);
  /** Puts a dragged booking back if the move is cancelled or refused. */
  const revertDrop = useRef<(() => void) | null>(null);
  const [toast, showToast] = useToast();
  const [showCancelled, setShowCancelled] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [otherTimezone, setOtherTimezone] = useState(false);

  useEffect(() => {
    setOtherTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone !== timezone);
  }, [timezone]);

  const navigate = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const load = useCallback(async () => {
    if (!range) return;
    const query = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
    const [bookings, blocks] = await Promise.all([
      adminGet(`/api/admin/bookings?${query}&includeCancelled=${showCancelled}`, (b) =>
        AdminBookingListSchema.parse(b),
      ),
      adminGet(`/api/admin/time-blocks?${query}`, (b) => TimeBlockListSchema.parse(b)),
    ]);
    if (!bookings || !blocks) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
    setBlocks(new Map(blocks.items.map((b) => [b.id, b])));
    setItems([
      ...blocks.items.map<CalendarItem>((b) => ({
        id: `block-${b.id}`,
        kind: 'block',
        title: b.comment || t('timeBlock'),
        start: b.startsAt,
        end: b.endsAt,
      })),
      ...bookings.items.map<CalendarItem>((b) => ({
        id: b.id,
        kind: 'booking',
        title: [b.clientName, ...b.serviceNames.map((n) => serviceName(n, locale))].join(' · '),
        client: b.clientName,
        services: b.serviceNames.map((n) => serviceName(n, locale)).join(', '),
        start: b.startsAt,
        end: b.endsAt,
        status: b.status,
        isNew: b.isNew,
        movable: canMove(b.status, b.startsAt),
      })),
    ]);
  }, [range, showCancelled, locale, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh when a booking changes here or the badge sees new ones.
  useEffect(() => {
    const onChange = () => void load();
    window.addEventListener(BOOKINGS_CHANGED, onChange);
    return () => window.removeEventListener(BOOKINGS_CHANGED, onChange);
  }, [load]);

  const intlLocale = INTL_LOCALE[locale];

  /** Active bookings overlapping [start, end): a block over them only gets a warning. */
  const overlappingBookings = useCallback(
    (start: string, end: string) =>
      items.filter(
        (i) => i.kind === 'booking' && i.status !== 'CANCELLED' && i.start < end && i.end > start,
      ).length,
    [items],
  );

  useEffect(() => {
    if (!newBookingFor) return;
    setBookingDialog({
      start: defaultBookingStart(date, timezone, workingDays),
      clientId: newBookingFor,
    });
    navigate({ newBookingFor: null });
  }, [newBookingFor, date, timezone, workingDays, navigate]);

  const onBookingDrop = (change: CalendarChange) => {
    revertDrop.current = change.revert;
    setMoveDialog({ bookingId: change.id, start: change.start, fromDrag: true });
  };

  const onMoveClosed = (result: MoveResult) => {
    setMoveDialog(null);
    const revert = revertDrop.current;
    revertDrop.current = null;
    if (result.kind === 'moved') {
      notifyBookingsChanged();
      return;
    }
    revert?.();
    if (result.kind === 'failed') {
      notifyBookingsChanged();
      showToast(t(`toast.${result.reason}`));
    }
  };

  /** Desktop drag / resize of a time block: saved at once (ticket 15). */
  const onBlockChange = async (change: CalendarChange) => {
    const block = blocks.get(change.id);
    if (!block) return change.revert();
    const res = await adminRequest('PUT', `/api/admin/time-blocks/${block.id}`, {
      startsAt: change.start,
      endsAt: change.end,
      comment: block.comment,
      version: block.version,
    });
    if (res.ok) {
      const overlap = overlappingBookings(change.start, change.end);
      if (overlap > 0) showToast(t('toast.blockOverlap', { count: overlap }));
    } else {
      change.revert();
      showToast(
        t(res.code === 'STALE_VERSION' || res.status === 404 ? 'toast.stale' : 'toast.error'),
      );
    }
    void load();
  };

  return (
    <div className={styles.screen} data-layout="wide">
      {otherTimezone && <Notice role="note">{t('timezoneNotice', { timezone })}</Notice>}

      <div className={styles.toolbar}>
        <div className={styles.nav}>
          <Button
            icon
            aria-label={t('previous')}
            onClick={() => navigate({ date: shiftDate(view, date, -1) })}
          >
            ‹
          </Button>
          <Button disabled={date === today} onClick={() => navigate({ date: null })}>
            {t('today')}
          </Button>
          <Button
            icon
            aria-label={t('next')}
            onClick={() => navigate({ date: shiftDate(view, date, 1) })}
          >
            ›
          </Button>
        </div>
        <h1 className={styles.title} aria-live="polite">
          {viewTitle(view, date, intlLocale)}
        </h1>
        <Segmented
          className={styles.views}
          label={t('viewLabel')}
          value={view}
          onChange={(v) => navigate({ view: v === 'day' ? null : v })}
          items={VIEWS.map((v) => ({ key: v, label: t(`views.${v}`) }))}
        />
      </div>

      <div className={styles.optionsRow}>
        <CalendarLegend />
        <Checkbox
          compact
          label={t('showCancelled')}
          checked={showCancelled}
          onChange={(e) => setShowCancelled(e.target.checked)}
        />
      </div>

      {loadError && (
        <Text tone="danger" role="alert">
          {t('loadError')}{' '}
          <Button variant="link" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </Text>
      )}

      <AdminCalendar
        view={view}
        date={date}
        timeZone={timezone}
        locale={locale}
        compact={isPhone}
        items={items}
        slotMinTime={slotMinTime}
        slotMaxTime={slotMaxTime}
        onRangeChange={setRange}
        onBookingClick={(id) => navigate({ booking: id })}
        onDayClick={(day) => navigate({ view: null, date: day })}
        onBlockClick={(id) => {
          const block = blocks.get(id);
          if (block) setBlockDialog({ mode: 'edit', block });
        }}
        onCreate={(range) => setCreateChoice({ ...range, bookingStart: range.start })}
        onBookingDrop={onBookingDrop}
        onBlockChange={(change) => void onBlockChange(change)}
      />

      <Button
        variant="primary"
        className={styles.fab}
        aria-label={t('create')}
        title={t('create')}
        onClick={() =>
          setCreateChoice({
            ...defaultBlockRange(date, timezone),
            bookingStart: defaultBookingStart(date, timezone, workingDays),
          })
        }
      >
        +
      </Button>

      <CreateChoiceDialog
        open={createChoice !== null}
        onClose={() => setCreateChoice(null)}
        onBooking={() => {
          if (createChoice) setBookingDialog({ start: createChoice.bookingStart });
          setCreateChoice(null);
        }}
        onTimeBlock={() => {
          if (createChoice) {
            setBlockDialog({ mode: 'create', start: createChoice.start, end: createChoice.end });
          }
          setCreateChoice(null);
        }}
      />

      <BookingDialog
        state={bookingDialog}
        timezone={timezone}
        locale={locale}
        services={services}
        onClose={() => setBookingDialog(null)}
        onCreated={notifyBookingsChanged}
      />

      <TimeBlockDialog
        state={blockDialog}
        timezone={timezone}
        overlappingBookings={overlappingBookings}
        onClose={() => setBlockDialog(null)}
        onSaved={() => void load()}
      />

      <MoveDialog state={moveDialog} timezone={timezone} locale={locale} onClose={onMoveClosed} />

      {toast}

      <BookingCard
        bookingId={openBookingId}
        locale={locale}
        timezone={timezone}
        currency={currency}
        onClose={() => navigate({ booking: null })}
        onChanged={notifyBookingsChanged}
        onMove={(id) => {
          navigate({ booking: null });
          setMoveDialog({ bookingId: id, fromDrag: false });
        }}
      />
    </div>
  );
}
