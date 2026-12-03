import type { ReactNode } from 'react';

import styles from './row-list.module.scss';

/** Rows as separate bordered cards with a gap (services, categories); `SortableList` looks the same. */
export function RowList({ children }: { children: ReactNode }) {
  return <ul className={styles.list}>{children}</ul>;
}

export function RowListItem({ children }: { children: ReactNode }) {
  return (
    <li className={styles.row}>
      <div className={styles.content}>{children}</div>
    </li>
  );
}
