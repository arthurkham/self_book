'use client';

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from 'react';

import { cx } from './cx';
import styles from './menu.module.scss';

const CloseContext = createContext<() => void>(() => {});

/**
 * A small action menu on the native `<details>`: opens on click, closes on a click outside,
 * Esc (focus goes back to the trigger) or after an item is chosen.
 *
 * - `icon`: a borderless "⋯" button (row actions); needs `label`.
 * - `button`: a bordered text trigger (the account menu).
 */
export function Menu({
  label,
  trigger = '⋯',
  variant = 'icon',
  children,
}: {
  /** Accessible name of the trigger (required for `icon`). */
  label?: string;
  trigger?: ReactNode;
  variant?: 'icon' | 'button';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };

  useEffect(() => {
    if (!open) return;
    const menu = ref.current;
    const onClick = (e: MouseEvent) => {
      if (menu && !menu.contains(e.target as Node)) menu.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !menu) return;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <details ref={ref} className={styles.menu} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary
        className={cx(
          styles.trigger,
          variant === 'icon' ? styles.iconTrigger : styles.buttonTrigger,
        )}
        aria-label={label}
      >
        {trigger}
      </summary>
      <div className={styles.popover}>
        <CloseContext value={close}>{children}</CloseContext>
      </div>
    </details>
  );
}

/** One action in a `Menu`; closes the menu when chosen. `danger` for destructive actions. */
export function MenuItem({
  danger = false,
  className,
  onClick,
  ...props
}: { danger?: boolean } & ComponentProps<'button'>) {
  const close = use(CloseContext);
  return (
    <button
      type="button"
      className={cx(styles.item, danger && styles.danger, className)}
      onClick={(e) => {
        close();
        onClick?.(e);
      }}
      {...props}
    />
  );
}
