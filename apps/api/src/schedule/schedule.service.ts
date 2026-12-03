import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  type DaysOff,
  type PublicOpeningHours,
  ScheduleErrorCode,
  type TimeBlock,
  type TimeBlockInput,
  type TimeBlockRange,
  type TimeBlockUpdate,
  type WorkingHours,
} from '@selfbook/contracts';
import { and, asc, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { daysOff, masterProfiles, scheduleIntervals, timeBlocks } from '../db/schema';
import { SalonSettingsService } from '../salon/salon-settings.service';
import {
  fromDbTime,
  type IntervalRow,
  type LocalInterval,
  todayIn,
  toIntervalRows,
  toOpeningHours,
  toWorkingHours,
  workingIntervalsFor,
} from './working-hours';

type TimeBlockRow = typeof timeBlocks.$inferSelect;

function toTimeBlock(r: TimeBlockRow): TimeBlock {
  return {
    id: r.id,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    comment: r.comment,
    version: r.version,
  };
}

const timeBlockNotFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Time block not found' });

/**
 * Working hours, days off and time blocks of the master (spec §3).
 * R1 has a single master profile (owned by the SUPER_ADMIN); every method works on it.
 */
@Injectable()
export class ScheduleService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly salon: SalonSettingsService,
  ) {}

  // ---------- Working hours ----------

  async getWorkingHours(): Promise<WorkingHours> {
    return toWorkingHours(await this.intervalRows(await this.requireMasterProfileId()));
  }

  /**
   * Replaces the whole week in one transaction. Saves of the same master run one after another
   * (row lock on the master profile, ticket 15b): under READ COMMITTED two concurrent
   * DELETE + INSERT pairs would otherwise keep the intervals of both submissions.
   */
  async setWorkingHours(hours: WorkingHours): Promise<WorkingHours> {
    const masterProfileId = await this.requireMasterProfileId();
    const rows = toIntervalRows(hours);
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: masterProfiles.id })
        .from(masterProfiles)
        .where(eq(masterProfiles.id, masterProfileId))
        .for('update');
      await tx
        .delete(scheduleIntervals)
        .where(eq(scheduleIntervals.masterProfileId, masterProfileId));
      if (rows.length > 0) {
        await tx.insert(scheduleIntervals).values(
          rows.map((r) => ({
            masterProfileId,
            weekday: r.weekday,
            startTime: r.start,
            endTime: r.end,
          })),
        );
      }
    });
    return this.getWorkingHours();
  }

  /** Landing opening hours; all days closed while no master profile exists. */
  async publicOpeningHours(): Promise<PublicOpeningHours> {
    const masterProfileId = await this.masterProfileId();
    return toOpeningHours(masterProfileId ? await this.intervalRows(masterProfileId) : []);
  }

  // ---------- Days off ----------

  /** Days off from today on (salon timezone), earliest first. Past ones stay in the database. */
  async listDaysOff(): Promise<DaysOff> {
    const masterProfileId = await this.requireMasterProfileId();
    const { timezone } = await this.salon.get();
    const rows = await this.db
      .select({ date: daysOff.date })
      .from(daysOff)
      .where(
        and(eq(daysOff.masterProfileId, masterProfileId), gte(daysOff.date, todayIn(timezone))),
      )
      .orderBy(asc(daysOff.date));
    return { dates: rows.map((r) => r.date) };
  }

  /** Idempotent: adding an existing day off changes nothing. */
  async addDayOff(date: string): Promise<DaysOff> {
    const masterProfileId = await this.requireMasterProfileId();
    await this.db.insert(daysOff).values({ masterProfileId, date }).onConflictDoNothing();
    return this.listDaysOff();
  }

  /** Idempotent: removing a missing day off changes nothing. */
  async removeDayOff(date: string): Promise<DaysOff> {
    const masterProfileId = await this.requireMasterProfileId();
    await this.db
      .delete(daysOff)
      .where(and(eq(daysOff.masterProfileId, masterProfileId), eq(daysOff.date, date)));
    return this.listDaysOff();
  }

  /**
   * Local working intervals of a date (`YYYY-MM-DD` in the salon timezone): the weekday's
   * hours, or none on a day off. Used by the slot engine (ticket 06).
   */
  async workingIntervalsOn(date: string): Promise<LocalInterval[]> {
    const masterProfileId = await this.masterProfileId();
    if (!masterProfileId) return [];
    const [rows, off] = await Promise.all([
      this.intervalRows(masterProfileId),
      this.db
        .select({ id: daysOff.id })
        .from(daysOff)
        .where(and(eq(daysOff.masterProfileId, masterProfileId), eq(daysOff.date, date)))
        .limit(1),
    ]);
    return workingIntervalsFor(date, rows, new Set(off.length > 0 ? [date] : []));
  }

  /**
   * Everything the slot engine needs for local dates `from`..`to` (inclusive): working hours,
   * days off in the range and time blocks overlapping [fromInstant, toInstant).
   */
  async availabilityData(
    from: string,
    to: string,
    fromInstant: Date,
    toInstant: Date,
  ): Promise<{
    masterProfileId: string | null;
    rows: IntervalRow[];
    daysOff: Set<string>;
    blocks: { start: number; end: number }[];
  }> {
    const masterProfileId = await this.masterProfileId();
    if (!masterProfileId) return { masterProfileId, rows: [], daysOff: new Set(), blocks: [] };
    const [rows, off, blocks] = await Promise.all([
      this.intervalRows(masterProfileId),
      this.db
        .select({ date: daysOff.date })
        .from(daysOff)
        .where(
          and(
            eq(daysOff.masterProfileId, masterProfileId),
            gte(daysOff.date, from),
            lte(daysOff.date, to),
          ),
        ),
      this.db
        .select({ startsAt: timeBlocks.startsAt, endsAt: timeBlocks.endsAt })
        .from(timeBlocks)
        .where(
          and(
            eq(timeBlocks.masterProfileId, masterProfileId),
            lt(timeBlocks.startsAt, toInstant),
            gt(timeBlocks.endsAt, fromInstant),
          ),
        ),
    ]);
    return {
      masterProfileId,
      rows,
      daysOff: new Set(off.map((r) => r.date)),
      blocks: blocks.map((b) => ({ start: b.startsAt.getTime(), end: b.endsAt.getTime() })),
    };
  }

  // ---------- Time blocks ----------

  /** Blocks overlapping [from, to), earliest first. */
  async listTimeBlocks(range: TimeBlockRange): Promise<TimeBlock[]> {
    const masterProfileId = await this.requireMasterProfileId();
    const rows = await this.db
      .select()
      .from(timeBlocks)
      .where(
        and(
          eq(timeBlocks.masterProfileId, masterProfileId),
          lt(timeBlocks.startsAt, new Date(range.to)),
          gt(timeBlocks.endsAt, new Date(range.from)),
        ),
      )
      .orderBy(asc(timeBlocks.startsAt), asc(timeBlocks.createdAt));
    return rows.map(toTimeBlock);
  }

  async createTimeBlock(input: TimeBlockInput, userId: string): Promise<TimeBlock> {
    const masterProfileId = await this.requireMasterProfileId();
    const [row] = await this.db
      .insert(timeBlocks)
      .values({
        masterProfileId,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        comment: input.comment,
        createdByUserId: userId,
      })
      .returning();
    return toTimeBlock(row!);
  }

  /** 404 if missing, 409 STALE_VERSION if it changed since the client loaded `version`. */
  async updateTimeBlock(id: string, input: TimeBlockUpdate): Promise<TimeBlock> {
    const [row] = await this.db
      .update(timeBlocks)
      .set({
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        comment: input.comment,
        version: sql`${timeBlocks.version} + 1`,
      })
      .where(and(eq(timeBlocks.id, id), eq(timeBlocks.version, input.version)))
      .returning();
    if (row) return toTimeBlock(row);
    const [exists] = await this.db
      .select({ id: timeBlocks.id })
      .from(timeBlocks)
      .where(eq(timeBlocks.id, id))
      .limit(1);
    if (!exists) throw timeBlockNotFound();
    throw new ConflictException({
      code: ScheduleErrorCode.STALE_VERSION,
      message: 'The time block was changed in the meantime; reload and try again',
    });
  }

  async deleteTimeBlock(id: string): Promise<void> {
    const deleted = await this.db
      .delete(timeBlocks)
      .where(eq(timeBlocks.id, id))
      .returning({ id: timeBlocks.id });
    if (deleted.length === 0) throw timeBlockNotFound();
  }

  // ---------- Helpers ----------

  private async intervalRows(masterProfileId: string): Promise<IntervalRow[]> {
    const rows = await this.db
      .select({
        weekday: scheduleIntervals.weekday,
        start: scheduleIntervals.startTime,
        end: scheduleIntervals.endTime,
      })
      .from(scheduleIntervals)
      .where(eq(scheduleIntervals.masterProfileId, masterProfileId))
      .orderBy(asc(scheduleIntervals.weekday), asc(scheduleIntervals.startTime));
    return rows.map((r) => ({
      weekday: r.weekday,
      start: fromDbTime(r.start),
      end: fromDbTime(r.end),
    }));
  }

  /** The single master profile of R1 (the oldest one), or null before bootstrap. */
  private async masterProfileId(): Promise<string | null> {
    const [row] = await this.db
      .select({ id: masterProfiles.id })
      .from(masterProfiles)
      .orderBy(asc(masterProfiles.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  /** The single master profile of R1; 409 NO_MASTER_PROFILE before bootstrap. */
  async requireMasterProfileId(): Promise<string> {
    const id = await this.masterProfileId();
    if (!id) {
      throw new ConflictException({
        code: ScheduleErrorCode.NO_MASTER_PROFILE,
        message: 'No master profile exists yet',
      });
    }
    return id;
  }
}
