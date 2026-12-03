import { Inject, Injectable } from '@nestjs/common';
import type { Availability, Slots } from '@selfbook/contracts';
import { and, eq, gt, lt, ne } from 'drizzle-orm';

import { CatalogService } from '../catalog/catalog.service';
import { DB, type Database } from '../db/db.module';
import { bookings } from '../db/schema';
import { SalonSettingsService } from '../salon/salon-settings.service';
import { ScheduleService } from '../schedule/schedule.service';
import { workingIntervalsFor } from '../schedule/working-hours';
import {
  addDays,
  type BusyRange,
  computeSlots,
  lastBookableDate,
  localToday,
  localToEpoch,
} from './slots';

/**
 * Guest-facing availability (spec §5.3): combines the service, the salon slot rules, the
 * schedule (time blocks) and blocking bookings, then runs the pure slot engine.
 */
@Injectable()
export class BookingAvailabilityService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly salon: SalonSettingsService,
    private readonly schedule: ScheduleService,
  ) {}

  /** Dates of `month` (`YYYY-MM`) with at least one free slot for the service. */
  async availability(serviceId: string, month: string, now = Date.now()): Promise<Availability> {
    const { durationMin, bufferAfterMin } = await this.catalog.bookableService(serviceId);
    const { timezone, slotRules } = await this.salon.get();
    const today = localToday(now, timezone);
    const last = lastBookableDate(now, timezone, slotRules.horizonDays);
    const result = {
      month,
      timezone,
      today,
      lastBookableDate: last,
      availableDates: [] as string[],
    };

    const monthStart = `${month}-01`;
    const monthEnd = Temporal.PlainYearMonth.from(month).toPlainDate({ day: 31 }).toString();
    const from = monthStart > today ? monthStart : today;
    const to = monthEnd < last ? monthEnd : last;
    if (from > to) return result;

    const data = await this.loadRange(from, to, timezone);
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const slots = computeSlots({
        date,
        timeZone: timezone,
        intervals: workingIntervalsFor(date, data.rows, data.daysOff),
        busy: data.busy,
        durationMin,
        bufferAfterMin,
        rules: slotRules,
        now,
      });
      if (slots.length > 0) result.availableDates.push(date);
    }
    return result;
  }

  /** Free start times of one date for the service. */
  async slots(serviceId: string, date: string, now = Date.now()): Promise<Slots> {
    const { durationMin, bufferAfterMin } = await this.catalog.bookableService(serviceId);
    const { timezone, slotRules } = await this.salon.get();
    const data = await this.loadRange(date, date, timezone);
    const slots = computeSlots({
      date,
      timeZone: timezone,
      intervals: workingIntervalsFor(date, data.rows, data.daysOff),
      busy: data.busy,
      durationMin,
      bufferAfterMin,
      rules: slotRules,
      now,
    });
    return { date, timezone, slots };
  }

  /**
   * Time blocks and blocking bookings (every status except CANCELLED) are both busy. Busy ranges
   * are read one day past `to` (ticket 15b): with `allowBufferPastClosing` the buffer of the last
   * slot of a day may run past midnight, and must stay clear of what starts after it. Working
   * hours and days off still cover only `from`–`to`.
   */
  private async loadRange(from: string, to: string, timeZone: string) {
    const fromInstant = new Date(localToEpoch(from, '00:00', timeZone));
    const toInstant = new Date(localToEpoch(addDays(to, 2), '00:00', timeZone));
    const data = await this.schedule.availabilityData(from, to, fromInstant, toInstant);
    const busy: BusyRange[] = [...data.blocks];
    if (data.masterProfileId) {
      const rows = await this.db
        .select({ startsAt: bookings.startsAt, blockedUntil: bookings.blockedUntil })
        .from(bookings)
        .where(
          and(
            eq(bookings.masterProfileId, data.masterProfileId),
            ne(bookings.status, 'CANCELLED'),
            lt(bookings.startsAt, toInstant),
            gt(bookings.blockedUntil, fromInstant),
          ),
        );
      for (const r of rows) {
        busy.push({ start: r.startsAt.getTime(), end: r.blockedUntil.getTime() });
      }
    }
    return { rows: data.rows, daysOff: data.daysOff, busy };
  }
}
