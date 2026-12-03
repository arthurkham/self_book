import type { ReactNode } from 'react';

import { cx } from './cx';
import styles from './layout.module.scss';

/** A screen's `<h1>` with optional actions on the right (wrapping under it on the phone). */
export function PageHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className={styles.pageHeader}>
      <h1 className={styles.pageTitle}>{title}</h1>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

/** A titled part of a screen (`<h2>`), its content below. */
export function Section({
  title,
  actions,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A bordered card with an `<h2>` title: an independent block of a settings screen. */
export function Panel({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.panel}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

/** Vertical rhythm: children one under another with an even gap. */
export function Stack({
  gap = 'md',
  className,
  children,
}: {
  /** sm 8px · md 16px · lg 24px */
  gap?: 'sm' | 'md' | 'lg';
  className?: string;
  children: ReactNode;
}) {
  return <div className={cx(styles.stack, styles[`gap-${gap}`], className)}>{children}</div>;
}

/** Buttons or controls in a row that wraps. */
export function Inline({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(styles.inline, className)}>{children}</div>;
}

/**
 * The save bar of a settings form: sticks to the bottom of the screen; the action on the right
 * (full width on the phone), `status` (saved / error, hints) on the left.
 */
export function StickyActions({ status, children }: { status?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.stickyActions}>
      <div className={styles.stickyMain}>{children}</div>
      {status && <div className={styles.stickyStatus}>{status}</div>}
    </div>
  );
}

/** A white box with a border (login card, error page). */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(styles.card, className)}>{children}</div>;
}

/**
 * Label–value pairs. `stacked`: label above value (3 columns from 768px when `columns={3}`);
 * `inline`: label and value side by side.
 */
export function DescriptionList({
  items,
  variant = 'stacked',
  columns = 1,
}: {
  items: readonly { label: ReactNode; value: ReactNode; key?: string }[];
  variant?: 'stacked' | 'inline';
  columns?: 1 | 3;
}) {
  return (
    <dl
      className={cx(
        styles.dl,
        variant === 'inline' ? styles.dlInline : styles.dlStacked,
        columns === 3 && styles.columns3,
      )}
    >
      {items.map((item, i) => (
        <div key={item.key ?? i} className={styles.dlItem}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Rows in one bordered box with dividers (client list, visit history). */
export function List({
  children,
  className,
  ...props
}: { children: ReactNode; className?: string } & { 'aria-busy'?: boolean }) {
  return (
    <ul className={cx(styles.list, className)} {...props}>
      {children}
    </ul>
  );
}
