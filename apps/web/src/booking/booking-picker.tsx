'use client';

import { type Availability, AvailabilitySchema, type Slot, SlotsSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { BookingForm } from './booking-form';
import styles from './booking.module.scss';
import { addMonths, formatLocalDate, monthGrid, monthOf, weekdayHeaders } from './calendar';

export interface PickerService {
  id: string;
  name: string;
  /** Pre-formatted duration and price, e.g. `60 min · 120 zł`. */
  meta: string;
}

export interface PickerGroup {
  title: string | null;
  services: PickerService[];
}

type Load<T> =
  { state: 'idle' } | { state: 'loading' } | { state: 'error' } | { state: 'ok'; data: T };

async function getJson<T>(
  url: string,
  parse: (body: unknown) => T,
  signal: AbortSignal,
): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parse(await res.json());
}

/**
 * Only the latest request of a kind may update the state (ticket 15b): a slow answer for date A
 * arriving after the guest picked date B would otherwise show A's times under B, and the form
 * would book A. Starting a request aborts the previous one; a superseded answer is dropped.
 */
function useLatestRequest() {
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  return useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    return controller.signal;
  }, []);
}

/**
 * Guest booking (spec §7): service → date (month calendar) → time → guest details.
 * All dates and times are in the salon timezone, as returned by the API.
 */
export function BookingPicker({
  groups,
  locale,
  timezone,
  initialMonth,
  initialServiceId,
  privacyPolicyVersion,
  salonPhone,
}: {
  groups: PickerGroup[];
  locale: string;
  timezone: string;
  /** Current month in the salon timezone. */
  initialMonth: string;
  initialServiceId: string | null;
  /** Version of the privacy policy text the guest can open, recorded with the consent. */
  privacyPolicyVersion: string;
  /** Salon phone for display (may be empty). */
  salonPhone: string;
}) {
  const t = useTranslations('landing.booking');
  const services = groups.flatMap((g) => g.services);
  const [serviceId, setServiceId] = useState<string | null>(
    services.some((s) => s.id === initialServiceId) ? initialServiceId : null,
  );
  const [month, setMonth] = useState(initialMonth);
  const [availability, setAvailability] = useState<Load<Availability>>({ state: 'idle' });
  const [date, setDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<Load<Slot[]>>({ state: 'idle' });
  const [slot, setSlot] = useState<Slot | null>(null);
  const [otherTimezone, setOtherTimezone] = useState(false);
  // Once opened, the form stays (with its data) even if the chosen time is lost.
  const [formOpen, setFormOpen] = useState(false);
  const timeStep = useRef<HTMLElement>(null);
  // The calendar is rendered after hydration only: month and weekday names come from `Intl`,
  // whose output may differ between the server and the browser (a hydration mismatch).
  const [mounted, setMounted] = useState(false);

  // The server cannot know the visitor's timezone either.
  useEffect(() => {
    setMounted(true);
    setOtherTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone !== timezone);
  }, [timezone]);

  const startAvailabilityRequest = useLatestRequest();
  const startSlotsRequest = useLatestRequest();

  const loadAvailability = useCallback(
    async (id: string, m: string) => {
      const signal = startAvailabilityRequest();
      setAvailability({ state: 'loading' });
      try {
        const data = await getJson(
          `/api/booking/availability?serviceId=${id}&month=${m}`,
          (b) => AvailabilitySchema.parse(b),
          signal,
        );
        if (!signal.aborted) setAvailability({ state: 'ok', data });
      } catch {
        if (!signal.aborted) setAvailability({ state: 'error' });
      }
    },
    [startAvailabilityRequest],
  );

  const loadSlots = useCallback(
    async (id: string, d: string) => {
      const signal = startSlotsRequest();
      setSlots({ state: 'loading' });
      try {
        const data = await getJson(
          `/api/booking/slots?serviceId=${id}&date=${d}`,
          (b) => SlotsSchema.parse(b),
          signal,
        );
        // The answer must be for the date asked: never show (or book) another day's times.
        if (!signal.aborted && data.date === d) setSlots({ state: 'ok', data: data.slots });
      } catch {
        if (!signal.aborted) setSlots({ state: 'error' });
      }
    },
    [startSlotsRequest],
  );

  useEffect(() => {
    if (serviceId) void loadAvailability(serviceId, month);
  }, [serviceId, month, loadAvailability]);

  useEffect(() => {
    if (serviceId && date) void loadSlots(serviceId, date);
  }, [serviceId, date, loadSlots]);

  const chooseService = (id: string) => {
    startSlotsRequest();
    setServiceId(id);
    setDate(null);
    setSlot(null);
    setSlots({ state: 'idle' });
  };

  const chooseDate = (d: string) => {
    // Drop the previous date's request now, not only when the effect starts the new one.
    startSlotsRequest();
    setSlots({ state: 'loading' });
    setDate(d);
    setSlot(null);
  };

  const chooseSlot = (s: Slot) => {
    setSlot(s);
    setFormOpen(true);
  };

  /** Someone else took the time meanwhile: drop it and show fresh availability. */
  const handleSlotTaken = () => {
    setSlot(null);
    if (serviceId) {
      void loadAvailability(serviceId, month);
      if (date) void loadSlots(serviceId, date);
    }
    timeStep.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const service = (mounted && services.find((s) => s.id === serviceId)) || null;
  const avail = availability.state === 'ok' ? availability.data : null;
  const available = new Set(avail?.availableDates ?? []);
  const canGoBack = avail ? month > monthOf(avail.today) : false;
  const canGoForward = avail ? month < monthOf(avail.lastBookableDate) : false;
  const longDate = (d: string) =>
    formatLocalDate(d, locale, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className={styles.picker}>
      {otherTimezone && (
        <p className={styles.notice} role="note">
          {t('timezoneNotice', { timezone })}
        </p>
      )}

      <section className={styles.step} aria-labelledby="step-service">
        <h2 id="step-service" className={styles.stepTitle}>
          <span className={styles.stepNumber}>1</span> {t('chooseService')}
        </h2>
        {groups.map((group) => (
          <div key={group.title ?? 'none'} className={styles.serviceGroup}>
            {group.title && <h3 className={styles.serviceGroupTitle}>{group.title}</h3>}
            <ul className={styles.choiceList}>
              {group.services.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className={styles.choice}
                    aria-pressed={s.id === serviceId}
                    onClick={() => chooseService(s.id)}
                  >
                    <span className={styles.choiceName}>{s.name}</span>
                    <span className={styles.choiceMeta}>{s.meta}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {service && (
        <section className={styles.step} aria-labelledby="step-date">
          <h2 id="step-date" className={styles.stepTitle}>
            <span className={styles.stepNumber}>2</span> {t('chooseDate')}
          </h2>
          <div className={styles.calendar}>
            <div className={styles.calendarHeader}>
              <button
                type="button"
                className={styles.monthButton}
                disabled={!canGoBack}
                aria-label={t('previousMonth')}
                onClick={() => setMonth((m) => addMonths(m, -1))}
              >
                ‹
              </button>
              <p className={styles.monthTitle} aria-live="polite">
                {formatLocalDate(`${month}-01`, locale, { month: 'long', year: 'numeric' })}
              </p>
              <button
                type="button"
                className={styles.monthButton}
                disabled={!canGoForward}
                aria-label={t('nextMonth')}
                onClick={() => setMonth((m) => addMonths(m, 1))}
              >
                ›
              </button>
            </div>
            <table className={styles.calendarGrid} aria-busy={availability.state === 'loading'}>
              <thead>
                <tr>
                  {weekdayHeaders(locale).map((d) => (
                    <th key={d} scope="col">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthGrid(month).map((week, i) => (
                  <tr key={i}>
                    {week.map((d, j) => (
                      <td key={d ?? `empty-${j}`}>
                        {d && (
                          <button
                            type="button"
                            className={styles.day}
                            disabled={!available.has(d)}
                            aria-pressed={d === date}
                            aria-label={longDate(d)}
                            onClick={() => chooseDate(d)}
                          >
                            {Number(d.slice(8))}
                          </button>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {availability.state === 'error' && (
              <p className={styles.error} role="alert">
                {t('loadError')}{' '}
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => void loadAvailability(service.id, month)}
                >
                  {t('retry')}
                </button>
              </p>
            )}
            {avail && avail.availableDates.length === 0 && (
              <p className={styles.muted}>
                {canGoForward ? t('noDatesThisMonth') : t('noDatesAtAll')}
              </p>
            )}
          </div>
        </section>
      )}

      {service && date && (
        <section ref={timeStep} className={styles.step} aria-labelledby="step-time">
          <h2 id="step-time" className={styles.stepTitle}>
            <span className={styles.stepNumber}>3</span> {t('chooseTime', { date: longDate(date) })}
          </h2>
          {slots.state === 'loading' && <p className={styles.muted}>{t('loading')}</p>}
          {slots.state === 'error' && (
            <p className={styles.error} role="alert">
              {t('loadError')}{' '}
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => void loadSlots(service.id, date)}
              >
                {t('retry')}
              </button>
            </p>
          )}
          {slots.state === 'ok' &&
            (slots.data.length === 0 ? (
              <p className={styles.muted}>{t('noTimes')}</p>
            ) : (
              <ul className={styles.times}>
                {slots.data.map((s) => (
                  <li key={s.startsAt}>
                    <button
                      type="button"
                      className={styles.time}
                      aria-pressed={s.startsAt === slot?.startsAt}
                      onClick={() => chooseSlot(s)}
                    >
                      {s.time}
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </section>
      )}

      {service && date && slot && (
        <section className={styles.summary} aria-live="polite">
          <p className={styles.summaryLabel}>{t('selected')}</p>
          <p className={styles.summaryValue}>
            {service.name} · {longDate(date)}, {slot.time}
          </p>
        </section>
      )}

      {formOpen && (
        <section className={styles.step} aria-labelledby="step-details">
          <h2 id="step-details" className={styles.stepTitle}>
            <span className={styles.stepNumber}>4</span> {t('yourDetails')}
          </h2>
          <BookingForm
            serviceId={service?.id ?? null}
            startsAt={service && date && slot ? slot.startsAt : null}
            privacyPolicyVersion={privacyPolicyVersion}
            salonPhone={salonPhone}
            onSlotTaken={handleSlotTaken}
          />
        </section>
      )}
    </div>
  );
}
