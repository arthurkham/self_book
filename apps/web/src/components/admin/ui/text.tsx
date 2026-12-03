import type { ComponentProps, ReactNode } from 'react';

import { cx } from './cx';
import styles from './text.module.scss';

/**
 * Body text with a meaning: `muted` (secondary info), `danger` (an error), `success`
 * (a confirmation). `sm` for captions and hints. Paragraph by default, no outer margin.
 */
export function Text({
  as: Tag = 'p',
  tone = 'default',
  size = 'md',
  className,
  ...props
}: {
  as?: 'p' | 'span' | 'div';
  tone?: 'default' | 'muted' | 'danger' | 'success';
  /** `md` inherits the surrounding size; `sm` is the caption size. */
  size?: 'md' | 'sm';
  children?: ReactNode;
} & Omit<ComponentProps<'p'>, 'children'>) {
  return (
    <Tag
      className={cx(styles.text, styles[tone], size === 'sm' && styles.sm, className)}
      {...props}
    />
  );
}

/** Content only screen readers announce. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className={styles.srOnly}>{children}</span>;
}
