'use client';

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  use,
  useEffect,
  useId,
  useRef,
} from 'react';

import { cx } from './cx';
import styles from './dialog.module.scss';

const TitleIdContext = createContext<string | undefined>(undefined);

/**
 * Modal on the native `<dialog>`: focus trap, Esc and the backdrop come with it, no library.
 * Controlled: `open` shows it, Esc (and a backdrop tap when `closeOnBackdrop`) calls `onClose`.
 *
 * - `center`: a form or a question, in the middle of the screen.
 * - `end`: a sheet; full screen on the phone, a 420px side panel from 768px (booking card).
 * - `start`: a menu panel sliding in from the left (phone navigation).
 *
 * Name it with a `DialogHeader` inside, or with `aria-label` when it has no visible title.
 * Pass `form` to make the body a `<form>` (Enter submits, native validation works).
 */
export function Dialog({
  open,
  onClose,
  placement = 'center',
  size = 'md',
  closeOnBackdrop = false,
  form,
  className,
  children,
  ...props
}: {
  open: boolean;
  onClose: () => void;
  placement?: 'center' | 'end' | 'start';
  /** Width of a `center` dialog: `sm` for a short question, `md` for a form. */
  size?: 'sm' | 'md';
  closeOnBackdrop?: boolean;
  form?: Omit<ComponentProps<'form'>, 'className' | 'children' | 'ref'>;
  className?: string;
  children: ReactNode;
} & Pick<ComponentProps<'dialog'>, 'id' | 'aria-label'>) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const bodyClass = cx(styles.body, className);

  return (
    <dialog
      ref={ref}
      className={cx(styles.dialog, styles[placement], placement === 'center' && styles[size])}
      aria-labelledby={props['aria-label'] ? undefined : titleId}
      {...props}
      onCancel={(e) => {
        // Esc: the parent decides (it owns `open`).
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // The body fills the dialog, so only a backdrop tap targets the dialog itself.
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <TitleIdContext value={titleId}>
        {form ? (
          <form className={bodyClass} {...form}>
            {children}
          </form>
        ) : (
          <div className={bodyClass}>{children}</div>
        )}
      </TitleIdContext>
    </dialog>
  );
}

/** The dialog title (names the dialog for screen readers) and an optional close button. */
export function DialogHeader({
  title,
  onClose,
  closeLabel,
}: {
  title: ReactNode;
  /** Shows a "×" button; needs `closeLabel`. */
  onClose?: () => void;
  closeLabel?: string;
}) {
  const titleId = use(TitleIdContext);
  return (
    <div className={styles.header}>
      <h2 id={titleId} className={styles.title}>
        {title}
      </h2>
      {onClose && (
        <button type="button" className={styles.close} aria-label={closeLabel} onClick={onClose}>
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The dialog's buttons, right-aligned; the main action last. `start` holds a secondary,
 * destructive action shown apart on the left (e.g. "Delete").
 */
export function DialogActions({ start, children }: { start?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.actions}>
      {start}
      <span className={styles.spacer} />
      {children}
    </div>
  );
}
