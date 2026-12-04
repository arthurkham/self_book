import type { SalonSettings } from '@selfbook/contracts';

import type { SecurityAlertEvent } from '../queue/events';
import { formatIn, render, type RenderedEmail } from './email-layout';

// Security alert emails (ADR-0005): pure functions, in the admin language.

const MESSAGES = {
  pl: {
    time: 'Czas',
    LOGIN_SESSION_CLOSED: {
      subject: 'Przerwano próbę logowania do panelu',
      intro:
        'Po podaniu poprawnego hasła kilka razy wpisano błędny kod, więc próba logowania została przerwana.',
      advice:
        'Jeśli to nie Ty, ktoś zna Twoje hasło. Zaloguj się, w Ustawieniach › Bezpieczeństwo wyloguj wszystkie urządzenia i zadbaj o zmianę hasła.',
    },
    open: 'Ustawienia bezpieczeństwa:',
  },
  en: {
    time: 'Time',
    LOGIN_SESSION_CLOSED: {
      subject: 'A login to the admin panel was stopped',
      intro:
        'The correct password was entered, followed by several wrong codes, so the login attempt was stopped.',
      advice:
        'If this was not you, someone knows your password. Sign in, log out everywhere under Settings › Security and arrange a password change.',
    },
    open: 'Security settings:',
  },
} as const;

export function securityAlertEmail(
  event: Pick<SecurityAlertEvent, 'kind' | 'occurredAt'>,
  salon: SalonSettings,
  appOrigin: string,
): RenderedEmail {
  const locale = salon.adminLanguage;
  const m = MESSAGES[locale];
  const alert = m[event.kind];
  const time = formatIn(new Date(event.occurredAt), locale, salon.timezone, {
    dateStyle: 'long',
    timeStyle: 'short',
    hourCycle: 'h23',
  });
  const subject = salon.name ? `${alert.subject} — ${salon.name}` : alert.subject;
  return render(
    subject,
    [alert.intro],
    [[m.time, `${time} (${salon.timezone})`]],
    [alert.advice, `${m.open} ${appOrigin}/admin/settings/security`],
  );
}
