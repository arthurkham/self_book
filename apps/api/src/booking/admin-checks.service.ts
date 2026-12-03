import { Injectable } from '@nestjs/common';
import type { AdminBookingWarning } from '@selfbook/contracts';

import { SalonSettingsService } from '../salon/salon-settings.service';
import { ScheduleService } from '../schedule/schedule.service';
import { workingIntervalsFor } from '../schedule/working-hours';
import { adminBookingWarnings } from './admin-checks';
import { epochToLocalDate } from './slots';

/**
 * Loads the schedule around a booking and runs the soft checks (spec §5.3) for admin
 * bookings: manual booking (ticket 14) and move (ticket 15).
 */
@Injectable()
export class AdminChecksService {
  constructor(
    private readonly salon: SalonSettingsService,
    private readonly schedule: ScheduleService,
  ) {}

  /** Epoch ms: start, end of the service, end of the buffer. */
  async warnings(
    start: number,
    end: number,
    blockedUntil: number,
    now: number,
  ): Promise<AdminBookingWarning[]> {
    const { timezone } = await this.salon.get();
    const date = epochToLocalDate(start, timezone);
    const data = await this.schedule.availabilityData(
      date,
      date,
      new Date(start),
      new Date(blockedUntil),
    );
    return adminBookingWarnings({
      date,
      timeZone: timezone,
      weekdayIntervals: workingIntervalsFor(date, data.rows, new Set()),
      isDayOff: data.daysOff.has(date),
      blocks: data.blocks,
      startsAt: start,
      endsAt: end,
      blockedUntil,
      now,
    });
  }
}
