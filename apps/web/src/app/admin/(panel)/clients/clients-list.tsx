'use client';

import {
  type ClientList,
  ClientListSchema,
  formatPhoneInternational,
  INTL_LOCALE,
  type Locale,
} from '@selfbook/contracts';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { Badge, Button, Field, Input, List, Stack, Text } from '@/components/admin/ui';
import { adminGet } from '@/lib/admin-request';

import styles from './clients.module.scss';

const SEARCH_DELAY_MS = 300;

/** Search box + results; "Show more" appends the next page. */
export function ClientsList({
  initialQuery,
  initial,
  locale,
  timezone,
}: {
  initialQuery: string;
  initial: ClientList;
  locale: Locale;
  timezone: string;
}) {
  const t = useTranslations('admin.clients');
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState(initialQuery);
  const [list, setList] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const firstRun = useRef(true);

  // Debounced search; the URL follows so the result survives a reload.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const timer = setTimeout(async () => {
      const q = query.trim();
      router.replace(q ? `${pathname}?q=${encodeURIComponent(q)}` : pathname, { scroll: false });
      setLoading(true);
      const next = await adminGet(`/api/admin/clients?q=${encodeURIComponent(q)}`, (b) =>
        ClientListSchema.parse(b),
      );
      setLoading(false);
      setFailed(next === null);
      if (next) setList(next);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, pathname, router]);

  const showMore = async () => {
    setLoading(true);
    const q = encodeURIComponent(query.trim());
    const next = await adminGet(`/api/admin/clients?q=${q}&offset=${list.items.length}`, (b) =>
      ClientListSchema.parse(b),
    );
    setLoading(false);
    setFailed(next === null);
    if (next) setList({ items: [...list.items, ...next.items], hasMore: next.hasMore });
  };

  const date = (iso: string) =>
    new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      dateStyle: 'medium',
      timeZone: timezone,
    }).format(new Date(iso));

  return (
    <Stack>
      <Field label={t('searchLabel')} hideLabel>
        <Input
          type="search"
          placeholder={t('searchPlaceholder')}
          value={query}
          maxLength={100}
          onChange={(e) => setQuery(e.target.value)}
          aria-busy={loading}
        />
      </Field>

      {failed && (
        <Text tone="danger" role="alert">
          {t('loadError')}
        </Text>
      )}

      {list.items.length === 0 ? (
        <Text tone="muted">{query.trim() ? t('noResults') : t('empty')}</Text>
      ) : (
        <List aria-busy={loading}>
          {list.items.map((c) => (
            <li key={c.id}>
              <Link href={`/admin/clients/${c.id}`} className={styles.row}>
                <span className={styles.name}>
                  {c.name}
                  {c.isBlocked && <Badge tone="danger">{t('blocked')}</Badge>}
                </span>
                <span className={styles.meta}>
                  {[c.phone && formatPhoneInternational(c.phone), c.email]
                    .filter(Boolean)
                    .join(' · ') || t('noContact')}
                </span>
                <span className={styles.meta}>
                  {t('visits', { count: c.visitCount })}
                  {c.nextVisitAt
                    ? ` · ${t('nextVisit', { date: date(c.nextVisitAt) })}`
                    : c.lastVisitAt
                      ? ` · ${t('lastVisit', { date: date(c.lastVisitAt) })}`
                      : ''}
                </span>
              </Link>
            </li>
          ))}
        </List>
      )}

      {list.hasMore && (
        <div>
          <Button disabled={loading} onClick={() => void showMore()}>
            {t('showMore')}
          </Button>
        </div>
      )}
    </Stack>
  );
}
