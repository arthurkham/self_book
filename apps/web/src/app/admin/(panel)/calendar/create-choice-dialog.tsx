'use client';

import { useTranslations } from 'next-intl';

import { Button, Dialog, DialogActions, DialogHeader, Stack } from '@/components/admin/ui';

/**
 * "Booking / Time block" (ticket 14): asked after a tap on an empty slot, a selection on
 * desktop or the "+" button, before the matching form opens.
 */
export function CreateChoiceDialog({
  open,
  onBooking,
  onTimeBlock,
  onClose,
}: {
  open: boolean;
  onBooking: () => void;
  onTimeBlock: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('admin.calendar.createChoice');
  return (
    <Dialog open={open} onClose={onClose}>
      <DialogHeader title={t('title')} />
      <Stack gap="sm">
        <Button variant="primary" onClick={onBooking}>
          {t('booking')}
        </Button>
        <Button onClick={onTimeBlock}>{t('timeBlock')}</Button>
      </Stack>
      <DialogActions>
        <Button variant="link" onClick={onClose}>
          {t('cancel')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
