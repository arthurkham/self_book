import type { ComponentProps } from 'react';

import { cx } from './cx';
import styles from './code.module.scss';

/**
 * Monospace text to be read or typed character by character, such as a key or a one-time code.
 * `block`: a long value on its own line that wraps anywhere and is selected with one tap.
 */
export function Code({
  block = false,
  className,
  ...props
}: { block?: boolean } & ComponentProps<'code'>) {
  return <code className={cx(styles.code, block && styles.block, className)} {...props} />;
}
