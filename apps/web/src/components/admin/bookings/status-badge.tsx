'use client';

import type { BookingStatus } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';

import { STATUS_COLOR } from '@/components/admin/calendar/colors';
import { Badge } from '@/components/admin/ui';

/** A booking's status in its calendar colour, so the card, the client history and the calendar match. */
export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const t = useTranslations('admin.bookingStatus');
  return <Badge color={STATUS_COLOR[status]}>{t(status)}</Badge>;
}
