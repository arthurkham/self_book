import { notFound } from 'next/navigation';

import { UiShowcase } from './ui-showcase';

export const metadata = { title: 'UI kit' };

/**
 * The admin UI kit on one page: every component in its variants and states, on the real
 * tokens. A development tool (English only, not linked from the menu): 404 in production.
 */
export default function UiKitPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <UiShowcase />;
}
