// Browser event that keeps the calendar and the "new bookings" badge in sync without a store.

export const BOOKINGS_CHANGED = 'selfbook:bookings-changed';

export function notifyBookingsChanged(): void {
  window.dispatchEvent(new Event(BOOKINGS_CHANGED));
}
