'use client';

import {
  CatalogErrorCode,
  type Locale,
  type Service,
  type ServiceCategory,
} from '@selfbook/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { ConfirmDialog, Menu, MenuItem, SortableList, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { serviceName } from '@/lib/format';

import styles from './services.module.scss';

/**
 * The "Categories" tab of Services (ticket 15a): rows like the services list; a row opens the
 * category page (same shape as the service form), "⋯ › Delete" asks before moving services to
 * "No category". Order: drag on desktop, arrows in "Change order" mode.
 */
export function CategoriesPanel(props: {
  categories: ServiceCategory[];
  /** Non-archived services, to count them per category. */
  services: Service[];
  locale: Locale;
  /** ↑ / ↓ buttons shown ("Change order" mode). */
  reordering: boolean;
}) {
  const t = useTranslations('admin.services.categories');
  const router = useRouter();
  const [categories, setCategories] = useState(props.categories);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    category: ServiceCategory;
    count: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setCategories(props.categories), [props.categories]);

  const countIn = (id: string) => props.services.filter((s) => s.categoryId === id).length;

  async function reorder(ids: string[]) {
    const previous = categories;
    setCategories(ids.map((id) => categories.find((c) => c.id === id)!));
    const res = await adminRequest('PUT', '/api/admin/service-categories/order', { ids });
    if (!res.ok) {
      setCategories(previous);
      setError(t('errors.unexpected'));
    }
    router.refresh();
  }

  async function remove(category: ServiceCategory, moveServices: boolean) {
    setBusy(true);
    setError(null);
    const query = moveServices ? '?moveServices=true' : '';
    const res = await adminRequest(
      'DELETE',
      `/api/admin/service-categories/${category.id}${query}`,
    );
    setBusy(false);
    if (!res.ok && res.code === CatalogErrorCode.CategoryNotEmpty) {
      // Someone added a service meanwhile: ask before moving it.
      setPendingDelete({ category, count: Math.max(1, countIn(category.id)) });
      return;
    }
    setPendingDelete(null);
    if (!res.ok) setError(t('errors.unexpected'));
    router.refresh();
  }

  function requestDelete(category: ServiceCategory) {
    const count = countIn(category.id);
    if (count > 0) setPendingDelete({ category, count });
    else void remove(category, false);
  }

  return (
    <Stack>
      <Text tone="muted" size="sm">
        {t('hint')}
      </Text>
      {error && (
        <Text role="alert" tone="danger" size="sm">
          {error}
        </Text>
      )}
      {categories.length === 0 ? (
        <Text tone="muted">{t('empty')}</Text>
      ) : (
        <SortableList
          items={categories}
          onReorder={reorder}
          itemLabel={(c) => serviceName(c.name, props.locale)}
          showMoveButtons={props.reordering}
          renderItem={(c) => (
            <div className={styles.itemRow}>
              <Link className={styles.itemMain} href={`/admin/services/categories/${c.id}`}>
                <span className={styles.itemTitle}>
                  <span className={styles.itemName}>{c.name.pl}</span>
                  {c.name.en && <span className={styles.secondaryName}>{c.name.en}</span>}
                </span>
                <span className={styles.itemMeta}>
                  {t('serviceCount', { count: countIn(c.id) })}
                </span>
              </Link>
              <Menu label={t('more', { name: c.name.pl })}>
                <MenuItem danger onClick={() => requestDelete(c)}>
                  {t('delete')}
                </MenuItem>
              </Menu>
            </div>
          )}
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={t('deleteTitle')}
        message={
          pendingDelete
            ? t('deleteNonEmpty', {
                name: serviceName(pendingDelete.category.name, props.locale),
                count: pendingDelete.count,
              })
            : ''
        }
        busy={busy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => pendingDelete && remove(pendingDelete.category, true)}
      />
    </Stack>
  );
}
