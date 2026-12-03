'use client';

import {
  type ClientCard,
  ClientCardSchema,
  type ClientUpdateInput,
  formatPhoneInternational,
  PhoneTakenDetailsSchema,
} from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import {
  Button,
  Dialog,
  DialogActions,
  DialogHeader,
  Field,
  Input,
  Notice,
  Text,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';

import { usePhoneOwner } from './use-phone-owner';

/** The client to edit; `null` closes the dialog. */
export type ClientEditTarget = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
} | null;

type Message = 'invalid' | 'notFound' | 'error' | null;

/**
 * Edit a client's name, phone and email (spec §6, ticket 14a). Used by the client card and by
 * the manual booking form. A phone of another client is flagged while typing and refused on
 * save (`PHONE_TAKEN`); client merge is R2. Renaming also renames the client's future active
 * bookings (done by the API).
 */
export function ClientEditDialog({
  client,
  onClose,
  onSaved,
}: {
  client: ClientEditTarget;
  onClose: () => void;
  /** Saved: the updated client card. */
  onSaved: (card: ClientCard) => void;
}) {
  const t = useTranslations('admin.clientEdit');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [owner, setOwner] = usePhoneOwner(phone, { enabled: client !== null, selfId: client?.id });

  // Each opening starts from the client's current data.
  useEffect(() => {
    if (!client) return;
    setName(client.name);
    setPhone(client.phone ? formatPhoneInternational(client.phone) : '');
    setEmail(client.email ?? '');
    setMessage(null);
    setOwner(null);
  }, [client, setOwner]);

  const save = async () => {
    if (!client) return;
    setBusy(true);
    setMessage(null);
    const body: ClientUpdateInput = { name, phone, email };
    const res = await adminRequest('PUT', `/api/admin/clients/${client.id}`, body);
    setBusy(false);
    if (res.ok) {
      onSaved(ClientCardSchema.parse(res.body));
      onClose();
      return;
    }
    if (res.code === 'PHONE_TAKEN') {
      const details = PhoneTakenDetailsSchema.safeParse(res.details);
      if (details.success) setOwner(details.data.client);
      else setMessage('error');
    } else if (res.code === 'VALIDATION_ERROR') {
      setMessage('invalid');
    } else if (res.status === 404) {
      setMessage('notFound');
    } else {
      setMessage('error');
    }
  };

  return (
    <Dialog
      open={client !== null}
      onClose={onClose}
      form={{
        onSubmit: (e) => {
          e.preventDefault();
          void save();
        },
      }}
    >
      <DialogHeader title={t('title')} />
      <Field label={t('name')}>
        <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} required />
      </Field>
      <Field label={t('phone')}>
        <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      {owner && <Notice role="alert">{t('phoneTaken', { name: owner.name })}</Notice>}
      <Field label={t('email')}>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Text tone="muted" size="sm">
        {t('renameHint')}
      </Text>
      {message && (
        <Text tone="danger" role="alert">
          {t(`messages.${message}`)}
        </Text>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || name.trim() === '' || owner !== null}
        >
          {t('save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
