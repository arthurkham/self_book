'use client';

import { cx } from './cx';
import styles from './segmented.module.scss';

/**
 * One choice out of a few, as joined buttons (e.g. Day · Week · Month); the chosen one is
 * filled. Each button has `aria-pressed`.
 */
export function Segmented<K extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  /** Accessible name of the group. */
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(styles.segmented, className)}
      style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className={styles.segment}
          aria-pressed={item.key === value}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
