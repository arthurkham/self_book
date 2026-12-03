'use client';

import { ClientListSchema, toE164 } from '@selfbook/contracts';
import { useEffect, useState } from 'react';

import { adminGet } from '@/lib/admin-request';

const DEBOUNCE_MS = 400;

export interface PhoneOwner {
  id: string;
  name: string;
}

/**
 * The client who already has `phone` (spec §6, tickets 14 / 14a). Looks the number up only
 * once it is a complete valid number, 400 ms after the last keystroke, with an exact match on
 * the unique index (`GET /api/admin/clients?phone=`). `selfId` (the client being edited) never
 * counts as the owner. The server still answers `PHONE_TAKEN` on save, in case of a race.
 */
export function usePhoneOwner(
  phone: string,
  { enabled = true, selfId }: { enabled?: boolean; selfId?: string } = {},
): [PhoneOwner | null, (owner: PhoneOwner | null) => void] {
  const [owner, setOwner] = useState<PhoneOwner | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const e164 = toE164(phone);
    if (!e164) {
      setOwner(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const list = await adminGet(`/api/admin/clients?phone=${encodeURIComponent(e164)}`, (b) =>
        ClientListSchema.parse(b),
      );
      if (cancelled) return;
      const found = list?.items.find((c) => c.id !== selfId);
      setOwner(found ? { id: found.id, name: found.name } : null);
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phone, enabled, selfId]);

  return [owner, setOwner];
}
