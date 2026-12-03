import type messages from '../messages/en.json';

// Type-checked message keys: `t('admin.login.title')` fails to compile if the key is missing.
declare module 'next-intl' {
  interface AppConfig {
    Messages: typeof messages;
  }
}
