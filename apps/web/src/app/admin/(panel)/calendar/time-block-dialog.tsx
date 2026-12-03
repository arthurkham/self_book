'use client';

import { type TimeBlock, TIME_BLOCK_MAX_DAYS } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { instantToLocal, zonedToInstant } from '@/components/admin/calendar/dates';
import {
  Button,
  Dialog,
  DialogActions,
  DialogHeader,
  Field,
  Inline,
  Input,
  Notice,
  Text,
  Textarea,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';

import styles from './calendar.module.scss';

export type TimeBlockDialogState =
  { mode: 'create'; start: string; end: string } | { mode: 'edit'; block: TimeBlock } | null;

type Message = 'endBeforeStart' | 'tooLong' | 'stale' | 'error' | null;

const DAY_MS = 24 * 60 * 60_000;

/**
 * Create / edit / delete a time block (spec §3, ticket 13). Times are entered in the salon
 * timezone and sent as UTC instants. Overlapping bookings are only warned about: a block
 * never cancels them.
 */
export function TimeBlockDialog({
  state,
  timezone,
  overlappingBookings,
  onClose,
  onSaved,
}: {
  state: TimeBlockDialogState;
  timezone: string;
  /** How many active bookings overlap a range (from the loaded calendar data). */
  overlappingBookings: (start: string, end: string) => number;
  onClose: () => void;
  /** Saved or deleted: reload the calendar. */
  onSaved: () => void;
}) {
  const t = useTranslations('admin.timeBlock');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');
  const [comment, setComment] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  // Each opening starts from the block's (or the selection's) times.
  useEffect(() => {
    if (!state) return;
    const start = state.mode === 'create' ? state.start : state.block.startsAt;
    const end = state.mode === 'create' ? state.end : state.block.endsAt;
    const s = instantToLocal(start, timezone);
    const e = instantToLocal(end, timezone);
    setStartDate(s.date);
    setStartTime(s.time);
    setEndDate(e.date);
    setEndTime(e.time);
    setComment(state.mode === 'edit' ? state.block.comment : '');
    setConfirmDelete(false);
    setMessage(null);
  }, [state, timezone]);

  const complete = startDate && startTime && endDate && endTime;
  const startsAt = complete ? zonedToInstant(startDate, startTime, timezone) : null;
  const endsAt = complete ? zonedToInstant(endDate, endTime, timezone) : null;
  const overlap =
    startsAt && endsAt && endsAt > startsAt ? overlappingBookings(startsAt, endsAt) : 0;

  const save = async () => {
    if (!state || !startsAt || !endsAt) return;
    const span = Date.parse(endsAt) - Date.parse(startsAt);
    if (span <= 0) return setMessage('endBeforeStart');
    if (span > TIME_BLOCK_MAX_DAYS * DAY_MS) return setMessage('tooLong');
    setBusy(true);
    setMessage(null);
    const body = { startsAt, endsAt, comment };
    const res =
      state.mode === 'create'
        ? await adminRequest('POST', '/api/admin/time-blocks', body)
        : await adminRequest('PUT', `/api/admin/time-blocks/${state.block.id}`, {
            ...body,
            version: state.block.version,
          });
    setBusy(false);
    if (res.ok) {
      onSaved();
      onClose();
    } else if (res.code === 'STALE_VERSION' || res.status === 404) {
      setMessage('stale');
      onSaved();
    } else {
      setMessage('error');
    }
  };

  const remove = async () => {
    if (state?.mode !== 'edit') return;
    setBusy(true);
    const res = await adminRequest('DELETE', `/api/admin/time-blocks/${state.block.id}`);
    setBusy(false);
    if (res.ok || res.status === 404) {
      onSaved();
      onClose();
    } else {
      setMessage('error');
    }
  };

  return (
    <Dialog
      open={state !== null}
      onClose={onClose}
      form={{
        onSubmit: (e) => {
          e.preventDefault();
          void save();
        },
      }}
    >
      <DialogHeader title={state?.mode === 'edit' ? t('editTitle') : t('createTitle')} />
      <Text tone="muted">{t('explain')}</Text>

      <fieldset className={styles.rangeFields}>
        <legend className={styles.rangeLegend}>{t('from')}</legend>
        <Input
          type="date"
          aria-label={t('startDate')}
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          required
        />
        <Input
          type="time"
          step={300}
          aria-label={t('startTime')}
          value={startTime}
          onChange={(e) => setStartTime(e.target.value)}
          required
        />
      </fieldset>
      <fieldset className={styles.rangeFields}>
        <legend className={styles.rangeLegend}>{t('to')}</legend>
        <Input
          type="date"
          aria-label={t('endDate')}
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          required
        />
        <Input
          type="time"
          step={300}
          aria-label={t('endTime')}
          value={endTime}
          onChange={(e) => setEndTime(e.target.value)}
          required
        />
      </fieldset>

      <Field label={t('comment')}>
        <Textarea
          rows={2}
          maxLength={500}
          placeholder={t('commentPlaceholder')}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Field>

      {overlap > 0 && <Notice role="note">{t('overlapWarning', { count: overlap })}</Notice>}
      {message && (
        <Text tone="danger" role="alert">
          {t(`messages.${message}`)}
        </Text>
      )}

      {confirmDelete ? (
        <Inline>
          <Text as="span" tone="muted">
            {t('deleteConfirm')}
          </Text>
          <Button onClick={() => setConfirmDelete(false)}>{t('cancel')}</Button>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>
            {t('delete')}
          </Button>
        </Inline>
      ) : (
        <DialogActions
          start={
            state?.mode === 'edit' && (
              <Button variant="danger-link" onClick={() => setConfirmDelete(true)}>
                {t('delete')}
              </Button>
            )
          }
        >
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy || !complete}>
            {t('save')}
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}
