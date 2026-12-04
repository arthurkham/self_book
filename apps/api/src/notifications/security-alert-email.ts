import type { SalonSettings } from '@selfbook/contracts';

import type { SecurityAlertEvent, SecurityAlertKind } from '../queue/events';
import { formatIn, render, type RenderedEmail } from './email-layout';

// Security alert emails (ADR-0005): pure functions, in the admin language.

interface AlertText {
  subject: string;
  intro: string;
  advice: string;
}

const MESSAGES: Record<
  'pl' | 'en',
  { time: string; open: string; alerts: Record<SecurityAlertKind, AlertText> }
> = {
  pl: {
    time: 'Czas',
    open: 'Ustawienia bezpieczeństwa:',
    alerts: {
      LOGIN_SESSION_CLOSED: {
        subject: 'Przerwano próbę logowania do panelu',
        intro:
          'Po podaniu poprawnego hasła kilka razy wpisano błędny kod, więc próba logowania została przerwana.',
        advice:
          'Jeśli to nie Ty, zaloguj się do panelu i zmień hasło w Ustawieniach › Bezpieczeństwo › Hasło. Po zmianie hasła wszystkie pozostałe sesje zostaną zakończone.',
      },
      RECOVERY_CODE_LOGIN: {
        subject: 'Logowanie do panelu kodem odzyskiwania',
        intro:
          'Ktoś zalogował się do panelu hasłem i kodem odzyskiwania zamiast kodu z aplikacji. Ten kod nie zadziała ponownie, a pozostałe urządzenia zostały wylogowane.',
        advice:
          'Jeśli to nie Ty, ktoś zna Twoje hasło i ma Twoje kody odzyskiwania. Zaloguj się, wyloguj wszystkie urządzenia, zmień aplikację uwierzytelniającą i wygeneruj nowe kody.',
      },
      AUTHENTICATOR_REPLACED: {
        subject: 'Zmieniono aplikację uwierzytelniającą',
        intro:
          'Do panelu przypisano nową aplikację uwierzytelniającą. Poprzednia aplikacja i dotychczasowe kody odzyskiwania przestały działać, a pozostałe urządzenia zostały wylogowane.',
        advice:
          'Jeśli to nie Ty, ktoś przejął dostęp do panelu: skontaktuj się od razu z osobą, która go dla Ciebie utrzymuje.',
      },
      RECOVERY_CODES_REISSUED: {
        subject: 'Wygenerowano nowe kody odzyskiwania',
        intro:
          'Dla panelu zapisano nowy zestaw kodów odzyskiwania. Poprzednie kody przestały działać.',
        advice:
          'Jeśli to nie Ty, zaloguj się, wyloguj wszystkie urządzenia i wygeneruj kody ponownie.',
      },
      PASSWORD_CHANGED: {
        subject: 'Zmieniono hasło do panelu',
        intro:
          'Hasło do panelu zostało zmienione w Ustawieniach. Pozostałe urządzenia zostały wylogowane.',
        advice:
          'Jeśli to nie Ty, skontaktuj się od razu z osobą, która utrzymuje dla Ciebie panel.',
      },
    },
  },
  en: {
    time: 'Time',
    open: 'Security settings:',
    alerts: {
      LOGIN_SESSION_CLOSED: {
        subject: 'A login to the admin panel was stopped',
        intro:
          'The correct password was entered, followed by several wrong codes, so the login attempt was stopped.',
        advice:
          'If this was not you, sign in to the panel and change the password under Settings › Security › Password. All other sessions end after the change.',
      },
      RECOVERY_CODE_LOGIN: {
        subject: 'Sign-in to the admin panel with a recovery code',
        intro:
          'Someone signed in to the admin panel with the password and a recovery code instead of the app code. That code will not work again, and all other devices were logged out.',
        advice:
          'If this was not you, someone knows your password and has your recovery codes. Sign in, log out everywhere, change the authenticator app and generate new codes.',
      },
      AUTHENTICATOR_REPLACED: {
        subject: 'The authenticator app was changed',
        intro:
          'A new authenticator app was linked to the admin panel. The previous app and the previous recovery codes no longer work, and all other devices were logged out.',
        advice:
          'If this was not you, someone has taken over the admin panel: contact the person who maintains it for you right away.',
      },
      RECOVERY_CODES_REISSUED: {
        subject: 'New recovery codes were generated',
        intro:
          'A new set of recovery codes was saved for the admin panel. The previous codes no longer work.',
        advice: 'If this was not you, sign in, log out everywhere and generate the codes again.',
      },
      PASSWORD_CHANGED: {
        subject: 'The admin panel password was changed',
        intro:
          'The password of the admin panel was changed in the settings. All other devices were logged out.',
        advice:
          'If this was not you, contact the person who maintains the panel for you right away.',
      },
    },
  },
};

export function securityAlertEmail(
  event: Pick<SecurityAlertEvent, 'kind' | 'occurredAt'>,
  salon: SalonSettings,
  appOrigin: string,
): RenderedEmail {
  const locale = salon.adminLanguage;
  const m = MESSAGES[locale];
  const alert = m.alerts[event.kind];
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
