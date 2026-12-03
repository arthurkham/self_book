import type { BookingStatus } from '@selfbook/contracts';

// Calendar colours, shared by `AdminCalendar` (event colours) and the legend on the calendar
// screen (ticket 15a). Kept apart so the legend does not load FullCalendar.

/** Bookings by status. */
export const STATUS_COLOR: Record<BookingStatus, string> = {
  PENDING: '#b7791f',
  CONFIRMED: '#2f6fde',
  COMPLETED: '#2e7d4f',
  NO_SHOW: '#b42318',
  CANCELLED: '#8c959f',
};

/** Time blocks: muted. */
export const BLOCK_COLOR = { color: '#d0d7de', contrastColor: '#424a53' };
