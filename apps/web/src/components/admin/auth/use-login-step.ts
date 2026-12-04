'use client';

import { type LoginStage, StageResponseSchema } from '@selfbook/contracts';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback } from 'react';

import { type AdminResult, adminRequest } from '@/lib/admin-request';
import { type StepError, stagePath, stepFailure } from '@/lib/login-stage';

type Failure = Extract<AdminResult, { ok: false }>;

/**
 * Calls of the login steps (spec §2.3): moving to the screen of the next stage, and turning a
 * failure into either another screen or an error the current step shows.
 */
export function useLoginStep() {
  const router = useRouter();
  const pathname = usePathname();

  const go = useCallback(
    (path: string) => {
      // The same path may now render another step: render it again. Another path renders anew
      // anyway, and a refresh racing that navigation could repaint the new screen after its
      // first click.
      if (path === pathname) router.refresh();
      else router.replace(path);
    },
    [router, pathname],
  );

  /** The error to show, or null when the failure already led to another screen. */
  const fail = useCallback(
    (result: Failure): StepError | null => {
      const failure = stepFailure(result);
      if (failure.kind === 'error') return failure.error;
      go(failure.path);
      return null;
    },
    [go],
  );

  const follow = useCallback((stage: LoginStage) => go(stagePath(stage)), [go]);

  /** A step that answers `{ stage }`; follows it on success and returns the failure otherwise. */
  const submit = useCallback(
    async (path: string, body: unknown): Promise<Failure | null> => {
      const result = await adminRequest('POST', path, body);
      if (!result.ok) return result;
      follow(StageResponseSchema.parse(result.body).stage);
      return null;
    },
    [follow],
  );

  return { submit, fail };
}
