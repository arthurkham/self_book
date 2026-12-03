import Link from 'next/link';
import type { ComponentProps } from 'react';

import styles from './button.module.scss';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'link' | 'danger-link';

export interface ButtonStyleProps {
  /** `secondary` by default. One `primary` per screen or dialog: its main action. */
  variant?: ButtonVariant;
  /** `md` is the 44px touch target; `sm` only for pointer-first controls. */
  size?: 'md' | 'sm';
  /** Square button holding one symbol (×, ↑, ☰). Needs an `aria-label`. */
  icon?: boolean;
  /** Full width. */
  block?: boolean;
}

const VARIANT_CLASS: Record<ButtonVariant, string | undefined> = {
  primary: styles.primary,
  secondary: styles.secondary,
  danger: styles.danger,
  ghost: styles.ghost,
  link: styles.link,
  'danger-link': styles.dangerLink,
};

/** The class list of a button; for elements that are not `Button` / `ButtonLink` (e.g. a summary). */
export function buttonClass(
  { variant = 'secondary', size = 'md', icon = false, block = false }: ButtonStyleProps,
  className?: string,
): string {
  return cx(
    styles.button,
    VARIANT_CLASS[variant],
    size === 'sm' && styles.sm,
    icon && styles.icon,
    block && styles.block,
    className,
  );
}

/** A `<button>`; `type="button"` unless set, so it never submits a form by accident. */
export function Button({
  variant,
  size,
  icon,
  block,
  className,
  type = 'button',
  ...props
}: ButtonStyleProps & ComponentProps<'button'>) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, icon, block }, className)}
      {...props}
    />
  );
}

/** A link that looks like a button (navigation, not an action). */
export function ButtonLink({
  variant,
  size,
  icon,
  block,
  className,
  ...props
}: ButtonStyleProps & ComponentProps<typeof Link>) {
  return <Link className={buttonClass({ variant, size, icon, block }, className)} {...props} />;
}
