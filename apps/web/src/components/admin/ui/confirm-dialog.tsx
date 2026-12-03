'use client';

import { useTranslations } from 'next-intl';

import { Button } from './button';
import { Dialog, DialogActions, DialogHeader } from './dialog';

/** "Are you sure?" with Cancel (focused, so Enter is safe) and OK. */
export function ConfirmDialog({
  open,
  title,
  message,
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const t = useTranslations('admin.dialog');
  return (
    <Dialog open={open} onClose={onCancel} size="sm">
      <DialogHeader title={title} />
      <p>{message}</p>
      <DialogActions>
        <Button onClick={onCancel} autoFocus>
          {t('cancel')}
        </Button>
        <Button variant="primary" onClick={onConfirm} disabled={busy}>
          {t('ok')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
