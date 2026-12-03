'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ApiErrorSchema,
  BOOKING_COMMENT_MAX,
  BookingErrorCode,
  CreateBookingRequestSchema,
  CreateBookingResponseSchema,
} from '@selfbook/contracts';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import styles from './booking.module.scss';

/** The fields the guest fills in; service, time and policy version come from the page. */
const GuestFieldsSchema = CreateBookingRequestSchema.pick({
  name: true,
  phone: true,
  email: true,
  comment: true,
  privacyAccepted: true,
  website: true,
});
const FIELDS = ['name', 'phone', 'email', 'comment', 'privacyAccepted'] as const;
type Field = (typeof FIELDS)[number];
const isField = (path: string): path is Field => (FIELDS as readonly string[]).includes(path);

type FormError = 'slotTaken' | 'notAllowed' | 'serviceUnavailable' | 'tooMany' | 'unexpected';

/**
 * Guest details and submit (spec §7). Stays mounted when the chosen time is lost, so a guest
 * whose slot was taken meanwhile (`409 SLOT_TAKEN`) only picks a new time and submits again.
 */
export function BookingForm({
  serviceId,
  startsAt,
  privacyPolicyVersion,
  salonPhone,
  onSlotTaken,
}: {
  serviceId: string | null;
  /** The chosen slot; null until the guest picks a (new) time. */
  startsAt: string | null;
  privacyPolicyVersion: string;
  /** Salon phone for display, shown when the booking cannot be made online; may be empty. */
  salonPhone: string;
  /** Called on `409 SLOT_TAKEN`: the picker clears the time and reloads free slots. */
  onSlotTaken: () => void;
}) {
  const t = useTranslations('landing.booking.form');
  const router = useRouter();
  const [formError, setFormError] = useState<FormError | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(GuestFieldsSchema),
    defaultValues: {
      name: '',
      phone: '',
      email: '',
      comment: '',
      privacyAccepted: false as never,
      website: '',
    },
  });
  const ready = serviceId !== null && startsAt !== null;

  const onSubmit = handleSubmit(async (values) => {
    if (!ready) return;
    setFormError(null);
    let res: Response;
    try {
      res = await fetch('/api/booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, serviceId, startsAt, privacyPolicyVersion }),
      });
    } catch {
      setFormError('unexpected');
      return;
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const parsed = CreateBookingResponseSchema.safeParse(body);
      if (parsed.success) {
        router.push(`/booking/${parsed.data.publicId}`);
        return;
      }
      setFormError('unexpected');
      return;
    }
    const error = ApiErrorSchema.safeParse(body).data?.error;
    if (error?.code === BookingErrorCode.SLOT_TAKEN) {
      setFormError('slotTaken');
      onSlotTaken();
    } else if (error?.code === BookingErrorCode.BOOKING_NOT_ALLOWED) {
      setFormError('notAllowed');
    } else if (error?.code === 'VALIDATION_ERROR' && error.fields?.every((f) => isField(f.path))) {
      for (const f of error.fields) setError(f.path as Field, { message: f.message });
    } else if (res.status === 404) {
      setFormError('serviceUnavailable');
    } else if (res.status === 429) {
      setFormError('tooMany');
    } else {
      setFormError('unexpected');
    }
  });

  const describedBy = (field: Field, hint?: string) =>
    [hint, errors[field] && `${field}-error`].filter(Boolean).join(' ') || undefined;

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="booking-name">
          {t('name')}
        </label>
        <input
          id="booking-name"
          className={styles.input}
          autoComplete="name"
          maxLength={100}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy('name')}
          {...register('name')}
        />
        {errors.name && (
          <p id="name-error" className={styles.fieldError}>
            {t('errors.name')}
          </p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="booking-phone">
          {t('phone')}
        </label>
        <input
          id="booking-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          className={styles.input}
          aria-invalid={errors.phone ? true : undefined}
          aria-describedby={describedBy('phone', 'phone-hint')}
          {...register('phone')}
        />
        <p id="phone-hint" className={styles.hint}>
          {t('phoneHint')}
        </p>
        {errors.phone && (
          <p id="phone-error" className={styles.fieldError}>
            {t('errors.phone')}
          </p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="booking-email">
          {t('email')} <span className={styles.optional}>{t('optional')}</span>
        </label>
        <input
          id="booking-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          className={styles.input}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={describedBy('email', 'email-hint')}
          {...register('email')}
        />
        <p id="email-hint" className={styles.hint}>
          {t('emailHint')}
        </p>
        {errors.email && (
          <p id="email-error" className={styles.fieldError}>
            {t('errors.email')}
          </p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="booking-comment">
          {t('comment')} <span className={styles.optional}>{t('optional')}</span>
        </label>
        <textarea
          id="booking-comment"
          rows={3}
          maxLength={BOOKING_COMMENT_MAX}
          className={styles.input}
          aria-invalid={errors.comment ? true : undefined}
          aria-describedby={describedBy('comment', 'comment-hint')}
          {...register('comment')}
        />
        <p id="comment-hint" className={styles.hint}>
          {t('commentHint')}
        </p>
        {errors.comment && (
          <p id="comment-error" className={styles.fieldError}>
            {t('errors.comment')}
          </p>
        )}
      </div>

      <div className={styles.field}>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            aria-invalid={errors.privacyAccepted ? true : undefined}
            aria-describedby={describedBy('privacyAccepted')}
            {...register('privacyAccepted')}
          />
          <span>
            {t.rich('consent', {
              link: (chunks) => (
                <a className={styles.inlineLink} href="/privacy" target="_blank" rel="noopener">
                  {chunks}
                </a>
              ),
            })}
          </span>
        </label>
        {errors.privacyAccepted && (
          <p id="privacyAccepted-error" className={styles.fieldError}>
            {t('errors.consent')}
          </p>
        )}
      </div>

      {/* Honeypot (spec §8): invisible to people and screen readers, so only bots fill it in. */}
      <div className={styles.honeypot} aria-hidden="true">
        <label htmlFor="booking-website">{t('honeypot')}</label>
        <input
          id="booking-website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          {...register('website')}
        />
      </div>

      {formError && (
        <p role="alert" className={styles.formError}>
          {formError === 'notAllowed'
            ? salonPhone
              ? t('errors.notAllowedCall', { phone: salonPhone })
              : t('errors.notAllowed')
            : t(`errors.${formError}`)}
        </p>
      )}

      <button type="submit" className={styles.submit} disabled={!ready || isSubmitting}>
        {isSubmitting ? t('submitting') : t('submit')}
      </button>
      {!ready && <p className={styles.hint}>{t('pickTimeFirst')}</p>}
    </form>
  );
}
