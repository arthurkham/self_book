import type { ComponentProps } from 'react';

import { cx } from './cx';
import styles from './notice.module.scss';

/**
 * A highlighted block: `warning` (yellow, something to check before going on) or `neutral`
 * (grey, quoted content such as a block reason). Pass `role="alert"` when it appears in
 * response to an action.
 */
export function Notice({
  tone = 'warning',
  className,
  ...props
}: { tone?: 'warning' | 'neutral' } & ComponentProps<'div'>) {
  return <div className={cx(styles.notice, styles[tone], className)} {...props} />;
}
