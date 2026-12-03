'use client';

import {
  type AdminBookingWarning,
  type AdminCreateBookingInput,
  type AdminCreateStatus,
  type ClientCard,
  ClientCardSchema,
  type ClientListItem,
  ClientListSchema,
  formatDuration,
  formatPhoneInternational,
  type Locale,
  NeedsConfirmationDetailsSchema,
  PhoneTakenDetailsSchema,
  toE164,
} from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { instantToLocal, zonedToInstant } from '@/components/admin/calendar/dates';
import {
  ClientEditDialog,
  type ClientEditTarget,
} from '@/components/admin/clients/client-edit-dialog';
import { usePhoneOwner } from '@/components/admin/clients/use-phone-owner';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogHeader,
  Field,
  Input,
  Notice,
  Select,
  Stack,
  Text,
  Textarea,
} from '@/components/admin/ui';
import { adminGet, adminRequest } from '@/lib/admin-request';
import { serviceName } from '@/lib/format';

import styles from './calendar.module.scss';

/** A service the admin can book: every non-archived one, hidden ones included. */
export interface BookingServiceOption {
  id: string;
  name: { pl: string; en: string };
  durationMin: number;
  bufferAfterMin: number;
  isActive: boolean;
}

/** Open the dialog with a proposed start (UTC instant), optionally for a known client. */
export type BookingDialogState = { start: string; clientId?: string } | null;

interface SelectedClient {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  /** Reason of the online-booking block, or null when not blocked. */
  blockReason: string | null;
}

type ClientMode =
  | { kind: 'search' }
  | { kind: 'loading' }
  | { kind: 'existing'; client: SelectedClient }
  | { kind: 'new' };

type Message = 'slotTaken' | 'clientNotFound' | 'invalid' | 'error' | null;

const SEARCH_MIN = 2;
const SEARCH_LIMIT = 8;
const SEARCH_DEBOUNCE_MS = 250;
const MINUTE_MS = 60_000;
const PAST_STATUSES: AdminCreateStatus[] = ['COMPLETED', 'NO_SHOW', 'CONFIRMED'];

/**
 * Manual booking from the calendar (spec §5, §6, ticket 14): service, start in the salon
 * timezone, an existing or new client, optional buffer and the client's confirmation email.
 * Soft-check warnings from the API (outside hours, day off, time block, past) are shown in
 * the dialog and need confirmation; an overlap with another booking is refused.
 */
export function BookingDialog({
  state,
  timezone,
  locale,
  services,
  onClose,
  onCreated,
}: {
  state: BookingDialogState;
  timezone: string;
  locale: Locale;
  services: BookingServiceOption[];
  onClose: () => void;
  /** Created: reload the calendar. */
  onCreated: () => void;
}) {
  const t = useTranslations('admin.manualBooking');
  const tStatus = useTranslations('admin.bookingStatus');

  const [serviceId, setServiceId] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [noBuffer, setNoBuffer] = useState(false);
  const [comment, setComment] = useState('');
  const [pastStatus, setPastStatus] = useState<AdminCreateStatus>('COMPLETED');
  const [notify, setNotify] = useState(false);

  const [mode, setMode] = useState<ClientMode>({ kind: 'search' });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClientListItem[] | null>(null);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  // New client: the client who already has the typed phone, if any.
  const [phoneOwner, setPhoneOwner] = usePhoneOwner(newPhone, { enabled: mode.kind === 'new' });
  const [editing, setEditing] = useState<ClientEditTarget>(null);

  const [warnings, setWarnings] = useState<AdminBookingWarning[] | null>(null);
  const [pastConfirmed, setPastConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  // Each opening starts from a clean form at the proposed time.
  useEffect(() => {
    if (!state) return;
    const start = instantToLocal(state.start, timezone);
    setServiceId((services.find((s) => s.isActive) ?? services[0])?.id ?? '');
    setDate(start.date);
    setTime(start.time);
    setNoBuffer(false);
    setComment('');
    setPastStatus('COMPLETED');
    setNotify(false);
    setMode({ kind: 'search' });
    setQuery('');
    setResults(null);
    setNewName('');
    setNewPhone('');
    setNewEmail('');
    setPhoneOwner(null);
    setEditing(null);
    setWarnings(null);
    setPastConfirmed(false);
    setMessage(null);
    // Opened from a client card (ticket 15a): that client is already selected.
    if (state.clientId) void selectClient(state.clientId);
  }, [state, timezone, services, setPhoneOwner]);

  const service = services.find((s) => s.id === serviceId);
  const startsAt = date && time ? zonedToInstant(date, time, timezone) : null;
  const endTime =
    startsAt && service
      ? instantToLocal(
          new Date(Date.parse(startsAt) + service.durationMin * MINUTE_MS).toISOString(),
          timezone,
        ).time
      : null;
  const isPast = startsAt !== null && Date.parse(startsAt) < Date.now();

  const clientEmail =
    mode.kind === 'existing'
      ? mode.client.email
      : mode.kind === 'new' && /\S+@\S+\.\S+/.test(newEmail.trim())
        ? newEmail.trim()
        : null;
  const hasEmail = clientEmail !== null;

  // "Send confirmation": on by default for a future booking of a client with an email
  // (re-evaluated when another client is chosen or the client gets an email)…
  const clientKey =
    mode.kind === 'existing'
      ? `${mode.client.id}:${hasEmail}`
      : mode.kind === 'new'
        ? `new:${hasEmail}`
        : '';
  // Runs only when the client changes; it reads this render's email and date.
  useEffect(() => {
    setNotify(hasEmail && !isPast);
  }, [clientKey]);
  // …and turned off when the date moves into the past (never turned back on by itself).
  const wasPast = useRef(isPast);
  useEffect(() => {
    if (isPast && !wasPast.current) setNotify(false);
    wasPast.current = isPast;
  }, [isPast]);

  // Client search (ticket 12 endpoint), debounced.
  useEffect(() => {
    if (mode.kind !== 'search') return;
    const q = query.trim();
    if (q.length < SEARCH_MIN) {
      setResults(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const list = await adminGet(
        `/api/admin/clients?q=${encodeURIComponent(q)}&limit=${SEARCH_LIMIT}`,
        (b) => ClientListSchema.parse(b),
      );
      if (!cancelled) setResults(list?.items ?? []);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, mode.kind]);

  /** Loads the client card (for the block reason) and selects the client. */
  const selectClient = async (id: string) => {
    setMode({ kind: 'loading' });
    setMessage(null);
    const card = await adminGet(`/api/admin/clients/${id}`, (b) => ClientCardSchema.parse(b));
    if (!card) {
      setMode({ kind: 'search' });
      setMessage('clientNotFound');
      return;
    }
    setPhoneOwner(null);
    setMode({ kind: 'existing', client: selectedFrom(card) });
  };

  const startNewClient = () => {
    const typed = query.trim();
    if (toE164(typed)) {
      setNewName('');
      setNewPhone(typed);
    } else {
      setNewName(typed);
      setNewPhone('');
    }
    setNewEmail('');
    setPhoneOwner(null);
    setMode({ kind: 'new' });
  };

  const clientReady =
    mode.kind === 'existing' || (mode.kind === 'new' && newName.trim() !== '' && !phoneOwner);
  const canSubmit = !!service && !!startsAt && clientReady && !busy;

  const submit = async (acceptWarnings: boolean) => {
    if (!service || !startsAt || !clientReady) return;
    setBusy(true);
    setMessage(null);
    const body: AdminCreateBookingInput = {
      serviceId: service.id,
      startsAt,
      client:
        mode.kind === 'existing'
          ? { kind: 'existing', id: mode.client.id }
          : { kind: 'new', name: newName, phone: newPhone, email: newEmail },
      noBuffer,
      comment,
      notifyClient: notify && hasEmail,
      status: isPast ? pastStatus : 'CONFIRMED',
      acceptWarnings,
    };
    const res = await adminRequest('POST', '/api/admin/bookings', body);
    setBusy(false);
    if (res.ok) {
      onCreated();
      onClose();
      return;
    }
    switch (res.code) {
      case 'NEEDS_CONFIRMATION': {
        const details = NeedsConfirmationDetailsSchema.safeParse(res.details);
        setPastConfirmed(false);
        if (details.success) setWarnings(details.data.warnings);
        else setMessage('error');
        return;
      }
      case 'PHONE_TAKEN': {
        const details = PhoneTakenDetailsSchema.safeParse(res.details);
        setWarnings(null);
        if (details.success) setPhoneOwner(details.data.client);
        else setMessage('error');
        return;
      }
      case 'SLOT_TAKEN':
        setWarnings(null);
        setMessage('slotTaken');
        return;
      case 'CLIENT_NOT_FOUND':
        setWarnings(null);
        setMode({ kind: 'search' });
        setMessage('clientNotFound');
        return;
      case 'VALIDATION_ERROR':
      case 'VISIT_NOT_STARTED':
        setWarnings(null);
        setMessage('invalid');
        return;
      default:
        setWarnings(null);
        setMessage('error');
    }
  };

  const needsPastConfirm = warnings?.includes('IN_PAST') ?? false;

  return (
    <>
      <Dialog
        open={state !== null}
        onClose={onClose}
        form={{
          onSubmit: (e) => {
            e.preventDefault();
            void submit(false);
          },
        }}
      >
        <DialogHeader title={t('title')} />

        {warnings ? (
          <>
            <p className={styles.label}>{t('warningsTitle')}</p>
            <Notice role="alert">
              <ul className={styles.warningList}>
                {warnings.map((w) => (
                  <li key={w}>{t(`warnings.${w}`)}</li>
                ))}
              </ul>
            </Notice>
            {needsPastConfirm && (
              <Checkbox
                compact
                label={t('confirmPast')}
                checked={pastConfirmed}
                onChange={(e) => setPastConfirmed(e.target.checked)}
              />
            )}
            <DialogActions>
              <Button onClick={() => setWarnings(null)}>{t('back')}</Button>
              <Button
                variant="primary"
                disabled={busy || (needsPastConfirm && !pastConfirmed)}
                onClick={() => void submit(true)}
              >
                {t('createAnyway')}
              </Button>
            </DialogActions>
          </>
        ) : (
          <>
            <Field label={t('service')}>
              <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)} required>
                {services.length === 0 && <option value="">{t('noServices')}</option>}
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {serviceName(s.name, locale)} · {formatDuration(s.durationMin)}
                    {s.isActive ? '' : ` (${t('hiddenService')})`}
                  </option>
                ))}
              </Select>
            </Field>

            <fieldset className={styles.rangeFields}>
              <legend className={styles.rangeLegend}>{t('start')}</legend>
              <Input
                type="date"
                aria-label={t('date')}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
              <Input
                type="time"
                step={300}
                aria-label={t('time')}
                value={time}
                onChange={(e) => setTime(e.target.value)}
                required
              />
            </fieldset>
            {endTime && <Text tone="muted">{t('until', { time: endTime })}</Text>}

            {service && service.bufferAfterMin > 0 && (
              <Checkbox
                compact
                label={t('noBuffer', { minutes: service.bufferAfterMin })}
                checked={noBuffer}
                onChange={(e) => setNoBuffer(e.target.checked)}
              />
            )}

            <p className={styles.label}>{t('client')}</p>
            {mode.kind === 'search' && (
              <ClientSearch
                query={query}
                results={results}
                onQuery={setQuery}
                onSelect={(id) => void selectClient(id)}
                onNew={startNewClient}
              />
            )}
            {mode.kind === 'loading' && <Text tone="muted">{t('loadingClient')}</Text>}
            {mode.kind === 'existing' && (
              <div className={styles.clientBox}>
                <span className={styles.clientLine}>
                  <strong>{mode.client.name}</strong>
                  {mode.client.blockReason !== null && <Badge tone="danger">{t('blocked')}</Badge>}
                </span>
                <Text as="span" tone="muted">
                  {[
                    mode.client.phone && formatPhoneInternational(mode.client.phone),
                    mode.client.email,
                  ]
                    .filter(Boolean)
                    .join(' · ') || t('noContact')}
                </Text>
                {mode.client.blockReason !== null && (
                  <Text tone="muted">
                    {t('blockedReason', { reason: mode.client.blockReason })}
                  </Text>
                )}
                <div className={styles.clientActions}>
                  <Button variant="link" onClick={() => setEditing(mode.client)}>
                    {t('editClient')}
                  </Button>
                  <Button variant="link" onClick={() => setMode({ kind: 'search' })}>
                    {t('changeClient')}
                  </Button>
                </div>
              </div>
            )}
            {mode.kind === 'new' && (
              <>
                <Input
                  aria-label={t('newName')}
                  placeholder={t('newName')}
                  value={newName}
                  maxLength={100}
                  onChange={(e) => setNewName(e.target.value)}
                  required
                />
                <Input
                  type="tel"
                  aria-label={t('newPhone')}
                  placeholder={t('newPhone')}
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                />
                {phoneOwner && (
                  <Notice role="alert">
                    {t('phoneTaken', { name: phoneOwner.name })}{' '}
                    <Button variant="link" onClick={() => void selectClient(phoneOwner.id)}>
                      {t('selectOwner')}
                    </Button>
                  </Notice>
                )}
                <Input
                  type="email"
                  aria-label={t('newEmail')}
                  placeholder={t('newEmail')}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
                <div>
                  <Button variant="link" onClick={() => setMode({ kind: 'search' })}>
                    {t('searchInstead')}
                  </Button>
                </div>
              </>
            )}

            {isPast && (
              <Field label={t('pastStatus')}>
                <Select
                  value={pastStatus}
                  onChange={(e) => setPastStatus(e.target.value as AdminCreateStatus)}
                >
                  {PAST_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {tStatus(s)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            <Field label={t('comment')}>
              <Textarea
                rows={2}
                maxLength={1000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>

            <Checkbox
              compact
              label={t('notifyClient')}
              checked={notify && hasEmail}
              disabled={!hasEmail}
              onChange={(e) => setNotify(e.target.checked)}
            />
            {!hasEmail && mode.kind !== 'search' && <Text tone="muted">{t('notifyNoEmail')}</Text>}

            {message && (
              <Text tone="danger" role="alert">
                {t(`messages.${message}`)}
              </Text>
            )}

            <DialogActions>
              <Button onClick={onClose}>{t('cancel')}</Button>
              <Button type="submit" variant="primary" disabled={!canSubmit}>
                {t('create')}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* A sibling, not a child: the edit dialog has a form of its own. */}
      <ClientEditDialog
        client={editing}
        onClose={() => setEditing(null)}
        onSaved={(card) => setMode({ kind: 'existing', client: selectedFrom(card) })}
      />
    </>
  );
}

function selectedFrom(card: ClientCard): SelectedClient {
  return {
    id: card.id,
    name: card.name,
    phone: card.phone,
    email: card.email,
    blockReason: card.block?.reason ?? null,
  };
}

/** Autocomplete over the client search; "+ New client" is always the last option. */
function ClientSearch({
  query,
  results,
  onQuery,
  onSelect,
  onNew,
}: {
  query: string;
  results: ClientListItem[] | null;
  onQuery: (q: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  const t = useTranslations('admin.manualBooking');
  const typed = query.trim();
  return (
    <Stack gap="sm">
      <Input
        type="search"
        aria-label={t('clientSearch')}
        placeholder={t('clientSearch')}
        value={query}
        autoComplete="off"
        onChange={(e) => onQuery(e.target.value)}
      />
      <ul className={styles.clientResults}>
        {results?.map((c) => (
          <li key={c.id}>
            <button type="button" className={styles.clientOption} onClick={() => onSelect(c.id)}>
              {c.name}
              {c.phone && (
                <Text as="span" tone="muted">
                  {' '}
                  · {formatPhoneInternational(c.phone)}
                </Text>
              )}
              {c.isBlocked && <Badge tone="danger">{t('blocked')}</Badge>}
            </button>
          </li>
        ))}
        {results?.length === 0 && (
          <li>
            <Text tone="muted">{t('noClients')}</Text>
          </li>
        )}
        <li>
          <Button variant="link" className={styles.newClientButton} onClick={onNew}>
            {typed ? t('newClientNamed', { name: typed }) : t('newClient')}
          </Button>
        </li>
      </ul>
    </Stack>
  );
}
