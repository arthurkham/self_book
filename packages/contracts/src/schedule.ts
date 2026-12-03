import { z } from 'zod';

// Working hours, days off and time blocks (spec §3).
// R1 keeps the schedule simple: one "from–to" pair per weekday, an unchecked day is a day off.

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WeekdaySchema = z.number().int().min(1).max(7);
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Working hours are set in 5-minute steps. */
export const WORKING_TIME_STEP_MIN = 5;

/** Local time of day `HH:MM`, from `00:00` to `24:00`, in 5-minute steps. */
export const TimeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Expected HH:MM')
  .refine((v) => timeToMinutes(v) % WORKING_TIME_STEP_MIN === 0, {
    message: `Use ${WORKING_TIME_STEP_MIN}-minute steps`,
  });

/** `09:30` → 570. */
export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
}

/** Calendar date `YYYY-MM-DD` (a local date in the salon timezone). */
export const LocalDateSchema = z.iso.date();

// ---------- Working hours ----------

export const WorkingDaySchema = z
  .object({
    weekday: WeekdaySchema,
    isWorking: z.boolean(),
    start: TimeOfDaySchema,
    end: TimeOfDaySchema,
  })
  .refine((d) => !d.isWorking || timeToMinutes(d.end) > timeToMinutes(d.start), {
    message: 'End must be after start',
    path: ['end'],
  });
export type WorkingDay = z.infer<typeof WorkingDaySchema>;

/** The whole week, Monday first; saved at once. */
export const WorkingHoursSchema = z
  .object({ days: z.array(WorkingDaySchema).length(7) })
  .refine((w) => w.days.every((d, i) => d.weekday === i + 1), {
    message: 'Days must be listed Monday to Sunday',
    path: ['days'],
  });
export type WorkingHours = z.infer<typeof WorkingHoursSchema>;

/** Hours pre-filled for a non-working day, and the hours of a fresh installation. */
export const DEFAULT_WORKING_TIME = { start: '09:00', end: '18:00' } as const;
/** A fresh installation works Monday to Friday. */
export const DEFAULT_WORKING_WEEKDAYS = [1, 2, 3, 4, 5] as const;

// ---------- Days off ----------

export const DayOffInputSchema = z.object({ date: LocalDateSchema });
export type DayOffInput = z.infer<typeof DayOffInputSchema>;

/** Days off from today on (salon timezone), earliest first. */
export const DaysOffSchema = z.object({ dates: z.array(LocalDateSchema) });
export type DaysOff = z.infer<typeof DaysOffSchema>;

// ---------- Opening hours (landing) ----------

/** One interval per working weekday; a weekday without intervals is closed. */
export const PublicOpeningHoursSchema = z.object({
  days: z.array(
    z.object({
      weekday: WeekdaySchema,
      intervals: z.array(z.object({ start: TimeOfDaySchema, end: TimeOfDaySchema })),
    }),
  ),
});
export type PublicOpeningHours = z.infer<typeof PublicOpeningHoursSchema>;

// ---------- Time blocks ----------

/** A single time block may last at most 31 days. */
export const TIME_BLOCK_MAX_DAYS = 31;
/** Listing time blocks is limited to a 62-day window. */
export const TIME_BLOCK_RANGE_MAX_DAYS = 62;
const DAY_MS = 24 * 60 * 60 * 1000;

const Instant = z.iso.datetime({ offset: true });

const timeBlockFields = {
  startsAt: Instant,
  endsAt: Instant,
  comment: z.string().trim().max(500).default(''),
};

/** Adds an issue on `endKey` unless `start < end` and the range is at most `maxDays` long. */
function checkRange(
  start: string,
  end: string,
  endKey: string,
  ctx: z.RefinementCtx,
  maxDays: number,
): void {
  const ms = Date.parse(end) - Date.parse(start);
  if (ms <= 0) {
    ctx.addIssue({ code: 'custom', message: 'End must be after start', path: [endKey] });
  } else if (ms > maxDays * DAY_MS) {
    ctx.addIssue({ code: 'custom', message: `At most ${maxDays} days`, path: [endKey] });
  }
}

export const TimeBlockInputSchema = z
  .object(timeBlockFields)
  .superRefine((v, ctx) => checkRange(v.startsAt, v.endsAt, 'endsAt', ctx, TIME_BLOCK_MAX_DAYS));
export type TimeBlockInput = z.output<typeof TimeBlockInputSchema>;

/** Updates carry the `version` the client last saw; a stale one is rejected with 409. */
export const TimeBlockUpdateSchema = z
  .object({ ...timeBlockFields, version: z.number().int().min(1) })
  .superRefine((v, ctx) => checkRange(v.startsAt, v.endsAt, 'endsAt', ctx, TIME_BLOCK_MAX_DAYS));
export type TimeBlockUpdate = z.output<typeof TimeBlockUpdateSchema>;

export const TimeBlockSchema = z.object({
  id: z.uuid(),
  startsAt: Instant,
  endsAt: Instant,
  comment: z.string(),
  version: z.number().int(),
});
export type TimeBlock = z.infer<typeof TimeBlockSchema>;

/** `GET /api/admin/time-blocks?from&to`: blocks overlapping [from, to). */
export const TimeBlockRangeSchema = z
  .object({ from: Instant, to: Instant })
  .superRefine((v, ctx) => checkRange(v.from, v.to, 'to', ctx, TIME_BLOCK_RANGE_MAX_DAYS));
export type TimeBlockRange = z.infer<typeof TimeBlockRangeSchema>;

export const TimeBlockListSchema = z.object({ items: z.array(TimeBlockSchema) });
export type TimeBlockList = z.infer<typeof TimeBlockListSchema>;

export const ScheduleErrorCode = {
  /** The time block was changed by someone else since it was loaded (spec §5.4). */
  STALE_VERSION: 'STALE_VERSION',
  /** No master profile exists yet (bootstrap has not run). */
  NO_MASTER_PROFILE: 'NO_MASTER_PROFILE',
} as const;
