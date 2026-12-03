'use client';

import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';

import FullCalendar, {
  type CalendarRef,
  type DatesSetInfo,
  type EventClickInfo,
  type EventDropInfo,
  type EventInput,
  type EventResizeDoneInfo,
} from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import listPlugin from '@fullcalendar/react/list';
import enGbLocale from '@fullcalendar/react/locales/en-gb';
import plLocale from '@fullcalendar/react/locales/pl';
import classicTheme from '@fullcalendar/react/themes/classic';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import type { BookingStatus, Locale } from '@selfbook/contracts';
import { useEffect, useMemo, useRef } from 'react';

import styles from './admin-calendar.module.scss';
import { BLOCK_COLOR, STATUS_COLOR } from './colors';
import { type CalendarView, localDateOf } from './dates';

// `AdminCalendar` (spec §9.1): the only place that knows about FullCalendar. Screens pass our
// own data model; FullCalendar is customized only through options, render hooks and CSS
// variables (admin-calendar.module.scss), never forked or patched.

export interface CalendarItem {
  id: string;
  kind: 'booking' | 'block';
  title: string;
  /** UTC instants. */
  start: string;
  end: string;
  status?: BookingStatus;
  isNew?: boolean;
  /** A booking that may be dragged to another time (ticket 15). */
  movable?: boolean;
  /**
   * Bookings: client and services for the two-line event in the day / week grid (ticket 15a);
   * `title` stays the one-line text for the list and month views.
   */
  client?: string;
  services?: string;
}

/** A dragged or resized item: its new UTC range and how to put it back. */
export interface CalendarChange {
  id: string;
  start: string;
  end: string;
  /** Puts the item back where it was (cancelled or refused change). */
  revert: () => void;
}

export interface CalendarRange {
  /** Visible range, UTC instants. */
  from: string;
  to: string;
}

const LOCALES = { pl: plLocale, en: enGbLocale } satisfies Record<Locale, unknown>;
const TIME = { hour: '2-digit', minute: '2-digit', hour12: false } as const;

/** FullCalendar view for our view; the phone gets a list instead of a 7-column week. */
function fcView(view: CalendarView, compact: boolean): string {
  if (view === 'day') return 'timeGridDay';
  if (view === 'week') return compact ? 'listWeek' : 'timeGridWeek';
  return 'dayGridMonth';
}

/** Phone month view: one "N" chip per day instead of every booking. */
function countsPerDay(items: CalendarItem[], timeZone: string): EventInput[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== 'booking') continue;
    const date = localDateOf(item.start, timeZone);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return [...counts].map(([date, n]) => ({
    id: `count-${date}`,
    start: date,
    allDay: true,
    title: String(n),
    color: '#1f2328',
    contrastColor: '#ffffff',
    extendedProps: { kind: 'count', date },
  }));
}

export function AdminCalendar({
  view,
  date,
  timeZone,
  locale,
  compact,
  items,
  slotMinTime,
  slotMaxTime,
  onRangeChange,
  onBookingClick,
  onBlockClick,
  onDayClick,
  onCreate,
  onBookingDrop,
  onBlockChange,
}: {
  view: CalendarView;
  /** Anchor date of the view (`YYYY-MM-DD` in the salon timezone). */
  date: string;
  timeZone: string;
  locale: Locale;
  /** Phone layout (< 768 px). */
  compact: boolean;
  items: CalendarItem[];
  slotMinTime: string;
  slotMaxTime: string;
  onRangeChange: (range: CalendarRange) => void;
  onBookingClick: (id: string) => void;
  /** A time block was clicked (its id without the `block-` prefix). */
  onBlockClick: (id: string) => void;
  /** A day was picked in the month view. */
  onDayClick: (date: string) => void;
  /**
   * The admin asked to create something at a time: a selected range on desktop, a tap on an
   * empty slot on the phone (UTC instants).
   */
  onCreate: (range: { start: string; end: string }) => void;
  /** Desktop: a movable booking was dropped at a new time (ticket 15); confirm or revert. */
  onBookingDrop: (change: CalendarChange) => void;
  /** Desktop: a time block was dragged or resized (id without the `block-` prefix). */
  onBlockChange: (change: CalendarChange) => void;
}) {
  const ref = useRef<CalendarRef>(null);
  const type = fcView(view, compact);
  const monthCounts = compact && view === 'month';
  const timeGrid = type.startsWith('timeGrid');
  // Dragging and resizing: desktop time grids only (day / week), never on the phone.
  const editable = timeGrid && !compact;

  // View and date are controlled by the screen (own toolbar).
  useEffect(() => {
    ref.current?.getApi().changeView(type, date);
  }, [type, date]);

  const events = useMemo<EventInput[]>(
    () =>
      monthCounts
        ? countsPerDay(items, timeZone)
        : items.map((item) => ({
            id: item.id,
            title: item.title,
            start: item.start,
            end: item.end,
            ...(item.kind === 'block'
              ? BLOCK_COLOR
              : { color: STATUS_COLOR[item.status ?? 'CONFIRMED'], contrastColor: '#ffffff' }),
            // Blocks move and resize; bookings only move (no resize in R1), when movable.
            startEditable: editable && (item.kind === 'block' || !!item.movable),
            durationEditable: editable && item.kind === 'block',
            extendedProps: {
              kind: item.kind,
              status: item.status,
              isNew: item.isNew,
              client: item.client,
              services: item.services,
            },
          })),
    [items, monthCounts, timeZone, editable],
  );

  const change = (info: EventDropInfo | EventResizeDoneInfo): CalendarChange => ({
    id: info.event.id.replace(/^block-/, ''),
    // `startStr` carries the offset of the salon timezone, like the other callbacks here.
    start: new Date(info.event.startStr).toISOString(),
    end: new Date(info.event.endStr).toISOString(),
    revert: info.revert,
  });

  const eventClass = ({ event }: { event: EventClickInfo['event'] }) => {
    const { kind, status, isNew } = event.extendedProps as {
      kind: string;
      status?: BookingStatus;
      isNew?: boolean;
    };
    if (kind === 'count') return styles.count!;
    if (kind === 'block') return styles.block!;
    return [styles.booking, styles[`status${status}`], isNew && styles.isNew]
      .filter(Boolean)
      .join(' ');
  };

  return (
    <div className={styles.calendar} data-view={type}>
      <FullCalendar
        ref={ref}
        plugins={[classicTheme, dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
        initialView={type}
        initialDate={date}
        timeZone={timeZone}
        locale={LOCALES[locale]}
        firstDay={1}
        headerToolbar={false}
        height="auto"
        allDaySlot={false}
        nowIndicator
        slotMinTime={slotMinTime}
        slotMaxTime={slotMaxTime}
        slotDuration="00:30:00"
        expandRows
        eventTimeFormat={TIME}
        slotHeaderFormat={TIME}
        displayEventEnd
        dayMaxEvents={compact ? false : 3}
        moreLinkClick={(info) => {
          onDayClick(localDateOf(info.date, timeZone));
          return 'none';
        }}
        events={events}
        eventClass={eventClass}
        datesSet={(info: DatesSetInfo) =>
          onRangeChange({
            from: new Date(info.startStr).toISOString(),
            to: new Date(info.endStr).toISOString(),
          })
        }
        eventClick={(info: EventClickInfo) => {
          const { kind, date: day } = info.event.extendedProps as { kind: string; date?: string };
          if (kind === 'booking') onBookingClick(info.event.id);
          if (kind === 'block') onBlockClick(info.event.id.replace(/^block-/, ''));
          if (kind === 'count' && day) onDayClick(day);
        }}
        // Day / week grid: "time · client" over the services (ticket 15a); default elsewhere.
        eventContent={(arg) => {
          const { client, services } = arg.event.extendedProps as {
            client?: string;
            services?: string;
          };
          if (!client || !arg.view.type.startsWith('timeGrid')) return true;
          return (
            <div className={styles.eventBody}>
              <div className={styles.eventLine}>
                <span className={styles.eventTime}>{arg.timeText}</span> {client}
              </div>
              {services && <div className={styles.eventLine}>{services}</div>}
            </div>
          );
        }}
        // The day view's title already names the day (ticket 15a).
        dayHeaders={view !== 'day'}
        snapDuration="00:15:00"
        eventDrop={(info: EventDropInfo) => {
          const { kind } = info.event.extendedProps as { kind: string };
          if (kind === 'booking') onBookingDrop(change(info));
          else if (kind === 'block') onBlockChange(change(info));
          else info.revert();
        }}
        eventResize={(info: EventResizeDoneInfo) => {
          const { kind } = info.event.extendedProps as { kind: string };
          if (kind === 'block') onBlockChange(change(info));
          else info.revert();
        }}
        // Desktop: drag across the time grid to select a range. On touch screens selecting
        // needs a long press, so a tap on an empty slot is used instead (dateClick below).
        selectable={timeGrid && !compact}
        selectMirror
        select={(info) => {
          ref.current?.getApi().unselect();
          onCreate({
            start: new Date(info.startStr).toISOString(),
            end: new Date(info.endStr).toISOString(),
          });
        }}
        dateClick={(info) => {
          if (view === 'month') {
            onDayClick(info.dateStr.slice(0, 10));
          } else if (timeGrid && compact) {
            const start = new Date(info.dateStr).toISOString();
            onCreate({ start, end: new Date(Date.parse(start) + 30 * 60_000).toISOString() });
          }
        }}
      />
    </div>
  );
}
