'use client';

import {
  BLOCK_REASON_MAX,
  type ClientCard,
  ClientCardSchema,
  formatPhoneInternational,
  INTL_LOCALE,
  type Locale,
} from '@selfbook/contracts';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { BookingStatusBadge } from '@/components/admin/bookings/status-badge';
import { localDateOf } from '@/components/admin/calendar/dates';
import {
  ClientEditDialog,
  type ClientEditTarget,
} from '@/components/admin/clients/client-edit-dialog';
import {
  Badge,
  Button,
  ButtonLink,
  DescriptionList,
  Dialog,
  DialogActions,
  DialogHeader,
  Field,
  List,
  Notice,
  PageHeader,
  Section,
  Stack,
  Text,
  Textarea,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { serviceName } from '@/lib/format';

import styles from '../clients.module.scss';

type BlockDialog = 'block' | 'unblock' | null;

export function ClientCardView({
  initial,
  locale,
  timezone,
}: {
  initial: ClientCard;
  locale: Locale;
  timezone: string;
}) {
  const t = useTranslations('admin.clients');
  const [card, setCard] = useState(initial);
  const [dialog, setDialog] = useState<BlockDialog>(null);
  const [editing, setEditing] = useState<ClientEditTarget>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const submit = async () => {
    if (dialog === 'block' && reason.trim() === '') return;
    setBusy(true);
    setError(false);
    const res = await adminRequest(
      'POST',
      `/api/admin/clients/${card.id}/${dialog}`,
      dialog === 'block' ? { reason } : undefined,
    );
    setBusy(false);
    if (!res.ok) {
      setError(true);
      return;
    }
    setCard(ClientCardSchema.parse(res.body));
    setDialog(null);
    setReason('');
  };

  const intl = INTL_LOCALE[locale];
  const fmt = (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intl, { ...options, timeZone: timezone }).format(new Date(iso));
  const dateTime = (iso: string) =>
    fmt(iso, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });

  return (
    <Stack>
      <Link href="/admin/clients" className={styles.back}>
        ← {t('backToList')}
      </Link>
      <PageHeader
        title={
          <span className={styles.nameLine}>
            {card.name}
            {card.block && <Badge tone="danger">{t('blocked')}</Badge>}
          </span>
        }
        actions={
          <ButtonLink variant="primary" href={`/admin/calendar?newBookingFor=${card.id}`}>
            {t('newBooking')}
          </ButtonLink>
        }
      />

      <Section title={t('contact')}>
        <DescriptionList
          columns={3}
          items={[
            {
              label: t('phone'),
              value: card.phone ? (
                <a href={`tel:${card.phone}`}>{formatPhoneInternational(card.phone)}</a>
              ) : (
                '—'
              ),
            },
            {
              label: t('email'),
              value: card.email ? <a href={`mailto:${card.email}`}>{card.email}</a> : '—',
            },
            { label: t('clientSince'), value: fmt(card.createdAt, { dateStyle: 'medium' }) },
          ]}
        />
        <div>
          <Button
            onClick={() =>
              setEditing({ id: card.id, name: card.name, phone: card.phone, email: card.email })
            }
          >
            {t('edit')}
          </Button>
        </div>
      </Section>

      <Section title={t('blockTitle')}>
        {card.block ? (
          <>
            <Text>
              {card.block.blockedBy
                ? t('blockedInfo', {
                    date: fmt(card.block.blockedAt, { dateStyle: 'medium', timeStyle: 'short' }),
                    by: card.block.blockedBy,
                  })
                : t('blockedInfoNoAuthor', {
                    date: fmt(card.block.blockedAt, { dateStyle: 'medium', timeStyle: 'short' }),
                  })}
            </Text>
            <Notice tone="neutral">{card.block.reason}</Notice>
            <div>
              <Button onClick={() => setDialog('unblock')}>{t('unblock')}</Button>
            </div>
          </>
        ) : (
          <>
            <Text tone="muted">{t('notBlocked')}</Text>
            <div>
              <Button variant="danger" onClick={() => setDialog('block')}>
                {t('block')}
              </Button>
            </div>
          </>
        )}
      </Section>

      <Section title={t('history', { count: card.bookings.length })}>
        {card.bookings.length === 0 ? (
          <Text tone="muted">{t('noBookings')}</Text>
        ) : (
          <List>
            {card.bookings.map((b) => (
              <li key={b.id}>
                <Link
                  className={styles.row}
                  href={`/admin/calendar?date=${localDateOf(b.startsAt, timezone)}&booking=${b.id}`}
                >
                  <span className={styles.name}>{dateTime(b.startsAt)}</span>
                  <span className={styles.meta}>
                    {b.serviceNames.map((n) => serviceName(n, locale)).join(', ')}
                  </span>
                  <span className={styles.status}>
                    <BookingStatusBadge status={b.status} />
                  </span>
                </Link>
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title={t('rejectionsTitle')}>
        {card.rejections.length === 0 ? (
          <Text tone="muted">{t('noRejections')}</Text>
        ) : (
          <List>
            {card.rejections.map((r) => (
              <li key={r.id} className={styles.rejection}>
                <span className={styles.name}>{t(`rejectionReasons.${r.reason}`)}</span>
                <span className={styles.meta}>
                  {t('rejectionDetails', {
                    service: r.serviceName ? serviceName(r.serviceName, locale) : '—',
                    requested: dateTime(r.requestedStartsAt),
                  })}
                </span>
                <span className={styles.meta}>
                  {t('attemptedAt', { date: dateTime(r.createdAt) })}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      <ClientEditDialog client={editing} onClose={() => setEditing(null)} onSaved={setCard} />

      <Dialog open={dialog !== null} onClose={() => setDialog(null)}>
        <DialogHeader title={dialog === 'unblock' ? t('unblockTitle') : t('blockDialogTitle')} />
        {dialog === 'block' ? (
          <>
            <Text tone="muted">{t('blockExplain')}</Text>
            {card.upcomingCount > 0 && (
              <Notice>{t('upcomingWarning', { count: card.upcomingCount })}</Notice>
            )}
            <Field label={t('reasonLabel')}>
              <Textarea
                rows={3}
                maxLength={BLOCK_REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </Field>
          </>
        ) : (
          <Text tone="muted">{t('unblockExplain')}</Text>
        )}
        {error && (
          <Text tone="danger" role="alert">
            {t('saveError')}
          </Text>
        )}
        <DialogActions>
          <Button onClick={() => setDialog(null)}>{t('cancel')}</Button>
          <Button
            variant={dialog === 'block' ? 'danger' : 'primary'}
            disabled={busy || (dialog === 'block' && reason.trim() === '')}
            onClick={() => void submit()}
          >
            {dialog === 'block' ? t('block') : t('unblock')}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
