'use client';

import type { AdminCatalog, Locale, Service, ServiceCategory } from '@selfbook/contracts';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Menu,
  MenuItem,
  RowList,
  RowListItem,
  Section,
  SortableList,
  Stack,
  Tabs,
  Text,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { formatDuration, formatServicePrice, serviceName } from '@/lib/format';

import { CategoriesPanel } from './categories-panel';
import styles from './services.module.scss';

/** Three peer views (ticket 15a); the open one lives in the URL (`?tab=categories`). */
const TABS = ['services', 'categories', 'archive'] as const;
type Tab = (typeof TABS)[number];
const isTab = (v: string | null): v is Tab => TABS.includes(v as Tab);

export function ServicesManager(props: {
  catalog: AdminCatalog;
  currency: string;
  locale: Locale;
}) {
  const t = useTranslations('admin.services');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: Tab = isTab(params.get('tab')) ? (params.get('tab') as Tab) : 'services';
  const [services, setServices] = useState(props.catalog.services);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** ↑ / ↓ buttons only while reordering (ticket 15a); desktop dragging always works. */
  const [reordering, setReordering] = useState(false);

  const openTab = (next: Tab) => {
    setReordering(false);
    router.replace(next === 'services' ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  };

  // Server data wins after every router.refresh().
  useEffect(() => setServices(props.catalog.services), [props.catalog.services]);

  const { categories } = props.catalog;
  const active = services.filter((s) => s.archivedAt === null);
  const archived = services.filter((s) => s.archivedAt !== null);
  const groups: { key: string; category: ServiceCategory | null; items: Service[] }[] = [
    ...categories.map((c) => ({
      key: c.id,
      category: c,
      items: active.filter((s) => s.categoryId === c.id),
    })),
    { key: 'none', category: null, items: active.filter((s) => s.categoryId === null) },
  ];

  const price = (s: Service) =>
    formatServicePrice(s, props.currency, props.locale, {
      from: (p) => t('priceFrom', { price: p }),
      onRequest: t('priceOnRequest'),
    });

  async function reorder(ids: string[]) {
    const previous = services;
    const position = new Map(ids.map((id, i) => [id, i]));
    setServices((list) =>
      list
        .map((s) => (position.has(s.id) ? { ...s, sortOrder: position.get(s.id)! } : s))
        .sort(bySortOrder),
    );
    setError(null);
    const res = await adminRequest('PUT', '/api/admin/services/order', { ids });
    if (!res.ok) {
      setServices(previous);
      setError(t('errors.reorder'));
    }
  }

  async function setArchived(service: Service, archive: boolean) {
    setBusyId(service.id);
    setError(null);
    const res = await adminRequest(
      'POST',
      `/api/admin/services/${service.id}/${archive ? 'archive' : 'unarchive'}`,
    );
    setBusyId(null);
    if (!res.ok) setError(t('errors.unexpected'));
    router.refresh();
  }

  /** One service: the row opens the edit form; archive / restore are secondary (ticket 15a). */
  const summary = (s: Service) => (
    <div className={styles.itemRow}>
      <Link className={styles.itemMain} href={`/admin/services/${s.id}`}>
        <span className={styles.itemTitle}>
          <span className={styles.itemName}>{serviceName(s.name, props.locale)}</span>
          {!s.isActive && <Badge>{t('hidden')}</Badge>}
        </span>
        <span className={styles.itemMeta}>
          {formatDuration(s.durationMin)} · {price(s)}
        </span>
      </Link>
      {s.archivedAt === null ? (
        <Menu label={t('more', { name: serviceName(s.name, props.locale) })}>
          <MenuItem onClick={() => setArchived(s, true)} disabled={busyId === s.id}>
            {t('archive')}
          </MenuItem>
        </Menu>
      ) : (
        <Button onClick={() => setArchived(s, false)} disabled={busyId === s.id}>
          {t('unarchive')}
        </Button>
      )}
    </div>
  );

  const count = {
    services: active.length,
    categories: categories.length,
    archive: archived.length,
  };

  return (
    <Stack gap="lg">
      <div className={styles.toolbar}>
        <Tabs
          label={t('tabsLabel')}
          fill
          current={tab}
          onSelect={openTab}
          items={TABS.map((key) => ({ key, label: t(`tabs.${key}`, { count: count[key] }) }))}
        />
        {tab !== 'archive' && (
          <Inline>
            {(tab === 'services' ? active.length : categories.length) > 1 && (
              <Button
                className={styles.reorderButton}
                aria-pressed={reordering}
                onClick={() => setReordering((r) => !r)}
              >
                {reordering ? t('reorderDone') : t('reorder')}
              </Button>
            )}
            {tab === 'services' ? (
              <ButtonLink variant="primary" href="/admin/services/new">
                {t('add')}
              </ButtonLink>
            ) : (
              <ButtonLink variant="primary" href="/admin/services/categories/new">
                {t('categories.add')}
              </ButtonLink>
            )}
          </Inline>
        )}
      </div>

      {error && (
        <Text role="alert" tone="danger" size="sm">
          {error}
        </Text>
      )}

      {tab === 'services' && (
        <>
          {active.length === 0 && <Text tone="muted">{t('empty')}</Text>}
          {groups
            .filter((g) => g.items.length > 0)
            .map((g) => (
              <Section
                key={g.key}
                title={g.category ? serviceName(g.category.name, props.locale) : t('uncategorized')}
              >
                <SortableList
                  items={g.items}
                  onReorder={reorder}
                  itemLabel={(s) => serviceName(s.name, props.locale)}
                  renderItem={summary}
                  showMoveButtons={reordering}
                />
              </Section>
            ))}
        </>
      )}

      {tab === 'categories' && (
        <CategoriesPanel
          categories={categories}
          services={active}
          locale={props.locale}
          reordering={reordering}
        />
      )}

      {tab === 'archive' &&
        (archived.length === 0 ? (
          <Text tone="muted">{t('archiveEmpty')}</Text>
        ) : (
          <RowList>
            {archived.map((s) => (
              <RowListItem key={s.id}>{summary(s)}</RowListItem>
            ))}
          </RowList>
        ))}
    </Stack>
  );
}

function bySortOrder(a: Service, b: Service) {
  return a.sortOrder - b.sortOrder;
}
