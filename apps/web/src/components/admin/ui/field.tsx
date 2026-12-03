'use client';

import { type ComponentProps, createContext, type ReactNode, use, useId } from 'react';

import { cx } from './cx';
import styles from './field.module.scss';

interface ControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

const FieldContext = createContext<ControlProps | null>(null);

/**
 * A labelled form control with an optional hint and error. The control inside (`Input`,
 * `Textarea`, `Select`) gets its id, `aria-describedby` and `aria-invalid` from the field, so a
 * screen reader reads the label, the hint and the error with it.
 *
 * ```tsx
 * <Field label="Email" error={errors.email && t('emailInvalid')}>
 *   <Input type="email" {...register('email')} />
 * </Field>
 * ```
 */
export function Field({
  label,
  hint,
  error,
  id,
  hideLabel = false,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** Shown and announced when set; marks the control invalid. */
  error?: ReactNode;
  /** The control's id; generated when not set. */
  id?: string;
  /** The label stays for screen readers only (e.g. a search box with a placeholder). */
  hideLabel?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const control: ControlProps = {
    id: controlId,
    'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
  };

  return (
    <div className={cx(styles.field, className)}>
      <label htmlFor={controlId} className={cx(styles.label, hideLabel && styles.srOnly)}>
        {label}
      </label>
      <FieldContext value={control}>{children}</FieldContext>
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Field wiring, overridable by the control's own props. */
function useControl<
  P extends Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'>,
>(props: P) {
  const field = use(FieldContext);
  return {
    ...props,
    id: props.id ?? field?.id,
    'aria-describedby': props['aria-describedby'] ?? field?.['aria-describedby'],
    'aria-invalid': props['aria-invalid'] ?? field?.['aria-invalid'],
  };
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cx(styles.control, className)} {...useControl(props)} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea className={cx(styles.control, styles.textarea, className)} {...useControl(props)} />
  );
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cx(styles.control, className)} {...useControl(props)} />;
}

/**
 * A checkbox with its label (and an optional hint) as one tap target. `compact`: smaller and
 * muted, for view options such as "Show cancelled".
 */
export function Checkbox({
  label,
  hint,
  compact = false,
  className,
  ...props
}: { label: ReactNode; hint?: ReactNode; compact?: boolean } & Omit<
  ComponentProps<'input'>,
  'type'
>) {
  return (
    <label className={cx(styles.checkbox, compact && styles.compact, className)}>
      <input type="checkbox" {...props} />
      <span>
        {label}
        {hint && <span className={styles.hint}>{hint}</span>}
      </span>
    </label>
  );
}

/** A radio button with its label as one tap target; group them in a `RadioGroup`. */
export function Radio({
  label,
  className,
  ...props
}: { label: ReactNode } & Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <label className={cx(styles.checkbox, className)}>
      <input type="radio" {...props} />
      <span>{label}</span>
    </label>
  );
}

/** One choice out of several `Radio`s, named by `label` for screen readers. */
export function RadioGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.radioGroup} role="radiogroup" aria-label={label}>
      {children}
    </div>
  );
}

/** A group of related fields: a bordered card with a legend. */
export function Fieldset({
  legend,
  className,
  children,
  ...props
}: { legend: ReactNode } & ComponentProps<'fieldset'>) {
  return (
    <fieldset className={cx(styles.fieldset, className)} {...props}>
      <legend className={styles.legend}>{legend}</legend>
      {children}
    </fieldset>
  );
}

/** Two fields side by side from 768px (e.g. postal code and city), stacked on the phone. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <div className={styles.row}>{children}</div>;
}
