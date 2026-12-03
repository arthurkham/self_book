import type { CSSProperties, ReactNode } from 'react';

import styles from './badge.module.scss';
import { cx } from './cx';

/**
 * A short label in a pill: `neutral` (outlined, e.g. "Hidden"), `danger` (e.g. "Blocked"), or
 * a solid `color` (booking statuses, see `BookingStatusBadge`).
 */
export function Badge({
  tone = 'neutral',
  color,
  children,
}: {
  tone?: 'neutral' | 'danger';
  /** Solid background in this colour, white text; overrides `tone`. */
  color?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(styles.badge, color ? styles.solid : styles[tone])}
      style={color ? ({ '--badge-color': color } as CSSProperties) : undefined}
    >
      {children}
    </span>
  );
}
