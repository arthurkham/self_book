'use client';

import Link from 'next/link';

import { cx } from './cx';
import styles from './tabs.module.scss';

export interface TabItem<K extends string> {
  key: K;
  label: string;
  /** Link tabs (sub-pages); without it the tab is a button calling `onSelect`. */
  href?: string;
}

/**
 * Switches between parts of one screen: pills on a grey track. Link tabs mark the current page
 * with `aria-current`, button tabs the current part with `aria-pressed`.
 * `fill`: equal-width tabs over the full width on the phone.
 */
export function Tabs<K extends string>({
  items,
  current,
  onSelect,
  label,
  fill = false,
}: {
  items: readonly TabItem<K>[];
  current: K;
  onSelect?: (key: K) => void;
  /** Accessible name of the group. */
  label: string;
  fill?: boolean;
}) {
  const list = (
    <ul className={cx(styles.tabs, fill && styles.fill)}>
      {items.map((item) => (
        <li key={item.key}>
          {item.href ? (
            <Link
              href={item.href}
              className={styles.tab}
              aria-current={item.key === current ? 'page' : undefined}
            >
              {item.label}
            </Link>
          ) : (
            <button
              type="button"
              className={styles.tab}
              aria-pressed={item.key === current}
              onClick={() => onSelect?.(item.key)}
            >
              {item.label}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  // Link tabs are navigation; button tabs switch a view in place.
  return items.some((item) => item.href) ? (
    <nav aria-label={label}>{list}</nav>
  ) : (
    <div role="group" aria-label={label}>
      {list}
    </div>
  );
}
