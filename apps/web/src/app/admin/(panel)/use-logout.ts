'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Signs out and goes to the login page; `pending` while the request runs. */
export function useLogout(): { logout: () => Promise<void>; pending: boolean } {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      // The API clears the cookie even if the session was already gone.
      router.replace('/admin/login');
      router.refresh();
    }
  }

  return { logout, pending };
}
