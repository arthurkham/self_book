'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import styles from './toast.module.scss';

const SHOW_MS = 5_000;

/**
 * A short message at the bottom of the screen for 5 seconds (failed drags, overlap warnings).
 * Returns the element to render once and `show(message)`. `role="status"`: screen readers
 * announce it without moving focus.
 */
export function useToast(): [ReactNode, (message: string) => void] {
  const t = useTranslations('admin.dialog');
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((text: string) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), SHOW_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const element = (
    <div className={styles.region} role="status" aria-live="polite">
      {message && (
        <div className={styles.toast}>
          <span>{message}</span>
          <button
            type="button"
            className={styles.close}
            aria-label={t('dismiss')}
            onClick={() => setMessage(null)}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
  return [element, show];
}
